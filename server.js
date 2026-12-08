'use strict';
// RazaVoice Node-only web server. Media uses native browser WebRTC/Opus.
// Node handles login, messaging, voice-room presence, websocket signaling.
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {WebSocketServer,WebSocket}=require('ws');
const PORT=Number(process.env.PORT||3000), ROOT=path.join(__dirname,'public');
const DATA=path.resolve(process.env.DATA_DIR||path.join(__dirname,'data'));
// Render supplies RENDER_GIT_COMMIT for GitHub deployments. Fallback hashes server + UI assets.
// Every GitHub deployment gets a distinct build ID from Render's commit SHA.
// A complete asset hash is the fallback for manual/other deployments.
const BUILD_FILES=['server.js','game-complete.js','game-node.js','package.json',
 ...fs.readdirSync(ROOT).filter(f=>/\.(?:html|js|css|json)$/i.test(f)).sort().map(f=>'public/'+f)];
const BUILD_ID=String(process.env.RENDER_GIT_COMMIT||process.env.VOICEY_BUILD_VERSION||process.env.RAZA_BUILD_VERSION||
 crypto.createHash('sha256').update(BUILD_FILES.map(f=>fs.readFileSync(path.join(__dirname,f))).reduce((a,b)=>Buffer.concat([a,b]),Buffer.alloc(0))).digest('hex')).slice(0,40);
const BUILD_SHORT=BUILD_ID.slice(0,8);

fs.mkdirSync(DATA,{recursive:true});
const db=new DatabaseSync(path.join(DATA,'razavoice.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,display_name TEXT,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY, user_id INTEGER,csrf TEXT NOT NULL,created_at INTEGER NOT NULL,last_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,kind TEXT NOT NULL,created_by INTEGER,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,room_id INTEGER,user_id INTEGER,body TEXT,reply_to INTEGER,created_at INTEGER,edited_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_message_room ON messages(room_id,id);
CREATE TABLE IF NOT EXISTS reactions(message_id INTEGER,user_id INTEGER,emoji TEXT,PRIMARY KEY(message_id,user_id,emoji));
CREATE TABLE IF NOT EXISTS typing(user_id INTEGER,room_id INTEGER,updated_at INTEGER,PRIMARY KEY(user_id,room_id));
CREATE TABLE IF NOT EXISTS presence(user_id INTEGER PRIMARY KEY,room_id INTEGER,session_token TEXT NOT NULL,updated_at INTEGER NOT NULL,sharing INTEGER DEFAULT 0,speaking INTEGER DEFAULT 0,muted INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS signals(id INTEGER PRIMARY KEY,from_id INTEGER,to_id INTEGER,room_id INTEGER,payload TEXT,created_at INTEGER);
CREATE TABLE IF NOT EXISTS wallets(user_id INTEGER PRIMARY KEY,cents INTEGER NOT NULL DEFAULT 100000);
CREATE TABLE IF NOT EXISTS cosmetics(user_id INTEGER PRIMARY KEY,style TEXT DEFAULT 'none',badge TEXT DEFAULT 'none');
CREATE TABLE IF NOT EXISTS owned_cosmetics(user_id INTEGER,item_id TEXT,PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS hilo_games(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,card INTEGER,suit INTEGER,multiplier INTEGER DEFAULT 1000000,rounds INTEGER DEFAULT 0,skips INTEGER DEFAULT 0,status TEXT DEFAULT 'active',payout_cents INTEGER DEFAULT 0,created_at INTEGER,updated_at INTEGER,card_history TEXT DEFAULT '[]',last_direction TEXT,last_outcome TEXT);
CREATE INDEX IF NOT EXISTS idx_hilo_user ON hilo_games(user_id,id);
CREATE TABLE IF NOT EXISTS login_limits(key TEXT PRIMARY KEY,attempts INTEGER,first_at INTEGER);`);
// Database migration for projects that already have users. Role checks happen on the server.
if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='role')){
 db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
}
db.exec(`CREATE TABLE IF NOT EXISTS admin_audit(
 id INTEGER PRIMARY KEY, actor_id INTEGER, actor_name TEXT NOT NULL,
 target_id INTEGER, target_name TEXT NOT NULL, action TEXT NOT NULL,
 detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
); CREATE INDEX IF NOT EXISTS idx_admin_audit_time ON admin_audit(id DESC);`);
// Attached chat files share the configured persistent DATA_DIR with the database.
const FILE_DIR=path.join(DATA,'uploads');
fs.mkdirSync(FILE_DIR,{recursive:true});
db.exec(`CREATE TABLE IF NOT EXISTS attachments (
 id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL, uploader_id INTEGER NOT NULL,
 filename TEXT NOT NULL, stored_name TEXT NOT NULL, mime TEXT NOT NULL,
 size INTEGER NOT NULL, preview INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
); CREATE INDEX IF NOT EXISTS idx_attachment_message ON attachments(message_id);`);
if(!db.prepare('PRAGMA table_info(messages)').all().some(c=>c.name==='file_id')) db.exec('ALTER TABLE messages ADD COLUMN file_id INTEGER');
const now=()=>Math.floor(Date.now()/1000), rand=bytes=>crypto.randomBytes(bytes).toString('hex');
for(const [name,kind] of [
 ['general','text'],['gaming','text'],['General Voice','voice'],['Gaming Voice','voice'],
 ['hi-lo','text'],['shop','text'],['mines','text'],['dragon-tower','text'],['chicken-road','text'],
 ['plinko','text'],['keno','text'],['blackjack','text'],['limbo','text'],['dice','text'],
 ['coin-flip','text'],['roulette','text'],['slots','text'],['wheel','text'],['cases','text'],
 ['inventory','text'],['trades','text'],['thunder-temple','text'],['candy-cascade','text']])
 db.prepare('INSERT OR IGNORE INTO rooms(name,kind,created_at) VALUES(?,?,?)').run(name,kind,now());
const protectedRooms=new Set(['general','gaming','hi-lo','shop','mines','dragon-tower','chicken-road','dice','coin-flip','roulette','slots','wheel','plinko','keno','blackjack','limbo','cases','inventory','trades','thunder-temple','candy-cascade']);
const get=(sql,...p)=>db.prepare(sql).get(...p);
const all=(sql,...p)=>db.prepare(sql).all(...p);
const run=(sql,...p)=>db.prepare(sql).run(...p);
const i=v=>Number.isSafeInteger(Number(v))?Number(v):0;
const str=(v,max=5000)=>typeof v==='string'?v.slice(0,max):'';
const ROLES=['member','moderator','admin','owner'];
const ROLE_LEVEL={member:0,moderator:1,admin:2,owner:3};
const roleLevel=u=>ROLE_LEVEL[u?.role]??0;
const canManage=(actor,target)=>actor&&target&&roleLevel(actor)>roleLevel(target)&&roleLevel(actor)>=2;
const isStaff=u=>roleLevel(u)>=1;
function userInfo(id){
 const u=get(`SELECT u.id,COALESCE(u.display_name,u.username) username,u.username login_name,u.role,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM users u LEFT JOIN cosmetics c ON u.id=c.user_id WHERE u.id=?`,id);
 if(!u)return null;
 return {id:u.id,username:u.username,role:ROLES.includes(u.role)?u.role:'member',style:u.style,badge:u.badge,is_admin:roleLevel(u)>=2,is_moderator:roleLevel(u)>=1};
}
function hashPassword(password){const salt=rand(16);return `scrypt:${salt}:${crypto.scryptSync(password,salt,64).toString('hex')}`;}
function verifyPassword(password,hash){const parts=hash.split(':');if(parts[0]!=='scrypt'||parts.length!==3)return false;const expected=Buffer.from(parts[2],'hex');const calculated=crypto.scryptSync(password,parts[1],expected.length);return expected.length===calculated.length&&crypto.timingSafeEqual(expected,calculated);}
// Owner designation uses an existing registered account's PIN, never a second password.
// To avoid username-squatting privilege escalation, register the intended owner account
// first, then configure RAZA_OWNER_USERNAME in Render and redeploy.
function provisionOwner(){
 const username='Son'; // Fixed Owner account (case-insensitive)
 if(!username){console.warn('Owner setup: register an account, then set RAZA_OWNER_USERNAME in Render.');return;}
 if(!/^[A-Za-z0-9_]{3,24}$/.test(username)){
  console.error('Owner setup: invalid username.');return;
 }
 const existing=get('SELECT id FROM users WHERE username=? COLLATE NOCASE',username);
 if(!existing){
  console.warn('Owner setup: no existing account matches RAZA_OWNER_USERNAME. Register the account first, then redeploy.');
  return;
 }
 run("UPDATE users SET role='member' WHERE role='owner' AND id<>?",existing.id);
 run('UPDATE users SET role=? WHERE id=?','owner',existing.id);
 console.log('Owner role assigned to existing account; its registered 4-digit PIN is unchanged.');
}
provisionOwner();
function audit(actor,target,action,detail=''){
 run('INSERT INTO admin_audit(actor_id,actor_name,target_id,target_name,action,detail,created_at) VALUES(?,?,?,?,?,?,?)',actor.id,actor.username,target.id,target.login_name||target.username,action,detail,now());
}
function cookie(req){const raw=req.headers.cookie||'';const sid=raw.match(/(?:^|;\s*)razavoice_sid=([0-9a-f]{48})/);return sid?.[1]||null;}
function session(req,resp){let sid=cookie(req),s=sid&&get('SELECT * FROM sessions WHERE sid=? AND last_at>?',sid,now()-14*86400);if(!s){sid=rand(24);const csrf=rand(24);run('INSERT INTO sessions(sid,csrf,created_at,last_at) VALUES(?,?,?,?)',sid,csrf,now(),now());s={sid,user_id:null,csrf};resp.setHeader('Set-Cookie',`razavoice_sid=${sid}; Path=/; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto']==='https'||process.env.NODE_ENV==='production'?'; Secure':''}`);}else if(s.last_at<now()-30){run('UPDATE sessions SET last_at=? WHERE sid=?',now(),sid);}return s;}
function err(message,status=400){const e=new Error(message);e.status=status;throw e;}
function needUser(s){const u=s.user_id&&userInfo(s.user_id);if(!u)err('Please sign in.',401);return u;}
function requireRoom(id,kind){const r=get('SELECT * FROM rooms WHERE id=?',id);if(!r||r.kind!==kind)err('Channel not found.',404);return r;}
function balance(uid){run('INSERT OR IGNORE INTO wallets(user_id,cents) VALUES(?,100000)',uid);return get('SELECT cents FROM wallets WHERE user_id=?',uid).cents;}
function debit(uid,cents){if(!Number.isSafeInteger(cents)||cents<1||cents>1e12)err('Invalid amount.');const q=run('UPDATE wallets SET cents=cents-? WHERE user_id=? AND cents>=?',cents,uid,cents);if(!q.changes)err('Not enough virtual credits.');}
function credit(uid,cents){if(!Number.isSafeInteger(cents)||cents<0||cents>1e12)err('Invalid credit amount.');run('UPDATE wallets SET cents=cents+? WHERE user_id=?',cents,uid);}
function statusRoom(room){const time=now()-22;return all(`SELECT p.user_id id,COALESCE(u.display_name,u.username) username,p.room_id,p.sharing,p.speaking,p.muted,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM presence p JOIN users u ON u.id=p.user_id LEFT JOIN cosmetics c ON c.user_id=u.id WHERE p.room_id=? AND p.updated_at>? ORDER BY p.user_id`,room,time);}
const peers=new Map();
function liveRoom(room){if(!peers.has(room))peers.set(room,new Map());return peers.get(room);}
function send(ws,obj){if(ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<500000)ws.send(JSON.stringify(obj));}
function leaveSocket(ws){if(!ws?.room||!ws?.uid)return;const members=peers.get(ws.room);if(members?.get(ws.uid)===ws){members.delete(ws.uid);for(const p of members.values())send(p,{type:'peer-left',id:ws.uid});if(!members.size)peers.delete(ws.room);}}
function voiceValid(uid,room,token){const p=get('SELECT * FROM presence WHERE user_id=? AND room_id=? AND session_token=? AND updated_at>?',uid,room,token,now()-22);return p||null;}
function voiceLeave(uid,token){const present=get('SELECT * FROM presence WHERE user_id=?',uid);if(!present||token&&present.session_token!==token)return;
 run('DELETE FROM presence WHERE user_id=?',uid);run('DELETE FROM signals WHERE from_id=? OR to_id=?',uid,uid);
 for(const p of peers.values()){const ws=p.get(uid);if(ws){try{ws.close(4001,'Voice session ended');}catch{}}}
}
function relay(uid,room,to,payload){if(!payload||typeof payload!=='object'||JSON.stringify(payload).length>50000)err('Invalid voice signal.');const kind=payload.type;
 if(!['description','candidate','ice','repair-request'].includes(kind))err('Invalid signal type.');
 if(kind==='description'&&!['offer','answer'].includes(payload.description?.type))err('Invalid session description.');
 if(['candidate','ice'].includes(kind)&&typeof payload.candidate?.candidate!=='string')err('Invalid ICE candidate.');
 const recipient=peers.get(room)?.get(to);
 if(recipient&&recipient.readyState===WebSocket.OPEN){send(recipient,{type:'signal',from:uid,payload});return;}
 run('INSERT INTO signals(from_id,to_id,room_id,payload,created_at) VALUES(?,?,?,?,?)',uid,to,room,JSON.stringify(payload),now());
}
function iceServers(){
 const servers=[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.relay.metered.ca:80'}];
 const username=process.env.TURN_USERNAME || 'f68af63fcdebdb1db18a5ee5';
 const credential=process.env.TURN_PASSWORD || process.env.TURN_CREDENTIAL || 'DpDHRHj33rlEf3Z0';
 const urls=(process.env.TURN_URLS||'turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:80?transport=tcp,turn:global.relay.metered.ca:443,turns:global.relay.metered.ca:443?transport=tcp').split(',').map(x=>x.trim()).filter(Boolean);
 if(username&&credential)for(const url of urls)servers.push({urls:url,username,credential});
 return {iceServers:servers,turnConfigured:!!(username&&credential)};
}
const randomCard=()=>crypto.randomInt(1,14),randomSuit=()=>crypto.randomInt(0,4);
function hiloView(row){if(!row)return null;return {id:row.id,bet_cents:row.bet_cents,card:row.card,suit:row.suit,multiplier:row.multiplier,rounds:row.rounds,skips:row.skips,status:row.status,payout_cents:row.payout_cents,last_direction:row.last_direction,last_outcome:row.last_outcome,cards:JSON.parse(row.card_history||'[]')}}
function hiloState(uid,event){const active=get('SELECT * FROM hilo_games WHERE user_id=? AND status=? ORDER BY id DESC LIMIT 1',uid,'active');const finished=all('SELECT * FROM hilo_games WHERE user_id=? AND status<>? ORDER BY id DESC LIMIT 12',uid,'active');return {balance_cents:balance(uid),game:hiloView(active),last_game:hiloView(finished[0]),history:finished.map(hiloView),refill_available:false,refill_at:0,...(event?{event}:{})};}
function hiloApi(action,input,uid){if(action==='wallet'||action==='hilo_state')return hiloState(uid);
 if(action==='hilo_refill')err('Free refills are disabled; ask the server administrator for virtual credits.',403);
 let g=get("SELECT * FROM hilo_games WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1",uid),event;
 if(action==='hilo_start'){
  if(g)err('Finish your current Hi-Lo game first.');const bet=i(input.bet_cents);if(bet<100)err('Minimum bet is $1.');debit(uid,bet);const card=randomCard(),suit=randomSuit();
  run('INSERT INTO hilo_games(user_id,bet_cents,card,suit,created_at,updated_at,card_history) VALUES(?,?,?,?,?,?,?)',uid,bet,card,suit,now(),now(),JSON.stringify([{rank:card,suit,outcome:'start'}]));event={kind:'deal'};
 } else if(action==='hilo_skip'){
  if(!g)err('No active game.');if(g.skips>=52)err('Maximum 52 skips per game.');const card=randomCard(),suit=randomSuit();const cards=JSON.parse(g.card_history);cards.push({rank:card,suit,outcome:'skip'});
  run('UPDATE hilo_games SET card=?,suit=?,skips=skips+1,card_history=?,last_outcome=?,updated_at=? WHERE id=?',card,suit,JSON.stringify(cards.slice(-54)),'skip',now(),g.id);event={kind:'skip'};
 } else if(action==='hilo_guess'){
  if(!g)err('No active game.');const direction=str(input.direction,12),old=g.card,n=randomCard(),s=randomSuit(),interior=old!==1&&old!==13;
  if(!['higher','lower','equal'].includes(direction))err('Invalid direction.');
  const favorable=direction==='equal'?1:direction==='higher'?13-old+(interior?1:0):old-1+(interior?1:0);
  if(favorable<1)err('That direction has no winning cards.');
  const win=direction==='equal'?n===old:direction==='higher'?n>old||(interior&&n===old):n<old||(interior&&n===old);
  let multi=win?Math.floor(g.multiplier*(13*.97/favorable)):0;if(multi>9e12)err('Maximum multiplier reached. Cash out.');
  const cards=JSON.parse(g.card_history);cards.push({rank:n,suit:s,outcome:win?'win':'lose',direction});
  run('UPDATE hilo_games SET card=?,suit=?,multiplier=?,rounds=rounds+1,status=?,card_history=?,last_direction=?,last_outcome=?,updated_at=? WHERE id=?',n,s,multi,win?'active':'lost',JSON.stringify(cards.slice(-54)),direction,win?'win':'lose',now(),g.id);
  event={kind:win?'win':'lose'};
 } else if(action==='hilo_cashout'){
  if(!g||g.rounds<1)err('Win one round before cashout.');const payout=Math.floor(g.bet_cents*g.multiplier/1e6);credit(uid,payout);
  run('UPDATE hilo_games SET status=?,payout_cents=?,last_outcome=?,updated_at=? WHERE id=?','cashed_out',payout,'cashout',now(),g.id);event={kind:'cashout',payout_cents:payout};
 }else err('Unsupported Hi-Lo action.',404);
 return hiloState(uid,event);
}
const games=require('./game-node.js').createGames({db,get,all,run,now,balance,debit,credit,err});
const arcade=require('./game-complete.js').createCompleteArcade({db,get,all,run,now,balance,debit,credit,err});
const catalog=[...['ruby','ocean','mint','pink','gold','ice','fire','rainbow','aurora','galaxy','glitch','lightning','sunset','neonpulse','hologram','void','stardust','phoenix'].map(k=>({id:'style_'+k,kind:'style',label:k[0].toUpperCase()+k.slice(1)+' Name FX',price_cents:1000000,description:'Special profile name style'})),...['star','moon','heart','bolt','flame','crown','diamond','wings','dragon','comet','controller','ghost','samurai','planet','phoenix','infinity'].map(k=>({id:'badge_'+k,kind:'badge',label:k[0].toUpperCase()+k.slice(1)+' Badge',price_cents:1000000,description:'Profile icon beside your name'}))];
function shopState(uid){const c=get('SELECT style,badge FROM cosmetics WHERE user_id=?',uid)||{style:'none',badge:'none'};return {balance_cents:balance(uid),catalog,owned:all('SELECT item_id FROM owned_cosmetics WHERE user_id=?',uid).map(x=>x.item_id),equipped:c,is_admin:!!userInfo(uid)?.is_admin};}
function api(action,input,q,s,req){
 if(action==='session')return {user:s.user_id?userInfo(s.user_id):null,csrf:s.csrf};
 if(action==='register'||action==='login'){
  const name=str(input.username,30).trim(),password=str(input.password,130);
  if(!/^[A-Za-z0-9_]{3,24}$/.test(name))err('Username must have 3–24 letters, numbers, or underscores.');
  if(action==='register'&&!/^\d{4}$/.test(password))err('PIN must be exactly four digits. Consider changing it to a stronger password after signing in.');
  if(action==='login'&&(password.length<4||password.length>128))err('Please enter your password.');
  let uid;
  if(action==='register'){
   try{uid=Number(run('INSERT INTO users(username,password_hash,created_at) VALUES(?,?,?)',name,hashPassword(password),now()).lastInsertRowid);}catch(e){if(String(e.message).includes('UNIQUE'))err('Username already taken.');throw e;}
  }else{
   // Usernames are case-insensitive; passwords remain case-sensitive.
   // No timed account lockout after failed logins.
   const u=get('SELECT id,password_hash FROM users WHERE username=? COLLATE NOCASE',name);
   if(!u||!verifyPassword(password,u.password_hash))err('Wrong username or password.',401);
   uid=u.id;
  }
  run('UPDATE sessions SET user_id=?,csrf=?,last_at=? WHERE sid=?',uid,rand(24),now(),s.sid);
  balance(uid);return {csrf:get('SELECT csrf FROM sessions WHERE sid=?',s.sid).csrf};
 }
 const user=needUser(s),uid=user.id;
 if(action==='admin_users'){
  if(!user.is_admin)err('Admin permission required.',403);
  const term=str(q.get('q')||'',64).trim(),page=Math.min(10000,Math.max(1,i(q.get('page'))||1)),limit=25;
  const filter=" WHERE (instr(lower(u.username),lower(?))>0 OR instr(lower(COALESCE(u.display_name,'')),lower(?))>0)";
  const pattern=term;
  const total=get('SELECT COUNT(*) total FROM users u'+(term?filter:''),...(term?[pattern,pattern]:[])).total;
  const users=all(`SELECT u.id,u.username,COALESCE(u.display_name,u.username) display_name,u.role,u.created_at,
    (SELECT MAX(last_at) FROM sessions s WHERE s.user_id=u.id) last_seen,
    (SELECT room_id FROM presence p WHERE p.user_id=u.id AND p.updated_at>?) voice_room
    FROM users u ${term?filter:''} ORDER BY CASE u.role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 WHEN 'moderator' THEN 1 ELSE 0 END DESC, LOWER(u.username),u.id LIMIT ? OFFSET ?`,now()-25,...(term?[pattern,pattern]:[]),limit,(page-1)*limit);
  return {users,total,page,pages:Math.max(1,Math.ceil(total/limit)),
    stats:{registered:get('SELECT COUNT(*) n FROM users').n,online:get('SELECT COUNT(DISTINCT user_id) n FROM sessions WHERE user_id IS NOT NULL AND last_at>?',now()-120).n,voice:get('SELECT COUNT(*) n FROM presence WHERE updated_at>?',now()-25).n},
    me:{id:user.id,username:user.username,role:user.role}};
 }
 if(action==='admin_wallet_members'){
  if(!user.is_admin)err('Admin permission required.',403);
  const term=str(q.get('q')||'',64).trim();
  const users=all(`SELECT id,username,COALESCE(display_name,username) display_name,role
    FROM users WHERE instr(lower(username),lower(?))>0 OR instr(lower(COALESCE(display_name,'')),lower(?))>0
    ORDER BY CASE role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 WHEN 'moderator' THEN 1 ELSE 0 END DESC,lower(username)
    LIMIT 100`,term,term);
  return {users};
 }
 if(action==='admin_wallet_balance'){
  if(!user.is_admin)err('Admin permission required.',403);
  const targetId=i(q.get('user_id'));
  const target=get('SELECT id,username FROM users WHERE id=?',targetId);
  if(!target)err('Member not found.',404);
  return {user_id:target.id,username:target.username,balance_cents:balance(target.id)};
 }
 if(action==='admin_wallet_adjust'){
  if(req.method!=='POST')err('POST required.',405);
  if(!user.is_admin)err('Admin permission required.',403);
  const targetId=i(input.user_id),cents=Number(input.amount_cents),mode=input.mode;
  const target=get('SELECT id,username FROM users WHERE id=?',targetId);
  if(!target||!Number.isSafeInteger(cents)||cents<1||cents>1000000000)err('Choose a member and an amount up to $10,000,000.',400);
  if(mode!=='add'&&mode!=='remove')err('Invalid adjustment mode.',400);
  // Make balance adjustment and audit entry atomic.
  db.exec('BEGIN IMMEDIATE');
  try{
   balance(targetId);
   if(mode==='add')credit(targetId,cents);else debit(targetId,cents);
   audit(user,target,'wallet',`${mode==='add'?'+':'-'}$${(cents/100).toFixed(2)} virtual dollars`);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return {balance_cents:balance(targetId),username:target.username};
 }
 if(action==='admin_audit'){
  if(!user.is_admin)err('Admin permission required.',403);
  return {events:all('SELECT id,actor_name,target_name,action,detail,created_at FROM admin_audit ORDER BY id DESC LIMIT 40')};
 }
 if(action==='admin_set_role'){
  if(req.method!=='POST')err('POST required.',405);
  if(!user.is_admin)err('Admin permission required.',403);
  const target=get('SELECT id,username login_name,role FROM users WHERE id=?',i(input.user_id));
  if(!target)err('User not found.',404);
  if(target.id===uid||target.role==='owner'||!canManage(user,target))err('You cannot change this account.',403);
  const next=str(input.role,16);
  if(!['member','moderator','admin'].includes(next))err('Invalid role.');
  if(next==='admin'&&user.role!=='owner')err('Only the owner can grant Administrator.',403);
  if(roleLevel({role:next})>=roleLevel(user))err('You cannot assign a role equal to your own.',403);
  if(next===target.role)return {changed:false};
  run('UPDATE users SET role=? WHERE id=?',next,target.id);
  audit(user,target,'role',target.role+' → '+next);
  return {changed:true,role:next};
 }
 if(action==='admin_delete_user'){
  if(req.method!=='POST')err('POST required.',405);
  if(!user.is_admin)err('Admin permission required.',403);
  const target=get('SELECT id,username login_name,role FROM users WHERE id=?',i(input.user_id));
  if(!target)err('User not found.',404);
  if(target.id===uid||target.role==='owner'||!canManage(user,target))err('You cannot delete this account.',403);
  if(str(input.confirm_username,24).toLocaleLowerCase('en-US')!==target.login_name.toLocaleLowerCase('en-US'))err('Confirmation username does not match.',400);
  const actorPassword=str(input.admin_password,128);
  const secret=get('SELECT password_hash FROM users WHERE id=?',uid);
  if(!actorPassword||!verifyPassword(actorPassword,secret.password_hash))err('Your administrator password is incorrect.',403);
  db.exec('BEGIN IMMEDIATE');
  try{
   // All account-owned data and active sessions are removed atomically.
   run('DELETE FROM reactions WHERE user_id=? OR message_id IN (SELECT id FROM messages WHERE user_id=?)',target.id,target.id);
   run('UPDATE messages SET reply_to=NULL WHERE reply_to IN (SELECT id FROM messages WHERE user_id=?)',target.id);
   const existingTables=new Set(all("SELECT name FROM sqlite_master WHERE type='table'").map(row=>row.name));
   for(const table of ['messages','sessions','presence','signals','typing','wallets','cosmetics','owned_cosmetics','hilo_games','arcade_rounds','gold_games','rv_mines','rv_dragon','rv_chicken','rv_blackjack','rv_skins']){
    if(!existingTables.has(table))continue;
    if(table==='signals')run('DELETE FROM signals WHERE from_id=? OR to_id=?',target.id,target.id);
    else run(`DELETE FROM ${table} WHERE user_id=?`,target.id);
   }
   run("UPDATE rv_trades SET status='cancelled',updated_at=? WHERE status='pending' AND (sender_id=? OR recipient_id=?)",now(),target.id,target.id);
   run('DELETE FROM rv_trades WHERE sender_id=? OR recipient_id=?',target.id,target.id);
   run('DELETE FROM attachments WHERE uploader_id=?',target.id);
   run('UPDATE rooms SET created_by=NULL WHERE created_by=?',target.id);
   run('DELETE FROM users WHERE id=?',target.id);
   audit(user,target,'delete','Deleted account and associated data');
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  // A removed member's open voice signaling socket must not remain connected.
  for(const [room,members] of peers){const ws=members.get(target.id);if(ws){leaveSocket(ws);try{ws.close(4003,'Account removed');}catch{}}}
  return {deleted:true};
 }
 if(action==='logout'){voiceLeave(uid);run('UPDATE sessions SET user_id=NULL,csrf=? WHERE sid=?',rand(24),s.sid);return {};}
 if(action==='rooms'){
  run('DELETE FROM presence WHERE updated_at<?',now()-22);
  const rooms=all('SELECT id,name,kind,created_by FROM rooms ORDER BY id');const voice_members={};
  for(const room of rooms.filter(x=>x.kind==='voice'))voice_members[room.id]=statusRoom(room.id);
  return {rooms,voice_members};
 }
 if(action==='create_room'){
  const name=str(input.name,40).trim(),kind=str(input.kind,10);
  if(!/^[\p{L}\p{N} _-]{2,32}$/u.test(name)||!['text','voice'].includes(kind))err('Invalid channel name or type.');
  try{return {id:Number(run('INSERT INTO rooms(name,kind,created_by,created_at) VALUES(?,?,?,?)',name,kind,uid,now()).lastInsertRowid)};}catch(e){if(String(e.message).includes('UNIQUE'))err('Channel name already in use.');throw e;}
 }
 if(action==='manage_channel'){
  const rid=i(input.room),r=get('SELECT * FROM rooms WHERE id=?',rid);if(!r)err('Channel not found.',404);
  if(protectedRooms.has(r.name.toLowerCase())||!user.is_admin&&r.created_by!==uid)err('You cannot edit this channel.',403);
  if(input.operation==='rename'){
   const name=str(input.name,36).trim();if(!/^[\p{L}\p{N} _-]{2,32}$/u.test(name)||protectedRooms.has(name.toLowerCase()))err('Invalid channel name.');
   try{run('UPDATE rooms SET name=? WHERE id=?',name,rid);}catch{err('Channel name already in use.');}return {room:rid,name};
  }if(input.operation==='delete'){
   if(r.kind==='voice'&&statusRoom(rid).length)err('Move users out of the voice channel first.');
   run('DELETE FROM messages WHERE room_id=?',rid);run('DELETE FROM rooms WHERE id=?',rid);return {};
  }err('Unknown channel action.');
 }
 if(action==='members')return {members:all(`SELECT u.id,COALESCE(u.display_name,u.username) username,u.role,p.room_id,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM users u LEFT JOIN presence p ON u.id=p.user_id AND p.updated_at>? LEFT JOIN cosmetics c ON c.user_id=u.id ORDER BY LOWER(u.username)`,now()-22)};
 if(action==='rename_member'){
  const target=i(input.user_id),nick=str(input.nickname,40).trim();
  if(target!==uid&&!isStaff(user))err('Only moderators may rename other members.',403);
  if(target!==uid){const person=userInfo(target);if(!person||roleLevel(user)<=roleLevel(person))err('Cannot rename an equal or higher role.',403);}
  if(nick&&!/^[\p{L}\p{N} _-]{2,32}$/u.test(nick))err('Invalid nickname.');
  const r=run('UPDATE users SET display_name=? WHERE id=?',nick||null,target);if(!r.changes&&!get('SELECT id FROM users WHERE id=?',target))err('User not found.');return {};
 }
 if(action==='messages'||action==='search'){
  const rid=i(q.get('room')),r=requireRoom(rid,'text'),after=i(q.get('after')),term=str(q.get('q'),100).toLowerCase();
  if(action==='search'&&(term.length<2||term.length>80))err('Search needs 2–80 characters.');
  const raw=action==='search' ? all(`SELECT m.*,COALESCE(u.display_name,u.username) username,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM messages m JOIN users u ON u.id=m.user_id LEFT JOIN cosmetics c ON c.user_id=u.id WHERE m.room_id=? ORDER BY m.id DESC LIMIT 10000`,rid).filter(x=>String(x.body||'').toLowerCase().includes(term)).slice(0,100) : after?all(`SELECT m.*,COALESCE(u.display_name,u.username) username,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM messages m JOIN users u ON u.id=m.user_id LEFT JOIN cosmetics c ON c.user_id=u.id WHERE m.room_id=? AND m.id>? ORDER BY m.id ASC LIMIT 100`,rid,after):all(`SELECT m.*,COALESCE(u.display_name,u.username) username,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM messages m JOIN users u ON u.id=m.user_id LEFT JOIN cosmetics c ON c.user_id=u.id WHERE m.room_id=? ORDER BY m.id DESC LIMIT 100`,rid).reverse();
  return {messages:raw.map(m=>{const reply=m.reply_to?get('SELECT body,user_id FROM messages WHERE id=?',m.reply_to):null;const reply_user=reply?userInfo(reply.user_id)?.username:null;return {...m,id:m.id,user_id:m.user_id,image_id:null,file_id:m.file_id||null,...(m.file_id?(()=>{const a=get('SELECT filename,mime,size,preview FROM attachments WHERE id=?',m.file_id);return a?{file_name:a.filename,file_size:a.size,file_preview:a.preview}:{};})():{}),reply_user,reply_body:reply?.body||null,reactions:all('SELECT r.emoji,r.user_id id,COALESCE(u.display_name,u.username) username FROM reactions r JOIN users u ON r.user_id=u.id WHERE r.message_id=?',m.id)};})};
 }
 if(action==='send'){
  const rid=i(input.room);requireRoom(rid,'text');const body=str(input.body,2001).trim();if(!body||body.length>2000)err('Message must be 1–2000 characters.');
  if(input.reply_to&&!get('SELECT id FROM messages WHERE id=? AND room_id=?',i(input.reply_to),rid))err('Reply not found.');
  const prev=get('SELECT created_at FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 1',uid);if(prev?.created_at>=now())err('Please wait a second between messages.',429);
  return {id:Number(run('INSERT INTO messages(room_id,user_id,body,reply_to,created_at) VALUES(?,?,?,?,?)',rid,uid,body,i(input.reply_to)||null,now()).lastInsertRowid)};
 }
 if(['edit_message','delete_message','react'].includes(action)){
  const mid=i(input.id),m=get('SELECT * FROM messages WHERE id=?',mid);if(!m)err('Message not found.',404);
  if(action==='react'){if(!['👍','❤️','😂','🔥','🎉','😮','😢'].includes(input.emoji))err('Invalid emoji.');const hit=get('SELECT * FROM reactions WHERE message_id=? AND user_id=? AND emoji=?',mid,uid,str(input.emoji,10));if(hit)run('DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?',mid,uid,input.emoji);else run('INSERT INTO reactions(message_id,user_id,emoji) VALUES(?,?,?)',mid,uid,input.emoji);return {};}
  if(m.user_id!==uid&&(action!=='delete_message'||!isStaff(user)||roleLevel(user)<=roleLevel(userInfo(m.user_id))))err('You can only edit your messages or moderate lower-role messages.',403);
  if(action==='delete_message'){run('DELETE FROM reactions WHERE message_id=?',mid);run('DELETE FROM messages WHERE id=?',mid);}else {const body=str(input.body,2001).trim();if(!body||body.length>2000)err('Invalid message.');run('UPDATE messages SET body=?,edited_at=? WHERE id=?',body,now(),mid);}return {};
 }
 if(action==='typing'){const rid=i(input.room);requireRoom(rid,'text');run('INSERT INTO typing(user_id,room_id,updated_at) VALUES(?,?,?) ON CONFLICT(user_id,room_id) DO UPDATE SET updated_at=excluded.updated_at',uid,rid,now());return {};}
 if(action==='typing_status'){const rid=i(q.get('room'));requireRoom(rid,'text');return {names:all('SELECT COALESCE(u.display_name,u.username) name FROM typing t JOIN users u ON t.user_id=u.id WHERE t.room_id=? AND t.user_id<>? AND t.updated_at>? LIMIT 4',rid,uid,now()-4).map(x=>x.name)};}
 if(action==='voice_join'){
  const rid=i(input.room);requireRoom(rid,'voice');const others=statusRoom(rid).filter(p=>p.id!==uid);if(others.length>=19)err('Voice room is full (max 20 users).',409);
  voiceLeave(uid);const voice_token=rand(16);run('INSERT OR REPLACE INTO presence(user_id,room_id,session_token,updated_at) VALUES(?,?,?,?)',uid,rid,voice_token,now());return {peers:others.map(x=>({id:x.id,username:x.username,sharing:x.sharing})),voice_token};
 }
 if(['voice_ping','voice_activity','voice_share','voice_leave','voice_disconnect_user'].includes(action)){
  if(action==='voice_leave'){voiceLeave(uid,str(input.voice_token,32));return {};}
  if(action==='voice_disconnect_user'){const target=i(input.user_id);if(!target)err('Select a user.');if(target!==uid&&(!isStaff(user)||roleLevel(user)<=roleLevel(userInfo(target))))err('Only staff may disconnect lower-role members.',403);voiceLeave(target);return {};}
  const rid=i(input.room),token=str(input.voice_token,32);if(!voiceValid(uid,rid,token))err('Voice session expired. Rejoin.',409);
  if(action==='voice_ping'){run('UPDATE presence SET updated_at=? WHERE user_id=?',now(),uid);return {peers:statusRoom(rid).filter(x=>x.id!==uid)};}
  if(action==='voice_activity'){run('UPDATE presence SET speaking=?,muted=? WHERE user_id=?',input.speaking?1:0,input.muted?1:0,uid);return {};}
  if(action==='voice_share'){run('UPDATE presence SET sharing=? WHERE user_id=?',input.sharing?1:0,uid);return {sharing:!!input.sharing};}
 }
 if(action==='profile_wallet'){const target=i(q.get('user_id')),person=userInfo(target);if(!person)err('User not found.',404);return {user_id:target,username:person.username,balance_cents:balance(target),skin_count:get('SELECT COUNT(*) n FROM rv_skins WHERE user_id=?',target).n};}
 if(action==='wallet_send'){const target=i(input.to_user_id),amount=i(input.amount_cents);if(!target||uid===target||!get('SELECT id FROM users WHERE id=?',target)||amount<1||amount>1e12)err('Choose a recipient and valid amount.');db.exec('BEGIN IMMEDIATE');try{balance(target);debit(uid,amount);credit(target,amount);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}return {balance_cents:balance(uid),event:{kind:'transfer',amount_cents:amount,to:target}};}
 if(action==='leaderboard'){return {leaders:all(`SELECT u.id,COALESCE(u.display_name,u.username) username,COALESCE(w.cents,100000) balance_cents,COALESCE(c.style,'none') style,COALESCE(c.badge,'none') badge FROM users u LEFT JOIN wallets w ON w.user_id=u.id LEFT JOIN cosmetics c ON c.user_id=u.id ORDER BY balance_cents DESC,u.id LIMIT 10`).map((r,idx)=>({...r,rank:idx+1})),updated_at:now()};}
 if(action==='wallet'||action.startsWith('hilo_'))return hiloApi(action,input,uid);
 if(action==='arcade_state')return arcade.act(action,input,q,uid);
 if(action==='shop_state'||action==='shop_buy'||action==='shop_equip'||action==='shop_change_password'){
  if(action==='shop_state')return shopState(uid);
  if(action==='shop_buy'){const item=catalog.find(x=>x.id===input.item_id);if(!item)err('Cosmetic not found.');if(get('SELECT 1 FROM owned_cosmetics WHERE user_id=? AND item_id=?',uid,item.id))err('Already owned.');debit(uid,item.price_cents);run('INSERT INTO owned_cosmetics(user_id,item_id) VALUES(?,?)',uid,item.id);return shopState(uid);}
  if(action==='shop_equip'){const kind=str(input.kind,12),id=str(input.item_id,60);if(!['style','badge'].includes(kind))err('Invalid cosmetic kind.');if(id!=='none'&&!get('SELECT 1 FROM owned_cosmetics WHERE user_id=? AND item_id=?',uid,id))err('Buy the cosmetic first.');run('INSERT OR IGNORE INTO cosmetics(user_id) VALUES(?)',uid);run(`UPDATE cosmetics SET ${kind}=? WHERE user_id=?`,id,uid);return shopState(uid);}
  if(action==='shop_change_password'){if(!user.is_admin)err('Only administrators can change this password.',403);const current=str(input.current_password,130),fresh=str(input.new_password,130),old=get('SELECT password_hash FROM users WHERE id=?',uid);if(!verifyPassword(current,old.password_hash)||fresh.length<12||fresh.length>128)err('Wrong old password or new password too short.');run('UPDATE users SET password_hash=? WHERE id=?',hashPassword(fresh),uid);return {changed:true};}
 }
 if(action==='security_status'||action==='security_migrate')return {chat_cipher:'Node.js SQLite (not encrypted at rest)',media_cipher:'WebRTC DTLS-SRTP',server_managed_key:false,is_end_to_end_chat:false,legacy_message_count:0,legacy_file_count:0,migrated:0,encrypted:0,is_admin:user.is_admin,migration_admin:false,pending_messages:0,pending_files:0};
 if(action==='security_password_change'){const old=get('SELECT password_hash FROM users WHERE id=?',uid);if(!verifyPassword(str(input.current_password,128),old.password_hash))err('Wrong password.',403);const fresh=str(input.new_password,128);if(fresh.length<12||fresh.length>128)err('Password must have 12–128 characters.');run('UPDATE users SET password_hash=? WHERE id=?',hashPassword(fresh),uid);return {changed:true};}
 if(action==='slot_spin')return games.slots(input,uid);
 if(['rv13_state','rv13_play','rv13_gold_start','rv13_gold_step','rv13_gold_cashout'].includes(action))return games.v13(action,input,uid);
 if(['arcade_play','plinko_play','keno_play','limbo_play','skin_images','user_inventory','case_open','skin_sell','trade_offer','trade_accept','trade_decline','trade_cancel'].includes(action)||action.startsWith('dragon_')||action.startsWith('blackjack_')||action.startsWith('mines_')||action.startsWith('chicken_'))return arcade.act(action,input,q,uid);
 err('Unknown action: '+action,404);
}
function fastApi(action,input,q,s){const uid=needUser(s).id,rid=i(input.room??q.get('room')),token=str(input.voice_token??q.get('voice_token'),32);if(!voiceValid(uid,rid,token))err('Not connected to this voice channel. Rejoin.',403);
 if(action==='ice')return iceServers();
 if(action==='signal'){
  const to=i(input.to);if(!to||to===uid||!statusRoom(rid).some(m=>m.id===to))err('Peer not in voice room.',409);
  relay(uid,rid,to,input.payload);return {};
 }
 if(action==='sync'){
  run('UPDATE presence SET updated_at=? WHERE user_id=?',now(),uid);
  const incoming=all('SELECT * FROM signals WHERE to_id=? AND room_id=? ORDER BY id LIMIT 150',uid,rid);
  for(const sig of incoming)run('DELETE FROM signals WHERE id=?',sig.id);
  return {peers:statusRoom(rid).filter(m=>m.id!==uid).map(x=>({id:x.id,username:x.username,sharing:x.sharing})),signals:incoming.map(x=>({from:x.from_id,payload:JSON.parse(x.payload)}))};
 }
 err('Unknown voice action.',404);
}
const MAX_ATTACHMENT=30*1024*1024;
function parseMultipart(buffer,contentType){
 const match=/^multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType||'');
 if(!match)err('Expected multipart file upload.',415);
 const boundary=Buffer.from('--'+(match[1]||match[2]),'latin1'),sep=Buffer.from('\r\n--'+(match[1]||match[2]),'latin1');
 if(!buffer.subarray(0,boundary.length).equals(boundary))err('Invalid upload boundary.');
 const fields={};let file=null,position=boundary.length;
 for(let parts=0;parts<10;parts++){
  if(buffer.subarray(position,position+2).toString()==='--')break;
  if(buffer.subarray(position,position+2).toString()!=='\r\n')err('Malformed multipart body.');
  const start=position+2,headerEnd=buffer.indexOf('\r\n\r\n',start);
  if(headerEnd<0||headerEnd-start>8192)err('Invalid upload headers.');
  const headers=buffer.subarray(start,headerEnd).toString('latin1');
  const disp=/content-disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i.exec(headers);
  if(!disp)err('Missing upload field name.');
  const bodyStart=headerEnd+4,end=buffer.indexOf(sep,bodyStart);
  if(end<0)err('Incomplete multipart upload.');
  const bytes=buffer.subarray(bodyStart,end),name=disp[1];
  if(name==='attachment'){
   if(file)err('Only one attachment is allowed.');
   file={filename:disp[2]||'file',mime:(/content-type:\s*([^\r\n]+)/i.exec(headers)||[])[1]||'application/octet-stream',bytes};
  }else if(['room','body','reply_to'].includes(name))fields[name]=bytes.toString('utf8');
  position=end+sep.length;
 }
 return {fields,file};
}
function safeFilename(name){return String(name||'attachment').replace(/[/\\\r\n\x00-\x1f\x7f]/g,'').slice(0,140)||'attachment';}
function uploadIsImage(bytes,mime){
 if(mime==='image/png')return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(mime==='image/jpeg')return bytes.length>3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(mime==='image/webp')return bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
 if(mime==='image/gif')return ['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString());
 return false;
}
async function postAttachment(req,uid){
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>MAX_ATTACHMENT+16384)err('Maximum file size is 30 MB.',413);chunks.push(chunk);}
 const {fields,file}=parseMultipart(Buffer.concat(chunks),req.headers['content-type']);
 if(!file||!file.bytes.length||file.bytes.length>MAX_ATTACHMENT)err('Choose a file smaller than 30 MB.');
 const room=i(fields.room);requireRoom(room,'text');
 const body=str(fields.body||'',2001).trim();if(body.length>2000)err('Message is too long.');
 const reply=i(fields.reply_to);if(reply&&!get('SELECT id FROM messages WHERE id=? AND room_id=?',reply,room))err('Reply not found.',404);
 const prev=get('SELECT created_at FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 1',uid);if(prev?.created_at>=now())err('Please wait a second between messages.',429);
 const filename=safeFilename(file.filename);
 const mime=/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.mime)?file.mime.toLowerCase():'application/octet-stream';
 const preview=uploadIsImage(file.bytes,mime)?1:0;
 const storedName=rand(24)+'.bin',filepath=path.join(FILE_DIR,storedName);
 fs.writeFileSync(filepath,file.bytes,{flag:'wx',mode:0o600});
 try{
  db.exec('BEGIN IMMEDIATE');
  const messageId=Number(run('INSERT INTO messages(room_id,user_id,body,reply_to,created_at) VALUES(?,?,?,?,?)',room,uid,body,reply||null,now()).lastInsertRowid);
  const id=Number(run('INSERT INTO attachments(message_id,uploader_id,filename,stored_name,mime,size,preview,created_at) VALUES(?,?,?,?,?,?,?,?)',messageId,uid,filename,storedName,mime,file.bytes.length,preview,now()).lastInsertRowid);
  run('UPDATE messages SET file_id=? WHERE id=?',id,messageId);
  db.exec('COMMIT');return {id:messageId,file_id:id};
 }catch(e){try{db.exec('ROLLBACK');}catch{}try{fs.unlinkSync(filepath);}catch{}throw e;}
}
function serveAttachment(req,resp,q,s){
 needUser(s);
 const id=i(q.get('id')),a=get('SELECT * FROM attachments WHERE id=?',id);
 if(!a||!get('SELECT id FROM messages WHERE id=? AND file_id=?',a.message_id,id))err('Attachment not found.',404);
 const file=path.join(FILE_DIR,a.stored_name);
 if(!fs.existsSync(file))err('Attachment not found on persistent disk.',404);
 const preview=q.get('preview')==='1'&&!!a.preview;
 const filename=encodeURIComponent(a.filename);
 resp.writeHead(200,{
  'Content-Type':preview?a.mime:'application/octet-stream',
  'Content-Length':fs.statSync(file).size,
  'Content-Disposition':`${preview?'inline':'attachment'}; filename*=UTF-8''${filename}`,
  'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff'
 });
 if(req.method==='HEAD')return resp.end();
 return fs.createReadStream(file).pipe(resp);
}
function json(resp,obj,status=200){resp.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});resp.end(JSON.stringify(obj));}
function mime(name){const ext=path.extname(name).toLowerCase();return ({'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.html':'text/html; charset=utf-8'})[ext]||'application/octet-stream';}
const server=http.createServer(async(req,resp)=>{
 resp.setHeader('X-Content-Type-Options','nosniff');resp.setHeader('X-Frame-Options','DENY');resp.setHeader('Referrer-Policy','same-origin');resp.setHeader('Permissions-Policy','camera=(), microphone=(self), display-capture=(self)');
 if(req.headers['x-forwarded-proto']==='https')resp.setHeader('Strict-Transport-Security','max-age=31536000');
 try{
  if(req.url==='/healthz')return json(resp,{ok:true,mode:'node-only'});
  if(req.url?.split('?')[0]==='/events/build'){
   if(req.method!=='GET')err('Method not allowed.',405);
   // An open Server-Sent Events stream reconnects as soon as Render's new
   // server is live, even if the visitor has left their tab in the background.
   resp.writeHead(200,{
    'Content-Type':'text/event-stream; charset=utf-8',
    'Cache-Control':'no-cache, no-store, no-transform',
    'Connection':'keep-alive',
    'X-Accel-Buffering':'no',
    'X-Content-Type-Options':'nosniff'
   });
   resp.flushHeaders();
   resp.write('retry: 2000\n\n');
   resp.write(`event: build\ndata: ${JSON.stringify({ok:true,build:BUILD_ID,short:BUILD_SHORT})}\n\n`);
   // Heartbeats help proxies preserve idle SSE connections.
   const beat=setInterval(()=>{
    if(resp.destroyed||resp.writableEnded)return clearInterval(beat);
    try{resp.write(': ping\n\n');}catch{clearInterval(beat);}
   },15000);
   const cleanup=()=>clearInterval(beat);
   req.once('close',cleanup);resp.once('close',cleanup);
   return;
  }
  if(req.url?.split('?')[0]==='/version')return json(resp,{ok:true,build:BUILD_ID,short:BUILD_SHORT});
  const url=new URL(req.url,'http://localhost'),pathname=decodeURIComponent(url.pathname);
  if(pathname==='/index.php'||pathname==='/voice_fast.php'||pathname==='/api'){
   const action=url.searchParams.get('api')||'session';const s=session(req,resp);
   if(req.method==='POST'){
    // Reject cross-origin state-changing requests even if a browser sends a cookie.
    const origin=req.headers.origin;if(origin&&new URL(origin).host!==req.headers.host)err('Invalid request origin.',403);
    if(req.headers['x-csrf-token']!==s.csrf)err('Invalid session token. Reload the page.',403);
   }
   if(action==='chat_file'||action==='chat_image'){
    if(!['GET','HEAD'].includes(req.method))err('Method not allowed.',405);
    return serveAttachment(req,resp,url.searchParams,s);
   }
   if(action==='send_attachment'||action==='send_image'){
    if(req.method!=='POST')err('POST required.',405);
    return json(resp,{ok:true,...await postAttachment(req,needUser(s).id)});
   }
   let input={};if(req.method==='POST'){
    const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>65536)err('Request is too large.',413);chunks.push(chunk);}
    try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{err('Invalid request JSON.');}
   }
   const result=pathname==='/voice_fast.php'?fastApi(action,input,url.searchParams,s):api(action,input,url.searchParams,s,req);
   return json(resp,{ok:true,...result});
  }
  if(!['GET','HEAD'].includes(req.method))err('Method not allowed.',405);
  if(['/admin','/admin/','/admin.html','/admin/index.html'].includes(pathname)){
   const s=session(req,resp),u=s.user_id&&userInfo(s.user_id);
   if(!u?.is_admin){resp.writeHead(302,{Location:'/?admin=1','Cache-Control':'no-store'});return resp.end();}
   const nonce=crypto.randomBytes(16).toString('base64');
   const html=fs.readFileSync(path.join(ROOT,'admin.html'),'utf8')
    .replaceAll('__CSP_NONCE__',nonce).replace('__SESSION_CSRF__',JSON.stringify(s.csrf)).replaceAll('__BUILD_ID__',JSON.stringify(BUILD_ID)).replaceAll('__ASSET_VERSION__',BUILD_SHORT);
   resp.setHeader('Content-Security-Policy',`default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; img-src 'self' data:; connect-src 'self';`);
   resp.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return resp.end(req.method==='HEAD'?'':html);
  }
  if(pathname==='/'||pathname==='/index.html'){
   const s=session(req,resp);const nonce=crypto.randomBytes(16).toString('base64');
   const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8')
    .replaceAll('__CSP_NONCE__',nonce).replace('__SESSION_CSRF__',JSON.stringify(s.csrf)).replaceAll('__BUILD_ID__',JSON.stringify(BUILD_ID)).replaceAll('__ASSET_VERSION__',BUILD_SHORT);
   resp.setHeader('Content-Security-Policy',`default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self' https: wss:; font-src 'self' data:; media-src 'self' blob:`);
   resp.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return resp.end(req.method==='HEAD'?'':html);
  }
  // Static files must never expose server source, SQLite DB, PHP configuration or admin HTML.
  if(pathname==='/admin.html')err('Not found.',404);
  const filename=path.resolve(ROOT,'.'+pathname);if(!filename.startsWith(ROOT+path.sep)||!fs.existsSync(filename)||!fs.statSync(filename).isFile())err('Not found.',404);
  const st=fs.statSync(filename);resp.writeHead(200,{'Content-Type':mime(filename),'Content-Length':st.size,'Cache-Control':/[.](?:js|css|html)$/i.test(filename)?'no-cache, must-revalidate':'public, max-age=3600'});
  if(req.method==='HEAD')return resp.end();return fs.createReadStream(filename).pipe(resp);
 }catch(e){if((e.status||500)>=500)console.error('Server error',e);return json(resp,{ok:false,error:e.status?e.message:'Unexpected server error.'},e.status||500);}
});
const wss=new WebSocketServer({noServer:true,maxPayload:65000,perMessageDeflate:false});
server.on('upgrade',(req,socket,head)=>{
 try{
  const url=new URL(req.url,'http://localhost');if(url.pathname!=='/ws/voice')return socket.destroy();
  if(!req.headers.origin||new URL(req.headers.origin).host!==req.headers.host)return socket.destroy();
  const uid=cookie(req)&&get('SELECT user_id FROM sessions WHERE sid=? AND last_at>?',cookie(req),now()-14*86400)?.user_id;
  const room=i(url.searchParams.get('room')),token=str(url.searchParams.get('voice_token'),32);
  if(!uid||!voiceValid(uid,room,token))return socket.destroy();
  wss.handleUpgrade(req,socket,head,(ws)=>{
   ws.uid=uid;ws.room=room;ws.voiceToken=token;ws.isAlive=true;
   const people=liveRoom(room);const old=people.get(uid);
   if(old&&old!==ws){try{old.close(4001,'Another tab connected');}catch{}}
   const current=[...people.values()].filter(p=>p!==old).map(p=>({id:p.uid,username:userInfo(p.uid)?.username||'Member'}));
   people.set(uid,ws);send(ws,{type:'ready',peers:current});
   for(const [id,peer] of people)if(id!==uid)send(peer,{type:'peer-joined',id:uid,username:userInfo(uid)?.username||'Member'});
   ws.on('pong',()=>{ws.isAlive=true;try{run('UPDATE presence SET updated_at=? WHERE user_id=? AND session_token=?',now(),uid,token);}catch(error){console.warn('Voice heartbeat could not persist:',error.message);}});
   ws.on('message',(message,binary)=>{
    if(binary||!voiceValid(uid,room,token))return ws.close(4003,'Voice session expired');
    let data;try{data=JSON.parse(String(message));}catch{return;}
    if(data?.type!=='signal')return;const to=i(data.to);
    if(!to||to===uid||!statusRoom(room).some(x=>x.id===to))return;
    try{relay(uid,room,to,data.payload);}catch(e){console.warn('Rejected voice signal:',e.message);}
   });
   ws.on('close',()=>leaveSocket(ws));ws.on('error',()=>leaveSocket(ws));
  });
 }catch(e){console.warn('WebSocket upgrade blocked:',e.message);socket.destroy();}
});
setInterval(()=>{
 for(const people of peers.values())for(const ws of people.values()){
  if(!ws.isAlive||!voiceValid(ws.uid,ws.room,ws.voiceToken)){try{ws.terminate();}catch{};leaveSocket(ws);continue;}
  ws.isAlive=false;try{ws.ping();}catch{ws.terminate();leaveSocket(ws);}
 }
 run('DELETE FROM sessions WHERE last_at<?',now()-14*86400);
 run('DELETE FROM signals WHERE created_at<?',now()-90);
},12000).unref();
server.listen(PORT,'0.0.0.0',()=>console.log(`Voicey live on port ${PORT} · persistent DATA_DIR=${DATA}`));
