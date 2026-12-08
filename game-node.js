'use strict';
const crypto=require('node:crypto');
const rng=(a,b)=>crypto.randomInt(a,b+1);
const shuffle=a=>{for(let n=a.length-1;n>0;n--){const j=rng(0,n);[a[n],a[j]]=[a[j],a[n]];}return a;};
const valid=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const gameNames={
 'rocket-run':{name:'Rocket Run',odds:'97% / target multiplier',type:'instant'},
 'penalty-pro':{name:'Penalty Shootout',odds:'2 of 3 directions win · 1.455×',type:'instant'},
 'shell-shuffle':{name:'Shell Shuffle',odds:'1 in 3 · 2.91×',type:'instant'},
 'treasure-vault':{name:'Treasure Vault',odds:'Six randomized chests',type:'instant'},
 'neon-derby':{name:'Neon Derby',odds:'1 in 4 horses · 3.88×',type:'instant'},
 'bullseye-darts':{name:'Bullseye Darts',odds:'Target odds up to 9.6×',type:'instant'},
 'deep-sea':{name:'Deep Sea Fishing',odds:'Three fishing areas',type:'instant'},
 'memory-match':{name:'Memory Match',odds:'1 in 11 · 10.67×',type:'instant'},
 'meteor-dodge':{name:'Meteor Dodge',odds:'3 of 5 lanes safe',type:'instant'},
 'gold-rush':{name:'Gold Rush',odds:'2 in 3 doors · up to eight floors',type:'progressive'}
};
function createGames({db,get,all,run,now,balance,debit,credit,err}){
 db.exec(`CREATE TABLE IF NOT EXISTS arcade_rounds(id INTEGER PRIMARY KEY,user_id INTEGER,game TEXT,bet_cents INTEGER,payout_cents INTEGER,detail TEXT,created_at INTEGER);
 CREATE TABLE IF NOT EXISTS gold_games(id INTEGER PRIMARY KEY,user_id INTEGER,bet_cents INTEGER,floor INTEGER NOT NULL DEFAULT 0,traps TEXT,picks TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'active',payout_cents INTEGER NOT NULL DEFAULT 0,created_at INTEGER,updated_at INTEGER);`);
 const record=(uid,game,bet,payout,detail)=>run('INSERT INTO arcade_rounds(user_id,game,bet_cents,payout_cents,detail,created_at) VALUES(?,?,?,?,?,?)',uid,game,bet,payout,JSON.stringify(detail),now());
 const activeGold=uid=>get("SELECT * FROM gold_games WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 1",uid);
 const goldMultiplier=f=>f?0.97*Math.pow(1.5,f):1;
 const goldState=uid=>{const g=get('SELECT * FROM gold_games WHERE user_id=? ORDER BY id DESC LIMIT 1',uid);if(!g)return null;return {id:g.id,bet_cents:g.bet_cents,floor:g.floor,status:g.status,picks:JSON.parse(g.picks),traps:g.status==='active'?[]:JSON.parse(g.traps),multiplier:goldMultiplier(g.floor),potential_cents:g.floor?Math.floor(g.bet_cents*goldMultiplier(g.floor)):0,payout_cents:g.payout_cents,max_floors:8};};
 const state=uid=>({balance_cents:balance(uid),gold:goldState(uid),history:all('SELECT game,bet_cents,payout_cents,detail,created_at FROM arcade_rounds WHERE user_id=? ORDER BY id DESC LIMIT 80',uid).filter(r=>gameNames[r.game]).slice(0,30).map(r=>({...r,detail:JSON.parse(r.detail)})),catalog:gameNames,virtual_only:true});
 function quick(game,input){let factor=0,detail={},win=false;
  const choose=(field,min,max)=>{const n=input[field];if(!valid(n,min,max))err('Choose a valid game option.');return n;};
  if(game==='rocket-run'){const target=Number(input.target);if(!Number.isFinite(target)||target<1.2||target>100)err('Choose a target between 1.2 and 100.');const crash=Math.round(Math.max(1,Math.min(10000,.97*1000000/rng(1,1000000)))*100)/100;win=crash>=target;factor=win?target:0;detail={target,crash,result:win?'Auto cashed out':'Rocket crashed'};}
  else if(game==='penalty-pro'){const choice=choose('choice',0,2),goalie=rng(0,2);win=choice!==goalie;factor=win?1.455:0;detail={choice,goalie,result:win?'GOAL!':'SAVED!'};}
  else if(game==='shell-shuffle'){const choice=choose('choice',0,2),winning=rng(0,2);win=choice===winning;factor=win?2.91:0;detail={choice,winning,result:win?'Found the pearl':'Empty cup'};}
  else if(game==='treasure-vault'){const choice=choose('choice',0,5),prizes=shuffle([0,0,0,1.2,1.68,2.88]);factor=prizes[choice];win=factor>0;detail={choice,prizes,result:win?'Treasure found':'Empty chest'};}
  else if(game==='neon-derby'){const choice=choose('choice',0,3),winning=rng(0,3),finish_order=[winning,...shuffle([0,1,2,3].filter(x=>x!==winning))];win=choice===winning;factor=win?3.88:0;detail={choice,winning,finish_order,result:win?'Your racer won':'Another racer won'};}
  else if(game==='bullseye-darts'){const choice=input.choice,target={safe:[8000,1.2],ring:[4000,2.4],bull:[1000,9.6]}[choice];if(!target)err('Choose a valid dart target.');const roll=rng(1,10000);win=roll<=target[0];factor=win?target[1]:0;detail={choice,roll,chance_percent:target[0]/100,result:win?'Bullseye hit':'Missed the target'};}
  else if(game==='deep-sea'){const choice=input.choice,table={reef:[0,1.4,2.8,9],bay:[0,1.2,3.2,9],abyss:[0,0,4,16]}[choice];if(!table)err('Choose a fishing location.');const roll=rng(1,10000),bucket=roll<=6000?0:roll<=8500?1:roll<=9700?2:3;factor=table[bucket];win=factor>=1;const catchName=['Nothing caught','Silver Minnow','Jade Marlin','Golden Leviathan'][bucket];detail={choice,bucket,catch:catchName,result:catchName};}
  else if(game==='memory-match'){const first=choose('first',0,11),second=choose('second',0,11);if(first===second)err('Choose two different cards.');const cards=shuffle([0,0,1,1,2,2,3,3,4,4,5,5]);win=cards[first]===cards[second];factor=win?10.67:0;detail={first,second,cards,result:win?'Perfect match':'Different cards'};}
  else if(game==='meteor-dodge'){const choice=choose('choice',0,4),danger=shuffle([0,1,2,3,4]).slice(0,2);win=!danger.includes(choice);factor=win?1.616:0;detail={choice,danger,result:win?'Shields held':'Meteor strike'};}
  else err('Game unavailable.',404);
  return {factor,detail,kind:win?'win':'lose'};
 }
 function v13(action,input,uid){if(action==='rv13_state')return state(uid);
  let event={};
  if(action==='rv13_play'){
   const game=input.game;if(!gameNames[game]||game==='gold-rush')err('Choose a valid game.');const bet=Number(input.bet_cents);
   if(!Number.isSafeInteger(bet)||bet<100||bet>1e12)err('Invalid bet.');const outcome=quick(game,input);debit(uid,bet);const pay=Math.floor(bet*outcome.factor);if(pay)credit(uid,pay);record(uid,game,bet,pay,outcome.detail);
   event={game,kind:outcome.kind,bet_cents:bet,payout_cents:pay,multiplier:outcome.factor,detail:outcome.detail};
  }else if(action==='rv13_gold_start'){
   if(activeGold(uid))err('Finish your Gold Rush run first.');const bet=Number(input.bet_cents);debit(uid,bet);const traps=Array.from({length:8},()=>rng(0,2));run('INSERT INTO gold_games(user_id,bet_cents,traps,created_at,updated_at) VALUES(?,?,?,?,?)',uid,bet,JSON.stringify(traps),now(),now());event={game:'gold-rush',kind:'start',floor:0,bet_cents:bet};
  }else{
   const g=activeGold(uid);if(!g)err('Start Gold Rush first.');const traps=JSON.parse(g.traps),picks=JSON.parse(g.picks),floor=g.floor;
   if(action==='rv13_gold_step'){
    const door=Number(input.door);if(!valid(door,0,2))err('Choose one of three doors.');if(floor>=8)err('Maximum floors reached.');const safe=door!==traps[floor];picks.push(door);
    if(!safe){run("UPDATE gold_games SET status='lost',picks=?,updated_at=? WHERE id=?",JSON.stringify(picks),now(),g.id);record(uid,'gold-rush',g.bet_cents,0,{floor,door,result:'Trap'});event={game:'gold-rush',kind:'lose',door,floor,payout_cents:0,detail:{result:'Trap'}};}
    else if(floor+1===8){const pay=Math.floor(g.bet_cents*goldMultiplier(8));credit(uid,pay);run("UPDATE gold_games SET status='cashed_out',floor=8,picks=?,payout_cents=?,updated_at=? WHERE id=?",JSON.stringify(picks),pay,now(),g.id);record(uid,'gold-rush',g.bet_cents,pay,{floor:8,result:'Gold rush complete'});event={game:'gold-rush',kind:'finish',door,floor:8,multiplier:goldMultiplier(8),payout_cents:pay};}
    else{run('UPDATE gold_games SET floor=?,picks=?,updated_at=? WHERE id=?',floor+1,JSON.stringify(picks),now(),g.id);event={game:'gold-rush',kind:'safe',door,floor:floor+1,multiplier:goldMultiplier(floor+1),payout_cents:0};}
   }else if(action==='rv13_gold_cashout'){
    if(floor<1)err('Pass at least one safe floor before cashing out.');const pay=Math.floor(g.bet_cents*goldMultiplier(floor));credit(uid,pay);run("UPDATE gold_games SET status='cashed_out',payout_cents=?,updated_at=? WHERE id=?",pay,now(),g.id);record(uid,'gold-rush',g.bet_cents,pay,{floor,result:'cashed out'});event={game:'gold-rush',kind:'cashout',floor,payout_cents:pay,multiplier:goldMultiplier(floor)};
   }else err('Unknown gold game action.',404);
  }
  return {...state(uid),event};
 }
 function slots(input,uid){const game=input.game,bet=Number(input.bet_cents);if(!['thunder-temple','candy-cascade'].includes(game))err('Unknown slot game.');if(!Number.isSafeInteger(bet)||bet<100)err('Invalid bet.');debit(uid,bet);
  const symbols=game==='thunder-temple'?['bolt','orb','crown','ring','gem','flame']:['berry','star','lemon','heart','candy','gem'];let grid=Array.from({length:30},()=>symbols[rng(0,symbols.length-1)]);const stages=[];let total=0;
  for(let stage=0;stage<4;stage++){
   const bySymbol=new Map();grid.forEach((symbol,index)=>bySymbol.set(symbol,[...(bySymbol.get(symbol)||[]),index]));let won=[],hits=[],awarded=0;
   for(const [symbol,indices] of bySymbol){const count=indices.length;if(count<8)continue;const factor=count===8?.18:count===9?.3:count===10?.5:count===11?.8:count===12?1.3:count===13?2:count===14?3:Math.min(30,4.2*Math.pow(1.4,count-15));const multiplier=factor*(stage+1);awarded+=Math.floor(bet*multiplier);won.push(...indices);hits.push({symbol,count,multiplier:Math.round(multiplier*100)/100});}
   stages.push({grid:[...grid],winning_cells:won,hits,awarded_cents:awarded});total+=awarded;
   if(!won.length)break;for(const index of won)grid[index]=symbols[rng(0,symbols.length-1)];
  }
  if(total)credit(uid,total);record(uid,game,bet,total,{stages:stages.length});return {game,stages,payout_cents:total,bet_cents:bet,multiplier:Math.round(total/bet*100)/100,kind:total>bet?'win':total===bet?'push':'lose',balance_cents:balance(uid)};
 }
 return {v13,slots};
}
module.exports={createGames};
