'use strict';
// Voicey original virtual-credit arcade. All wager changes settle inside SQLite transactions.
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const rand=(min,max)=>crypto.randomInt(min,max+1);
const shuffle=arr=>{for(let j=arr.length-1;j>0;j--){const k=rand(0,j);[arr[j],arr[k]]=[arr[k],arr[j]];}return arr;};
const safeJson=(s,otherwise=[])=>{try{return JSON.parse(s);}catch{return otherwise;}};
const RED=new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const PLINKO=[72,18,5.8,2.2,.8,.45,.13,.45,.8,2.2,5.8,18,72];
const MAX_BET=1000000000; // $10M play money per round; wallet arithmetic remains safe.
function createCompleteArcade({db,get,all,run,now,balance,debit,credit,err}){
 db.exec(`CREATE TABLE IF NOT EXISTS rv_mines(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,mine_count INTEGER,bombs TEXT,picks TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'active',payout_cents INTEGER NOT NULL DEFAULT 0,created_at INTEGER);
 CREATE INDEX IF NOT EXISTS rv_mines_user ON rv_mines(user_id,id);
 CREATE TABLE IF NOT EXISTS rv_dragon(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,traps_per_row INTEGER,traps TEXT,picks TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'active',payout_cents INTEGER NOT NULL DEFAULT 0,created_at INTEGER);
 CREATE INDEX IF NOT EXISTS rv_dragon_user ON rv_dragon(user_id,id);
 CREATE TABLE IF NOT EXISTS rv_chicken(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,difficulty TEXT,steps INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'active',payout_cents INTEGER NOT NULL DEFAULT 0,created_at INTEGER);
 CREATE INDEX IF NOT EXISTS rv_chicken_user ON rv_chicken(user_id,id);
 CREATE TABLE IF NOT EXISTS rv_blackjack(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,deck TEXT,player TEXT,dealer TEXT,status TEXT NOT NULL DEFAULT 'active',payout_cents INTEGER NOT NULL DEFAULT 0,created_at INTEGER);
 CREATE INDEX IF NOT EXISTS rv_bj_user ON rv_blackjack(user_id,id);
 CREATE TABLE IF NOT EXISTS rv_skins(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL,skin_key TEXT NOT NULL,wear REAL NOT NULL,sell_value_cents INTEGER NOT NULL,created_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS rv_skin_owner ON rv_skins(user_id,id);
 CREATE TABLE IF NOT EXISTS rv_trades(id INTEGER PRIMARY KEY,sender_id INTEGER,recipient_id INTEGER,give_item_id INTEGER,want_item_id INTEGER,status TEXT DEFAULT 'pending',created_at INTEGER,updated_at INTEGER);
 CREATE INDEX IF NOT EXISTS rv_trade_sender ON rv_trades(sender_id,id);
 CREATE INDEX IF NOT EXISTS rv_trade_recipient ON rv_trades(recipient_id,id);`);
 const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'public','cs2_skins.json'),'utf8'));
 const skins=new Map(catalog.map(s=>[s.key,s]));
 const caseInfo={id:1,name:'CS2 Collector Case',price_cents:10000,jackpot_sell_cents:1000000,minimum_sell_cents:2000};
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const bet=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<100||n>MAX_BET)err('Bet must be between $1 and $10,000,000 virtual credits.',400);return n;};
 const paid=(wager,m)=>{const v=Math.floor(wager*m);if(!Number.isSafeInteger(v)||v<0||v>1000000000000)err('Payout exceeds game limits.',400);return v;};
 const record=(uid,game,wager,payout,detail={})=>run('INSERT INTO arcade_rounds(user_id,game,bet_cents,payout_cents,detail,created_at) VALUES(?,?,?,?,?,?)',uid,game,wager,payout,JSON.stringify(detail),now());
 const recent=(table,uid)=>get(`SELECT * FROM ${table} WHERE user_id=? ORDER BY id DESC LIMIT 1`,uid);
 const active=(table,uid)=>get(`SELECT * FROM ${table} WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1`,uid);
 const array=v=>safeJson(v,[]);
 const mineMulti=g=>{const p=array(g.picks).length,m=g.mine_count;let chance=1;for(let k=0;k<p;k++)chance*=(25-m-k)/(25-k);return p?Math.min(1000000,.97/chance):1;};
 const dragonMulti=g=>array(g.picks).length ? Math.min(1000000,.97*Math.pow(3/(3-g.traps_per_row),array(g.picks).length)):1;
 const CHICKEN={easy:.90,normal:.78,hard:.66};
 const chickenMulti=g=>g.steps?Math.min(1000000,.97*Math.pow(1/CHICKEN[g.difficulty],g.steps)):1;
 const mineView=g=>g&&({id:g.id,bet_cents:g.bet_cents,mine_count:g.mine_count,picks:array(g.picks),mines:g.status==='active'?[]:array(g.bombs),status:g.status,multiplier:mineMulti(g),potential_cents:g.status==='active'&&array(g.picks).length?paid(g.bet_cents,mineMulti(g)):0,payout_cents:g.payout_cents});
 const dragonView=g=>g&&({id:g.id,bet_cents:g.bet_cents,traps_per_row:g.traps_per_row,picks:array(g.picks),traps:g.status==='active'?[]:array(g.traps),status:g.status,multiplier:dragonMulti(g),potential_cents:g.status==='active'&&array(g.picks).length?paid(g.bet_cents,dragonMulti(g)):0,payout_cents:g.payout_cents});
 const chickenView=g=>g&&({id:g.id,bet_cents:g.bet_cents,difficulty:g.difficulty,steps:g.steps,status:g.status,multiplier:chickenMulti(g),potential_cents:g.status==='active'&&g.steps?paid(g.bet_cents,chickenMulti(g)):0,payout_cents:g.payout_cents});
 const cardValue=hand=>{let v=0,aces=0;for(const c of hand){v+=Math.min(10,c.rank===1?11:c.rank);if(c.rank===1)aces++;}while(v>21&&aces--)v-=10;return v;};
 const bjView=g=>{if(!g)return null;const player=array(g.player),dealer=array(g.dealer),ongoing=g.status==='active';return {id:g.id,status:g.status,bet_cents:g.bet_cents,player,dealer:ongoing?dealer.slice(0,1):dealer,dealer_hidden:ongoing,player_value:cardValue(player),dealer_value:cardValue(ongoing?dealer.slice(0,1):dealer),can_double:ongoing&&player.length===2,payout_cents:g.payout_cents};};
 const makeDeck=()=>shuffle(Array.from({length:52},(_,i)=>({rank:i%13+1,suit:['♠','♥','♦','♣'][Math.floor(i/13)]})));
 const itemView=r=>r&&({id:r.id,wear:r.wear,sell_value_cents:r.sell_value_cents,skin:skins.get(r.skin_key)||{key:r.skin_key,name:'Unknown skin',rarity:'common',icon:'🔫'}});
 const inventory=uid=>all('SELECT * FROM rv_skins WHERE user_id=? ORDER BY id DESC LIMIT 200',uid).map(itemView);
 function state(uid,event){return {balance_cents:balance(uid),mines:mineView(recent('rv_mines',uid)),dragon:dragonView(recent('rv_dragon',uid)),chicken:chickenView(recent('rv_chicken',uid)),blackjack:bjView(recent('rv_blackjack',uid)),history:all('SELECT game,bet_cents,payout_cents,detail,created_at FROM arcade_rounds WHERE user_id=? ORDER BY id DESC LIMIT 70',uid).map(r=>({...r,detail:safeJson(r.detail,{})})),cases:[caseInfo],skin_catalog:catalog,inventory:inventory(uid),users:all('SELECT id,username,COALESCE(display_name,username) display_name FROM users ORDER BY username LIMIT 500'),trades:all(`SELECT t.*,COALESCE(a.display_name,a.username,'Deleted member') sender_name,COALESCE(b.display_name,b.username,'Deleted member') recipient_name FROM rv_trades t LEFT JOIN users a ON a.id=t.sender_id LEFT JOIN users b ON b.id=t.recipient_id WHERE t.sender_id=? OR t.recipient_id=? ORDER BY t.id DESC LIMIT 75`,uid,uid).map(t=>({...t,give_item:itemView(get('SELECT * FROM rv_skins WHERE id=?',t.give_item_id)),want_item:t.want_item_id?itemView(get('SELECT * FROM rv_skins WHERE id=?',t.want_item_id)):null})),...(event?{event}:{})};}
 function mines(action,input,uid){let event;tx(()=>{
  const g=active('rv_mines',uid);
  if(action==='mines_start'){
   if(g)err('Finish your current Mines round first.',409);
   const wager=bet(input.bet_cents),count=Number(input.mine_count);if(!Number.isInteger(count)||count<1||count>24)err('Choose 1–24 mines.');
   debit(uid,wager);const bombs=shuffle(Array.from({length:25},(_,j)=>j)).slice(0,count);
   run('INSERT INTO rv_mines(user_id,bet_cents,mine_count,bombs,created_at) VALUES(?,?,?,?,?)',uid,wager,count,JSON.stringify(bombs),now());event={kind:'mines_start'};
  }else{
   if(!g)err('Start a Mines round first.',409);
   const picks=array(g.picks),bombs=array(g.bombs);
   if(action==='mines_pick'){
    const tile=Number(input.tile);if(!Number.isInteger(tile)||tile<0||tile>24||picks.includes(tile))err('Choose an unopened tile.');
    if(bombs.includes(tile)){run("UPDATE rv_mines SET status='lost' WHERE id=?",g.id);record(uid,'mines',g.bet_cents,0,{picks,tile,result:'Mine'});event={kind:'lose',payout_cents:0,detail:{result:'Mine'}};}
    else{picks.push(tile);run('UPDATE rv_mines SET picks=? WHERE id=?',JSON.stringify(picks),g.id);const m=mineMulti({...g,picks:JSON.stringify(picks)});
     if(picks.length===25-g.mine_count){const payout=paid(g.bet_cents,m);credit(uid,payout);run("UPDATE rv_mines SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'mines',g.bet_cents,payout,{picks,result:'All gems found'});event={kind:'cashout',payout_cents:payout};}
     else event={kind:'safe',multiplier:m};}
   }else if(action==='mines_cashout'){
    if(!picks.length)err('Reveal a gem before cashing out.');const payout=paid(g.bet_cents,mineMulti(g));credit(uid,payout);run("UPDATE rv_mines SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'mines',g.bet_cents,payout,{picks,result:'Cash out'});event={kind:'cashout',payout_cents:payout};
   }
  }
 });return state(uid,event);}
 function dragon(action,input,uid){let event;tx(()=>{
  const g=active('rv_dragon',uid);
  if(action==='dragon_start'){
   if(g)err('Finish your current Dragon Tower first.',409);const wager=bet(input.bet_cents),n=Number(input.traps_per_row);if(n!==1&&n!==2)err('Select tower difficulty.');
   debit(uid,wager);const traps=Array.from({length:8},()=>shuffle([0,1,2]).slice(0,n));run('INSERT INTO rv_dragon(user_id,bet_cents,traps_per_row,traps,created_at) VALUES(?,?,?,?,?)',uid,wager,n,JSON.stringify(traps),now());event={kind:'dragon_start'};
  }else{
   if(!g)err('Start a tower first.');const picks=array(g.picks),traps=array(g.traps);
   if(action==='dragon_pick'){
    const col=Number(input.column);if(!Number.isInteger(col)||col<0||col>2||picks.length>=8)err('Choose a valid door.');const floor=picks.length;
    if(traps[floor].includes(col)){run("UPDATE rv_dragon SET status='lost' WHERE id=?",g.id);record(uid,'dragon-tower',g.bet_cents,0,{floor,col,result:'Dragon trap'});event={kind:'lose',payout_cents:0,detail:{result:'Dragon trap'}};}
    else{picks.push(col);run('UPDATE rv_dragon SET picks=? WHERE id=?',JSON.stringify(picks),g.id);if(picks.length===8){const payout=paid(g.bet_cents,dragonMulti({...g,picks:JSON.stringify(picks)}));credit(uid,payout);run("UPDATE rv_dragon SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'dragon-tower',g.bet_cents,payout,{floors:8,result:'Tower cleared'});event={kind:'cashout',payout_cents:payout};}else event={kind:'safe',floor:picks.length};}
   }else if(action==='dragon_cashout'){
    if(!picks.length)err('Open one safe door first.');const payout=paid(g.bet_cents,dragonMulti(g));credit(uid,payout);run("UPDATE rv_dragon SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'dragon-tower',g.bet_cents,payout,{floors:picks.length,result:'Cash out'});event={kind:'cashout',payout_cents:payout};
   }
  }
 });return state(uid,event);}
 function chicken(action,input,uid){let event;tx(()=>{
  const g=active('rv_chicken',uid);
  if(action==='chicken_start'){
   if(g)err('Finish your crossing first.');const wager=bet(input.bet_cents),difficulty=input.difficulty;
   if(!Object.hasOwn(CHICKEN,difficulty))err('Choose difficulty.');debit(uid,wager);run('INSERT INTO rv_chicken(user_id,bet_cents,difficulty,created_at) VALUES(?,?,?,?)',uid,wager,difficulty,now());event={kind:'chicken_start'};
  }else{
   if(!g)err('Start a Chicken Crossing first.');
   if(action==='chicken_step'){
    if(g.steps>=12)err('Crossing already finished.');const next=g.steps+1,safe=rand(1,10000)<=Math.round(CHICKEN[g.difficulty]*10000);
    if(!safe){run("UPDATE rv_chicken SET status='lost' WHERE id=?",g.id);record(uid,'chicken-road',g.bet_cents,0,{steps:g.steps,result:'Collision'});event={kind:'chicken_lose',steps:g.steps,attempted_step:next};}
    else{run('UPDATE rv_chicken SET steps=? WHERE id=?',next,g.id);if(next===12){const payout=paid(g.bet_cents,chickenMulti({...g,steps:next}));credit(uid,payout);run("UPDATE rv_chicken SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'chicken-road',g.bet_cents,payout,{steps:next,result:'Crossed road'});event={kind:'chicken_cashout',steps:next,payout_cents:payout};}else event={kind:'chicken_safe',steps:next};}
   }else if(action==='chicken_cashout'){
    if(!g.steps)err('Cross one lane first.');const payout=paid(g.bet_cents,chickenMulti(g));credit(uid,payout);run("UPDATE rv_chicken SET status='cashed_out',payout_cents=? WHERE id=?",payout,g.id);record(uid,'chicken-road',g.bet_cents,payout,{steps:g.steps,result:'Cash out'});event={kind:'chicken_cashout',steps:g.steps,payout_cents:payout};
   }
  }
 });return state(uid,event);}
 function blackjack(action,input,uid){let event;tx(()=>{
  const g=active('rv_blackjack',uid);
  if(action==='blackjack_start'){
   if(g)err('Finish your Blackjack hand first.');const wager=bet(input.bet_cents);debit(uid,wager);const deck=makeDeck(),player=[deck.pop(),deck.pop()],dealer=[deck.pop(),deck.pop()];const pv=cardValue(player),dv=cardValue(dealer);
   let status='active',payout=0;if(pv===21||dv===21){status=pv===dv?'push':pv===21?'blackjack':'lost';payout=status==='push'?wager:status==='blackjack'?paid(wager,2.5):0;if(payout)credit(uid,payout);record(uid,'blackjack',wager,payout,{result:status});}
   run('INSERT INTO rv_blackjack(user_id,bet_cents,deck,player,dealer,status,payout_cents,created_at) VALUES(?,?,?,?,?,?,?,?)',uid,wager,JSON.stringify(deck),JSON.stringify(player),JSON.stringify(dealer),status,payout,now());event={kind:status==='active'?'blackjack_start':status==='push'?'push':payout?'win':'lose',player_value:pv,payout_cents:payout};
  }else{
   if(!g)err('Start a Blackjack hand.');const deck=array(g.deck),player=array(g.player),dealer=array(g.dealer);let wager=g.bet_cents,payout=0,status='active';
   if(action==='blackjack_hit'||action==='blackjack_double'){
    if(action==='blackjack_double'){if(player.length!==2)err('Double is only available on your first two cards.');debit(uid,wager);wager*=2;}
    player.push(deck.pop());if(cardValue(player)>21)status='lost';else if(action==='blackjack_double')status='standing';
    event={kind:'blackjack_hit',player_value:cardValue(player)};
   }else if(action==='blackjack_stand')status='standing';
   if(status==='standing'){
    while(cardValue(dealer)<17)dealer.push(deck.pop());
    const p=cardValue(player),d=cardValue(dealer);status=d>21||p>d?'won':p===d?'push':'lost';
   }
   if(status!=='active'){payout=status==='won'?paid(wager,2):status==='push'?wager:0;if(payout)credit(uid,payout);record(uid,'blackjack',wager,payout,{result:status,player, dealer});event={kind:status==='push'?'push':payout?'win':'lose',player_value:cardValue(player),payout_cents:payout,detail:{result:status}};}
   run('UPDATE rv_blackjack SET deck=?,player=?,dealer=?,bet_cents=?,status=?,payout_cents=? WHERE id=?',JSON.stringify(deck),JSON.stringify(player),JSON.stringify(dealer),wager,status,payout,g.id);
  }
 });return state(uid,event);}
 function quick(action,input,uid){let event;tx(()=>{
  const game=action==='plinko_play'?'plinko':action==='keno_play'?'keno':action==='limbo_play'?'limbo':input.game;
  const wager=bet(input.bet_cents);let factor=0,detail={};
  if(game==='coin-flip'){if(!['heads','tails'].includes(input.choice))err('Choose heads or tails.');const result=rand(0,1)?'heads':'tails';factor=result===input.choice?1.94:0;detail={result,choice:input.choice};}
  else if(game==='dice'){if(!['under','over'].includes(input.choice))err('Choose under or over.');const result=rand(1,100);factor=input.choice==='under'?result<50?1.98:0:result>50?1.98:0;detail={result,choice:input.choice};}
  else if(game==='roulette'){
   const n=rand(0,36),c=String(input.choice||'red');let win=false,mult=2;
   if(c==='red'||c==='black'||c==='green'){win=c==='green'?n===0:n!==0&&(RED.has(n)===(c==='red'));mult=c==='green'?36:2;}
   else if(/^number:(?:[0-9]|[12][0-9]|3[0-6])$/.test(c)){win=n===Number(c.slice(7));mult=36;}
   else if(['low','high','even','odd'].includes(c)){win=n>0&&(c==='low'?n<=18:c==='high'?n>=19:c==='even'?n%2===0:n%2===1);}
   else if(/^dozen[123]$/.test(c)){win=n>0&&Math.ceil(n/12)===Number(c.slice(-1));mult=3;}
   else if(/^column[123]$/.test(c)){win=n>0&&n%3===Number(c.slice(-1))%3;mult=3;}
   else err('Select a valid roulette bet.');factor=win?mult:0;detail={number:n,choice:c,result:n===0?'green':RED.has(n)?'red':'black'};
  }else if(game==='slots'){
   const symbols=['🍒','🍋','🔔','⭐','💎','🍀'],reels=Array.from({length:3},()=>symbols[rand(0,5)]);
   factor=reels[0]===reels[1]&&reels[1]===reels[2]?10:new Set(reels).size===2?1.5:0;detail={reels,result:factor?'Matched!':'No matches'};
  }else if(game==='wheel'){
   const sectors=[0,0,0,.3,.5,.5,.8,1,1,1,1.2,1.5,1.5,1.8,2,2,2.2,2.5,3,4],slot=rand(0,19);factor=sectors[slot];detail={slot,result:factor+'×',multiplier:factor};
  }else if(game==='plinko'){
   const directions=Array.from({length:12},()=>rand(0,1)),slot=directions.reduce((s,n)=>s+n,0);factor=PLINKO[slot];detail={path:directions,slot,result:factor+'×'};
  }else if(game==='keno'){
   const picks=input.numbers;if(!Array.isArray(picks)||picks.length!==5||!picks.every(n=>Number.isInteger(n)&&n>=1&&n<=40)||new Set(picks).size!==5)err('Select five distinct numbers 1–40.');
   const draw=shuffle(Array.from({length:40},(_,j)=>j+1)).slice(0,10);const hits=picks.filter(n=>draw.includes(n)).length;factor=({3:4,4:28,5:260})[hits]||0;detail={draw,picks,hits,result:hits+' matches'};
  }else if(game==='limbo'){
   const target=Number(input.target);if(!Number.isFinite(target)||target<1.01||target>1000)err('Target must be 1.01×–1000×.');const roll=crypto.randomInt(1,1000001);const result=Math.min(1000000,Math.floor(.97*1000000/roll*100)/100);factor=result>=target?target:0;detail={result,target};
  }else err('Unknown arcade game.',404);
  const payout=paid(wager,factor);debit(uid,wager);if(payout)credit(uid,payout);record(uid,game,wager,payout,detail);
  event={kind:payout>wager?'win':payout===wager?'push':'lose',game,payout_cents:payout,bet_cents:wager,multiplier:factor,detail};
 });return state(uid,event);}
 function caseOpen(input,uid){let event;tx(()=>{
  if(Number(input.case_id)!==1)err('Invalid case.');debit(uid,caseInfo.price_cents);
  const roll=rand(1,10000);let rarity=roll===1?'jackpot':roll<=9?'mythic':roll<=199?'legendary':roll<=699?'epic':roll<=2099?'rare':roll<=4899?'uncommon':'common';
  let skin;if(rarity==='jackpot')skin=skins.get('cs2_awp_dragon_lore');else{let choices=catalog.filter(s=>s.rarity===rarity&&s.key!=='cs2_awp_dragon_lore');if(!choices.length)choices=catalog.filter(s=>s.rarity==='common');skin=choices[rand(0,choices.length-1)];}
  const resale=rarity==='jackpot'?1000000:Math.max(2000,Math.min(500000,Math.round(Number(skin.reference_price_usd||20)*100)));
  const wear=Number((rand(1,10000)/10000).toFixed(5));const id=Number(run('INSERT INTO rv_skins(user_id,skin_key,wear,sell_value_cents,created_at) VALUES(?,?,?,?,?)',uid,skin.key,wear,resale,now()).lastInsertRowid);
  record(uid,'cases',caseInfo.price_cents,0,{skin:skin.key,rarity});
  event={kind:'case_open',item:itemView(get('SELECT * FROM rv_skins WHERE id=?',id)),jackpot:rarity==='jackpot'};
 });return state(uid,event);}
 function sell(input,uid){let event;tx(()=>{
  const item=get('SELECT * FROM rv_skins WHERE id=? AND user_id=?',Number(input.item_id),uid);if(!item)err('You do not own this skin.',404);
  run('DELETE FROM rv_skins WHERE id=? AND user_id=?',item.id,uid);credit(uid,item.sell_value_cents);
  run("UPDATE rv_trades SET status='cancelled',updated_at=? WHERE status='pending' AND (give_item_id=? OR want_item_id=?)",now(),item.id,item.id);
  event={kind:'skin_sold',name:skins.get(item.skin_key)?.name||'Skin',payout_cents:item.sell_value_cents};
 });return state(uid,event);}
 function trade(action,input,uid){let event;tx(()=>{
  if(action==='trade_offer'){
   const recipient=Number(input.recipient_id),give=Number(input.give_item_id),want=input.want_item_id?Number(input.want_item_id):null;
   if(!Number.isSafeInteger(recipient)||recipient===uid||!get('SELECT id FROM users WHERE id=?',recipient))err('Choose another member.');
   if(!get('SELECT id FROM rv_skins WHERE id=? AND user_id=?',give,uid))err('You do not own that offered skin.');
   if(want&&!get('SELECT id FROM rv_skins WHERE id=? AND user_id=?',want,recipient))err('Recipient does not own the requested skin.');
   run('INSERT INTO rv_trades(sender_id,recipient_id,give_item_id,want_item_id,created_at,updated_at) VALUES(?,?,?,?,?,?)',uid,recipient,give,want,now(),now());event={kind:'trade_offer'};
  }else{
   const id=Number(input.trade_id),t=get('SELECT * FROM rv_trades WHERE id=?',id);if(!t||t.status!=='pending')err('Trade not found or already resolved.',404);
   if(action==='trade_accept'){
    if(t.recipient_id!==uid)err('Only the recipient can accept.',403);
    if(!get('SELECT 1 FROM rv_skins WHERE id=? AND user_id=?',t.give_item_id,t.sender_id))err('Offered skin is no longer available.',409);
    if(t.want_item_id&&!get('SELECT 1 FROM rv_skins WHERE id=? AND user_id=?',t.want_item_id,t.recipient_id))err('Requested skin is no longer available.',409);
    run('UPDATE rv_skins SET user_id=? WHERE id=?',t.recipient_id,t.give_item_id);
    if(t.want_item_id)run('UPDATE rv_skins SET user_id=? WHERE id=?',t.sender_id,t.want_item_id);
    run("UPDATE rv_trades SET status='accepted',updated_at=? WHERE id=?",now(),t.id);
    run("UPDATE rv_trades SET status='cancelled',updated_at=? WHERE status='pending' AND id<>? AND (give_item_id IN (?,?) OR want_item_id IN (?,?))",now(),t.id,t.give_item_id,t.want_item_id||0,t.give_item_id,t.want_item_id||0);
   }else if(action==='trade_decline'){if(t.recipient_id!==uid)err('Only the recipient can decline.',403);run("UPDATE rv_trades SET status='declined',updated_at=? WHERE id=?",now(),t.id);}
   else if(action==='trade_cancel'){if(t.sender_id!==uid)err('Only the sender can cancel.',403);run("UPDATE rv_trades SET status='cancelled',updated_at=? WHERE id=?",now(),t.id);}
   event={kind:action};
  }
 });return state(uid,event);}
 function act(action,input,q,uid){if(action==='arcade_state')return state(uid);
  if(action==='skin_images')return {images:{}}; // browser supplies public reference images through its existing fallback
  if(action==='user_inventory'){const target=Number(q.get('user_id'));if(!get('SELECT id FROM users WHERE id=?',target))err('Member not found.',404);return {inventory:inventory(target)};}
  if(action.startsWith('mines_'))return mines(action,input,uid);
  if(action.startsWith('dragon_'))return dragon(action,input,uid);
  if(action.startsWith('chicken_'))return chicken(action,input,uid);
  if(action.startsWith('blackjack_'))return blackjack(action,input,uid);
  if(['arcade_play','plinko_play','keno_play','limbo_play'].includes(action))return quick(action,input,uid);
  if(action==='case_open')return caseOpen(input,uid);
  if(action==='skin_sell')return sell(input,uid);
  if(action.startsWith('trade_'))return trade(action,input,uid);
  err('Unknown arcade action.',404);
 }
 return {act};
}
module.exports={createCompleteArcade};
