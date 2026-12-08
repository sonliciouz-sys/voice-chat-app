'use strict';
// Voicey virtual arcade. All purchases, spins, wagers and trades are settled in persistent SQLite on the Voicey Node.js server.
const ARCADE_TITLES={mines:'💣 Mines','dragon-tower':'🐉 Dragon Tower','chicken-road':'🐔 Chicken Crossing',plinko:'🔵 Plinko',blackjack:'♠️ Blackjack',keno:'🔢 Keno',limbo:'🚀 Limbo',dice:'🎲 Dice','coin-flip':'🪙 Coin Flip',roulette:'🎡 Roulette',slots:'🎰 Slots',wheel:'🌀 Prize Wheel',cases:'📦 Case Opener',inventory:'🎒 My Skin Inventory',trades:'🔁 Skin Trades'};
const ARCADE_DESCS={mines:'Reveal safe tiles. Avoid bombs, build a multiplier and cash out.','dragon-tower':'Climb eight floors, pick a safe door on each floor, then cash out your virtual credits.','chicken-road':'Cross 12 traffic lanes, avoid cars, build a multiplier, and cash out virtual credits.',plinko:'Drop a glowing ball through twelve rows of pins and watch it land in a multiplier slot.',blackjack:'Play a real server-side blackjack hand: hit, stand, double, and dealer draws to 17.',keno:'Pick five numbers from forty and watch ten lucky balls draw one by one.',limbo:'Set a target multiplier and watch the rocket climb. Winning rolls are settled on the server.',dice:'Pick under or over 50 and roll the dice.','coin-flip':'Heads or tails? A fast 50/50 virtual coin flip.',roulette:'European single-zero roulette: 37 numbered pockets, a real betting layout and a spinning ball.',slots:'Line up matching symbols for virtual payouts.',wheel:'Spin for a randomized prize multiplier.',cases:'Open the one $100 virtual-credit case. All drops sell for at least $20; AWP Dragon Lore is a 1-in-10,000 jackpot worth $10,000 virtual credits.',inventory:'Your own collectible CS2-themed virtual inventory, saved to your account; not Steam items.',trades:'Trade virtual skins with other Voicey members. No Steam trades or cash value.'};
let arcadeKenoPicks=new Set(),arcadeKenoDrawn=new Set(),arcadeLimboTarget='2.00',arcadePlinkoState=null;
// Fast multi-ball Plinko: requests settle serially on the server but visual balls overlap.
// This prevents duplicate charges and lets the button be clicked repeatedly during animations.
let rvPlinkoQueue=[],rvPlinkoWorking=false,rvPlinkoBalls=[],rvPlinkoFrame=0,rvPlinkoLastSlot=null,rvPlinkoTotalDrops=0,rvPlinkoTotalPayout=0,rvPlinkoFast=false,rvPlinkoLastError='';

let arcadeSnapshot=null,arcadeView='mines',arcadeBusy=false,arcadeWager='10.00',arcadeMinesCount=3,arcadeDragonTraps=1,arcadeChickenDifficulty='normal',arcadeChoice={},arcadeOutcome=null,arcadeActionSequence=0,arcadeRecipientCache=[],arcadeCatalogQuery='',rvSkinImages=new Map(),rvImagesLoading=false;
const arcadeMoney=v=>hiloMoney(Number(v)||0);
function aBtn(txt,cls,action,disabled=false){const b=el('button',cls,txt);b.type='button';b.disabled=disabled;b.onclick=action;return b;}
function aPara(text,cls='arcade-help'){return el('p',cls,text);}
function aField(label){const wrap=el('label','arcade-field');wrap.append(el('span','',label));return wrap;}
function arcadeBetInput(){
 const row=el('div','arcade-bet-row'),box=aField('Bet Amount · Virtual $'),input=el('input','arcade-wager');input.type='number';input.min='1';input.step='.01';input.value=arcadeWager;input.setAttribute('inputmode','decimal');input.oninput=()=>arcadeWager=input.value;
 row.append(input,aBtn('½','arcade-minor',()=>{arcadeWager=(Math.max(1,Number(arcadeWager||1)/2)).toFixed(2);input.value=arcadeWager;}),aBtn('2×','arcade-minor',()=>{arcadeWager=(Math.min((arcadeSnapshot?.balance_cents||0)/100,Number(arcadeWager||1)*2)).toFixed(2);input.value=arcadeWager;}),aBtn('Max','arcade-minor',()=>{arcadeWager=((arcadeSnapshot?.balance_cents||0)/100).toFixed(2);input.value=arcadeWager;}));box.append(row);return box;
}
function arcadeGetBet(){const amount=Number(arcadeWager),cents=Math.round(amount*100);if(!Number.isFinite(amount)||!Number.isSafeInteger(cents)||cents<100||Math.abs(amount*100-cents)>.001)throw Error('Enter a valid bet of at least $1.00, up to your available virtual credits.');return cents;}
function arcadeChoiceRow(kind,choices){const row=el('div','arcade-choice-row');const current=arcadeChoice[kind]||choices[0][0];arcadeChoice[kind]=current;for(const [value,title] of choices){row.append(aBtn(title,'arcade-choice'+(current===value?' selected':''),()=>{arcadeChoice[kind]=value;renderArcade();}));}return row;}
function arcadeBox(title){const b=el('section','arcade-card');b.append(el('h2','',title));return b;}
function arcadePrintOutcome(parent){if(!arcadeOutcome||arcadeOutcome.view!==arcadeView)return;const e=arcadeOutcome.event;if(!e)return;
 let message='';if(e.kind==='case_open')message=(e.jackpot?'🌟 SUPER RARE JACKPOT! ':'YOU UNBOXED ')+e.item.skin.name+' · '+e.item.skin.rarity.toUpperCase()+' · Sells for '+arcadeMoney(e.item.sell_value_cents)+' · Wear '+e.item.wear.toFixed(5);
 else if(e.kind==='trade_offer')message='Trade offer sent! The recipient can accept or decline.';
 else if(e.kind.startsWith('trade_'))message='Trade '+e.kind.slice(6)+'.';
 else if(e.kind==='safe')message='💎 Safe tile! Keep revealing or cash out.';
 else if(e.kind==='cashout')message='🎉 Cashed out '+arcadeMoney(e.payout_cents)+'!';
 else if(e.kind==='mines_start')message='Mines are hidden. Choose your first tile.';
 else if(e.kind==='dragon_start')message='The Dragon Tower is ready. Choose a door on floor one.';
 else if(e.kind==='chicken_start')message='🐔 Chicken is ready. Cross the first traffic lane!';
 else if(e.kind==='chicken_safe')message='🐔 Lane '+e.steps+' crossed! Cash out or try the next lane.';
 else if(e.kind==='chicken_lose')message='🚗 A car hit the chicken at lane '+e.attempted_step+'. Place a new bet to try again.';
 else if(e.kind==='chicken_cashout')message='🏆 Chicken crossed safely! Collected '+arcadeMoney(e.payout_cents)+' virtual credits.';
 else if(e.kind==='blackjack_start')message='Cards dealt. Hit, stand, or double down.';
 else if(e.kind==='blackjack_hit')message='Card dealt! Your hand totals '+e.player_value+'.';
 else if(e.kind==='push')message='🤝 PUSH · Your '+arcadeMoney(e.payout_cents)+' stake was returned.';
 else if(e.kind==='skin_sold')message='Sold '+e.name+' for '+arcadeMoney(e.payout_cents)+' virtual dollars.';
 else if(e.kind==='win'||e.kind==='lose'){
  let detail='';if(e.detail?.reels)detail=e.detail.reels.join('  ');else if(e.detail?.result!==undefined)detail='Result: '+e.detail.result;
  message=(e.kind==='win'?'🎉 WIN! ':'💥 LOSS · ')+detail+' · Payout '+arcadeMoney(e.payout_cents||0)+(e.multiplier?' ('+Number(e.multiplier).toFixed(2)+'×)':'');
 }else message='Action completed.';
 parent.append(aPara(message,'arcade-result '+((e.kind==='win'||e.kind==='cashout'||e.kind==='safe'||e.kind==='case_open')?'is-win':'is-neutral')));
}
function arcadeHistory(box,game){const entries=(arcadeSnapshot?.history||[]).filter(r=>r.game===game).slice(0,7);if(!entries.length)return;const holder=el('div','arcade-history');holder.append(el('h3','','Recent rounds'));
 for(const r of entries){const row=el('div','arcade-history-row');row.append(el('span','',arcadeMoney(r.bet_cents)),el('span',Number(r.payout_cents)>0?'+'+arcadeMoney(r.payout_cents):'No payout'));holder.append(row);}box.append(holder);}
function renderMines(body){const data=arcadeSnapshot?.mines,active=data?.status==='active',panel=arcadeBox('Find the Gems');
 const layout=el('div','arcade-mines-layout'),left=el('div','arcade-mines-control');
 left.append(arcadeBetInput());const mineField=aField('Hidden Mines');const choose=el('select','arcade-select');for(let n=1;n<=24;n++){const o=el('option','',n+' '+(n===1?'mine':'mines'));o.value=String(n);if(n===arcadeMinesCount)o.selected=true;choose.append(o);}choose.disabled=active||arcadeBusy;choose.onchange=()=>arcadeMinesCount=Number(choose.value);mineField.append(choose);left.append(mineField);
 if(active){left.append(aPara('Multiplier: '+Number(data.multiplier).toFixed(2)+'×\nPotential cash-out: '+arcadeMoney(data.potential_cents),'arcade-multiplier'));left.append(aBtn('💵 Cash Out '+arcadeMoney(data.potential_cents),'arcade-primary',()=>arcadeDo('mines_cashout',{}),!data.picks?.length||arcadeBusy));}
 else left.append(aBtn(data?'New Mines Round':'Place Bet · Start Mines','arcade-primary',()=>arcadeDo('mines_start',{bet_cents:arcadeGetBet(),mine_count:arcadeMinesCount}),arcadeBusy));
 left.append(aPara('Tap safe tiles to increase your payout. One bomb loses the wager. Cash out after any safe tile.'));const grid=el('div','arcade-mines-grid');const picked=new Set(data?.picks||[]),bombs=new Set(data?.mines||[]);
 for(let i=0;i<25;i++){
  const revealed=picked.has(i),bomb=bombs.has(i),settled=data&&!active;
  const tile=aBtn(revealed?'💎':settled&&bomb?'💣':'?','arcade-tile'+(revealed?' revealed':'')+(settled&&bomb?' is-bomb':''),()=>arcadeDo('mines_pick',{tile:i}),!active||revealed||arcadeBusy);tile.title=revealed?'Safe':settled&&bomb?'Mine':'Reveal tile';grid.append(tile);
 }layout.append(left,grid);panel.append(layout);arcadePrintOutcome(panel);arcadeHistory(panel,'mines');body.append(panel);
}
function renderChickenRoad(body){
 const data=arcadeSnapshot?.chicken,active=data?.status==='active',steps=Number(data?.steps||0);
 const panel=arcadeBox('🐔 Chicken Crossing · Dodge the Traffic');
 panel.classList.add('rv-chicken-card');
 const layout=el('div','rv-chicken-layout'),controls=el('div','rv-chicken-controls');
 const road=el('div','rv-chicken-road');road.id='rvChickenRoad';
 controls.append(el('div','rv-chicken-brand','CHICKEN CROSSING  /  TRAFFIC RUN'),arcadeBetInput());
 const field=aField('Difficulty · Odds per lane');const choose=el('select','arcade-select');
 for(const [key,title] of [['easy','Easy · 90% safe per step'],['normal','Normal · 78% safe per step'],['hard','Hard · 66% safe per step']]){
  const o=el('option','',title);o.value=key;o.selected=(data?.difficulty||arcadeChickenDifficulty)===key;choose.append(o);
 }
 choose.disabled=active||arcadeBusy;choose.onchange=()=>arcadeChickenDifficulty=choose.value;field.append(choose);controls.append(field);
 if(active){
  controls.append(el('div','rv-chicken-stats',`${steps} / 12 lanes cleared · ${Number(data.multiplier).toFixed(2)}×`));
  controls.append(el('div','rv-chicken-cash-preview','Current cash-out: '+arcadeMoney(data.potential_cents)));
  controls.append(aBtn('🐔 CROSS NEXT LANE','arcade-primary rv-chicken-next',()=>arcadeDo('chicken_step',{}),arcadeBusy));
  controls.append(aBtn('💵 Cash Out '+arcadeMoney(data.potential_cents),'arcade-mini-button rv-chicken-cash',()=>arcadeDo('chicken_cashout',{}),arcadeBusy||steps===0));
 }else{
  controls.append(aBtn(data?'🐔 PLAY AGAIN':'🐔 PLACE BET & START','arcade-primary rv-chicken-next',()=>arcadeDo('chicken_start',{bet_cents:arcadeGetBet(),difficulty:arcadeChickenDifficulty}),arcadeBusy));
  if(data)controls.append(aPara(data.status==='lost'?'Traffic got you! Your next round is ready.':`Previous round: ${data.status==='cashed_out'?'Cashed out':'Finished'} · ${steps} lanes`));
 }
 const selected=data?.difficulty||arcadeChickenDifficulty;const odds={easy:'90%',normal:'78%',hard:'66%'};
 controls.append(aPara(`Each step has a ${odds[selected]} independent chance of success. You can cash out after one safe step. One collision loses the bet. Server-selected outcomes, illustrated by original moving traffic.`, 'arcade-help'));
 // Top of road = lane 12, bottom = lane 1. CSS cars move continuously,
 // independent of the cryptographic result returned by Node.js.
 road.append(el('div','rv-road-sign','FINISH  🏁'));
 for(let n=12;n>=1;n--){
  const lane=el('div','rv-road-lane'+(n<=steps?' is-cleared':'')+(n===steps+1&&active?' is-next':''));lane.dataset.lane=String(n);
  const car=el('span','rv-road-car'),carImg=document.createElement('img');carImg.alt='';carImg.draggable=false;carImg.src='media/game-assets/car-'+(['cobalt','amber','coral','mint'][n%4])+'.svg';car.append(carImg);
  car.style.animationDelay='-'+((n*0.43)%2.1)+'s';car.style.animationDuration=(2.1+(n%4)*0.48)+'s';
  const car2=el('span','rv-road-car rv-road-car-second'),car2Img=document.createElement('img');car2Img.alt='';car2Img.draggable=false;car2Img.src='media/game-assets/car-'+(['mint','cobalt','amber','coral'][n%4])+'.svg';car2.append(car2Img);
  car2.style.animationDelay='-'+((n*0.73)%3.2)+'s';car2.style.animationDuration=(2.9+(n%3)*.52)+'s';
  const mult=(.97*Math.pow(100/Number(odds[selected].replace('%','')),n)).toFixed(2);
  lane.append(el('small','rv-road-lane-label',`LANE ${n}`),car,car2,el('b','rv-road-lane-mult',mult+'×'));road.append(lane);
 }
 const base=el('div','rv-road-sidewalk','START  ·  Good luck!');road.append(base);
 const chicken=el('div','rv-road-chicken');chicken.id='rvChickenAvatar';if(data?.status==='lost')chicken.textContent='💥';else{const mascot=document.createElement('img');mascot.src='media/game-assets/chicken.svg';mascot.alt='Chicken';mascot.draggable=false;chicken.append(mascot);}
 chicken.style.setProperty('--rv-chicken-steps',String(steps));road.append(chicken);
 if(arcadeBusy)road.classList.add('rv-road-busy');
 layout.append(controls,road);panel.append(layout);arcadePrintOutcome(panel);arcadeHistory(panel,'chicken-road');body.append(panel);
}
async function rvAnimateChicken(event){
 if(state.view!=='arcade'||arcadeView!=='chicken-road'||rvReducedMotion())return;
 const chicken=document.getElementById('rvChickenAvatar'),road=document.getElementById('rvChickenRoad');if(!chicken||!road)return;
 if(event.kind==='chicken_safe'||event.kind==='chicken_cashout'){
  chicken.style.setProperty('--rv-chicken-steps',String(event.steps));chicken.classList.add('rv-chicken-hop');
  await rvDelay(760);
 }else if(event.kind==='chicken_lose'){
  chicken.style.setProperty('--rv-chicken-steps',String(event.attempted_step));chicken.classList.add('rv-chicken-hop');
  await rvDelay(650);road.classList.add('rv-road-collision');chicken.textContent='💥';
  await rvDelay(620);
 }
}
function renderDragonTower(body){
 const data=arcadeSnapshot?.dragon,active=data?.status==='active',floors=data?.picks?.length||0,panel=arcadeBox('🐉 Dragon Tower · Eight Floors');
 const layout=el('div','rv-dragon-layout'),controls=el('div','rv-dragon-controls'),tower=el('div','rv-dragon-tower');
 controls.append(el('div','rv-dragon-flair','🐉'),arcadeBetInput());
 const field=aField('Tower difficulty'),difficulty=el('select','arcade-select');
 for(const [n,title] of [[1,'Normal · 1 trap per floor'],[2,'Hard · 2 traps per floor']]){const option=el('option','',title);option.value=String(n);option.selected=Number(arcadeDragonTraps)===n;difficulty.append(option);}
 difficulty.disabled=active||arcadeBusy;difficulty.onchange=()=>arcadeDragonTraps=Number(difficulty.value);field.append(difficulty);controls.append(field);
 if(active){controls.append(aPara(`Floor ${floors+1} / 8 · ${Number(data.multiplier).toFixed(2)}× multiplier`,'arcade-multiplier'));
  controls.append(aPara('Potential payout: '+arcadeMoney(data.potential_cents),'arcade-multiplier'));
  controls.append(aBtn('Cash Out '+arcadeMoney(data.potential_cents),'arcade-primary',()=>arcadeDo('dragon_cashout',{}),!floors||arcadeBusy));
 }else{controls.append(aBtn('🐲 '+(data?'Play Again':'Start Climbing'),'arcade-primary',()=>arcadeDo('dragon_start',{bet_cents:arcadeGetBet(),traps_per_row:arcadeDragonTraps}),arcadeBusy));
   if(data)controls.append(aPara(data.status==='lost'?'The dragon found you. Start a new climb.':'Round complete. Ready for another climb.'));}
 controls.append(aPara('Climb from floor 1 upward. Each floor has three doors and '+(data?.traps_per_row||arcadeDragonTraps)+' trap(s). Safe picks multiply your bet; one trap loses it. Outcomes are determined on the server.'));
 for(let row=7;row>=0;row--){const floor=el('div','rv-dragon-floor'),label=el('span','rv-dragon-floor-num',String(row+1).padStart(2,'0'));floor.append(label);
  const doors=el('div','rv-dragon-doors');for(let col=0;col<3;col++){
   const opened=Number(data?.picks?.[row])===col,failed=!active&&data?.traps?.[row]?.includes(col),canPick=active&&row===floors;
   const b=aBtn(opened?'💎':(!active&&data&&failed?'🐲':'◆'),'rv-dragon-door'+(opened?' picked':'')+(failed?' trapped':'')+(canPick?' selectable':'')+(row===floors&&active?' active-floor':''),()=>arcadeDo('dragon_pick',{column:col}),!canPick||arcadeBusy);
   b.title=canPick?'Open this door on floor '+(row+1):opened?'Safe door':failed?'Trap':'Locked floor';doors.append(b);
  }floor.append(doors);tower.append(floor);}
 layout.append(controls,tower);panel.append(layout);arcadePrintOutcome(panel);arcadeHistory(panel,'dragon-tower');body.append(panel);
}
const ARCADE_CHOICES={'coin-flip':[['heads','🪙 Heads'],['tails','🪙 Tails']],dice:[['under','Under 50'],['over','Over 50']],roulette:[['red','🔴 Red'],['black','⚫ Black'],['green','🟢 Zero']]};
const RV_WHEEL_NUMBERS=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
const RV_RED_NUMBERS=new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const rvColorOf=n=>n===0?'green':(RV_RED_NUMBERS.has(n)?'red':'black');
const rvDelay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const rvReducedMotion=()=>window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function rvChooseRoulette(choice){if(arcadeBusy)return;arcadeChoice.roulette=choice;document.querySelectorAll('.rv-roulette-table [data-choice]').forEach(b=>b.classList.toggle('selected',b.dataset.choice===choice));const label=document.getElementById('rvRouletteBet');if(label)label.textContent='Selected bet: '+rvChoiceLabel(choice);}
function rvChoiceLabel(choice){if(!choice)return 'Red';if(choice.startsWith('number:'))return 'Straight '+choice.slice(7);return ({low:'1–18',high:'19–36',dozen1:'1st dozen',dozen2:'2nd dozen',dozen3:'3rd dozen',column1:'Column 1',column2:'Column 2',column3:'Column 3',green:'0 (green)'})[choice]||choice.toUpperCase();}
function rvRouletteButton(val,label,extra=''){const b=aBtn(label,'rv-table-chip '+extra,()=>rvChooseRoulette(val),arcadeBusy);b.dataset.choice=val;if((arcadeChoice.roulette||'red')===val)b.classList.add('selected');return b;}
function rvRouletteTable(){const out=el('div','rv-roulette-table');out.setAttribute('aria-label','European single-zero roulette betting table');const grid=el('div','rv-table-main');grid.append(rvRouletteButton('number:0','0','rv-zero'));
 const nums=el('div','rv-roulette-numbers');for(const row of [3,2,1])for(let i=row;i<=36;i+=3)nums.append(rvRouletteButton('number:'+i,String(i),'rv-number-'+rvColorOf(i)));grid.append(nums);out.append(grid);
 const dozens=el('div','rv-roulette-dozens');for(const [v,title] of [['dozen1','1st 12'],['dozen2','2nd 12'],['dozen3','3rd 12']])dozens.append(rvRouletteButton(v,title));out.append(dozens);
 const outside=el('div','rv-roulette-outside');for(const [v,title] of [['low','1–18'],['even','EVEN'],['red','RED'],['black','BLACK'],['odd','ODD'],['high','19–36']])outside.append(rvRouletteButton(v,title,v==='red'?'rv-number-red':v==='black'?'rv-number-black':''));out.append(outside);
 const cols=el('div','rv-roulette-cols');for(const [v,title] of [['column1','Column 1'],['column2','Column 2'],['column3','Column 3'],['green','Zero / 0']])cols.append(rvRouletteButton(v,title));out.append(cols);
 return out;
}
function rvRouletteDraw(canvas,rot=0,ball=-Math.PI/2){if(!canvas)return;const ctx=canvas.getContext('2d');if(!ctx)return;const w=360,h=360,sec=Math.PI*2/37;ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w/2,h/2);
 ctx.beginPath();ctx.arc(0,0,177,0,Math.PI*2);ctx.fillStyle='#130f0d';ctx.fill();ctx.lineWidth=8;ctx.strokeStyle='#d0a35b';ctx.stroke();ctx.beginPath();ctx.arc(0,0,163,0,Math.PI*2);ctx.strokeStyle='#6b491c';ctx.lineWidth=9;ctx.stroke();
 RV_WHEEL_NUMBERS.forEach((n,i)=>{const a=rot-Math.PI/2+i*sec,b=a+sec;ctx.beginPath();ctx.arc(0,0,146,a,b);ctx.arc(0,0,96,b,a,true);ctx.closePath();ctx.fillStyle=n===0?'#15946b':(RV_RED_NUMBERS.has(n)?'#c5444b':'#191f28');ctx.fill();ctx.strokeStyle='#d0a35b';ctx.lineWidth=1;ctx.stroke();ctx.save();ctx.rotate((a+b)/2+Math.PI/2);ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='bold 10px system-ui';ctx.fillText(String(n),0,-111);ctx.restore();});
 ctx.beginPath();ctx.arc(0,0,93,0,Math.PI*2);ctx.fillStyle='#17212b';ctx.fill();ctx.lineWidth=5;ctx.strokeStyle='#8a7139';ctx.stroke();for(let i=0;i<8;i++){ctx.save();ctx.rotate(rot+i*Math.PI/4);ctx.fillStyle='#b38c4d';ctx.fillRect(-4,-80,8,77);ctx.restore();}
 ctx.beginPath();ctx.arc(0,0,29,0,Math.PI*2);const g=ctx.createRadialGradient(-8,-9,1,0,0,31);g.addColorStop(0,'#ebc986');g.addColorStop(1,'#6f4a1d');ctx.fillStyle=g;ctx.fill();
 const ballAngle=typeof ball==='object'?ball.angle:ball,ballRadius=typeof ball==='object'?ball.radius:157;const bx=Math.cos(ballAngle)*ballRadius,by=Math.sin(ballAngle)*ballRadius;ctx.beginPath();ctx.ellipse(bx+2,by+3,9,8,0,0,Math.PI*2);ctx.fillStyle='#0008';ctx.fill();ctx.beginPath();ctx.arc(bx,by,7,0,Math.PI*2);const shine=ctx.createRadialGradient(bx-3,by-3,0,bx,by,7);shine.addColorStop(0,'white');shine.addColorStop(1,'#a9bac6');ctx.fillStyle=shine;ctx.fill();ctx.restore();}
function rvRouletteCanvas(){const c=el('canvas','rv-roulette-wheel');c.id='rvRouletteCanvas';c.width=360;c.height=360;c.setAttribute('aria-label','European roulette wheel with 37 pockets');requestAnimationFrame(()=>{if(c.isConnected)rvRouletteDraw(c);});return c;}
function rvRollRoulette(number){const canvas=document.getElementById('rvRouletteCanvas');if(!canvas||rvReducedMotion())return Promise.resolve();
 const i=RV_WHEEL_NUMBERS.indexOf(number),step=2*Math.PI/37,duration=5100;
 // Deterministic landing animation: server settles the result first. The ball
 // runs independently of the wheel, ricochets inward and drops into that pocket.
 const finalRot=10*Math.PI-step*(i+.5),outerStart=-Math.PI/2,finalAngle=-Math.PI/2-16*Math.PI;
 return new Promise(resolve=>{const start=performance.now();function tick(now){
  const t=Math.min(1,(now-start)/duration),spin=1-Math.pow(1-t,3.25),rot=finalRot*spin;
  // Initially the marble races around the stationary bowl rim against the
  // wheel; later it skips the diamonds, settles at the target pocket radius.
  const angle=outerStart-16*Math.PI*(1-Math.pow(1-t,2.0));
  const settle=Math.max(0,Math.min(1,(t-.51)/.49));
  const glide=settle*settle*(3-2*settle),bounce=(Math.sin(settle*47)*Math.pow(1-settle,1.65)*13);
  const radius=159-38*glide+bounce;
  rvRouletteDraw(canvas,rot,{angle,radius});
  if(t<1&&canvas.isConnected)requestAnimationFrame(tick);else{rvRouletteDraw(canvas,finalRot,{angle:finalAngle,radius:121});resolve();}
 }requestAnimationFrame(tick);});}
function rvQuickDisplay(game,right){if(game==='roulette'){
  const visual=el('div','rv-roulette-visual');visual.append(rvRouletteCanvas());const result=el('div','rv-roulette-status',arcadeOutcome?.view===game&&arcadeOutcome.event?.detail?.number!==undefined?`WINNING NUMBER: ${arcadeOutcome.event.detail.number} · ${arcadeOutcome.event.detail.result.toUpperCase()}`:'Place your chip, then spin the wheel');result.id='rvRouletteResult';visual.append(result);right.append(visual,rvRouletteTable());return;}
 if(game==='dice'){
  const stage=el('div','rv-dice-stage');stage.id='rvDiceStage';stage.append(el('div','rv-dice-orbit','✦'),el('div','rv-dice-digit',arcadeOutcome?.view===game?String(arcadeOutcome.event?.detail?.result??'--'):'--'),el('div','rv-dice-track','0 ━━━━━━━ 49 ━ 50 ━ 51 ━━━━━━━ 100'));right.append(stage);return;}
 if(game==='coin-flip'){const coin=el('div','rv-coin-3d',arcadeOutcome?.view===game?String(arcadeOutcome.event?.detail?.result??'').toUpperCase():'?');coin.id='rvCoin';right.append(coin,el('div','arcade-game-name','FLIP A COIN'));return;}
 if(game==='slots'){const reels=el('div','rv-slots-reels');for(let i=0;i<3;i++){const r=el('div','rv-slot',arcadeOutcome?.view===game?(arcadeOutcome.event?.detail?.reels?.[i]||'🎰'):'🎰');reels.append(r);}right.append(reels,el('div','arcade-game-name','TRIPLE REELS'));return;}
 if(game==='wheel'){const face=el('div','rv-prize-wheel');face.id='rvPrizeWheel';face.append(el('div','rv-wheel-center','RZ'));right.append(face,el('div','arcade-game-name','PRIZE WHEEL'));return;}
}
function renderQuickGame(body){const game=arcadeView,panel=arcadeBox(ARCADE_TITLES[game]),layout=el('div','arcade-quick-layout '+(game==='roulette'?'rv-roulette-layout':'')),left=el('div','arcade-quick-controls'),right=el('div','arcade-quick-art '+(game==='roulette'?'rv-roulette-area':''));left.append(arcadeBetInput());
 if(game!=='roulette'&&ARCADE_CHOICES[game]){left.append(aPara('Choose an outcome:'));left.append(arcadeChoiceRow(game,ARCADE_CHOICES[game]));}
 if(game==='roulette'){left.append(el('div','rv-current-chip','Place a chip on the table below.'),el('strong','rv-current-bet','Selected bet: '+rvChoiceLabel(arcadeChoice.roulette||'red')));left.querySelector('.rv-current-bet').id='rvRouletteBet';}
 const odds={'coin-flip':'Correct side: 1.94× · 50% probability',dice:'Under / Over 50: 1.98× · 49% win chance',roulette:'European 0–36 · Red/Black: 2× · Dozens: 3× · Straight: 36×',slots:'Two matches: 1.5× · Three matches: 10×',wheel:'20 possible sectors · 0× to 4×'};
 left.append(aPara(odds[game]));left.append(aBtn('▶ '+(game==='slots'?'Spin Reels':game==='wheel'?'Spin Wheel':game==='dice'?'Roll Dice':game==='coin-flip'?'Flip Coin':'Spin Roulette'),'arcade-primary rv-spin-button',()=>arcadeDo('arcade_play',{game,choice:arcadeChoice[game]||ARCADE_CHOICES[game]?.[0]?.[0]||null,bet_cents:arcadeGetBet()}),arcadeBusy));
 if(arcadeBusy)left.append(aPara('The result is being revealed…','rv-spinning-label'));
 rvQuickDisplay(game,right);layout.append(left,right);panel.append(layout);arcadePrintOutcome(panel);arcadeHistory(panel,game);body.append(panel);
}
async function rvAnimateGame(game,event){if(state.view!=='arcade'||arcadeView!==game||rvReducedMotion())return;
 if(game==='roulette')return rvRollRoulette(Number(event.detail.number));
 if(game==='dice'){const stage=document.getElementById('rvDiceStage'),digit=stage?.querySelector('.rv-dice-digit');if(!stage||!digit)return;stage.classList.add('is-rolling');let interval=setInterval(()=>{digit.textContent=String(1+Math.floor(Math.random()*100)).padStart(2,'0');},55);await rvDelay(2750);clearInterval(interval);digit.textContent=String(event.detail.result).padStart(2,'0');stage.classList.remove('is-rolling');return;}
 if(game==='coin-flip'){const coin=document.getElementById('rvCoin');if(!coin)return;coin.classList.add('is-flipping');await rvDelay(2400);coin.classList.remove('is-flipping');coin.textContent=String(event.detail.result).toUpperCase();return;}
 if(game==='slots'){const reels=[...document.querySelectorAll('.rv-slot')];if(!reels.length)return;const sym=['🍒','🍋','🔔','⭐','💎','🍀'];reels.forEach(r=>r.classList.add('is-spinning'));const inter=setInterval(()=>reels.forEach(r=>r.textContent=sym[Math.floor(Math.random()*sym.length)]),70);await rvDelay(2600);clearInterval(inter);reels.forEach((r,i)=>{r.classList.remove('is-spinning');r.textContent=event.detail.reels?.[i]||'⭐';});return;}
 if(game==='wheel'){const face=document.getElementById('rvPrizeWheel');if(!face)return;face.classList.add('is-spinning');await rvDelay(3100);face.classList.remove('is-spinning');face.style.transform=`rotate(${1800+Number(event.detail.slot)*18}deg)`;return;}
}
function rvSkinPrice(skin){if(!skin?.is_cs2||!Number.isFinite(Number(skin.reference_price_usd)))return '';return 'Est. reference ~$'+Number(skin.reference_price_usd).toLocaleString('en-US',{maximumFractionDigits:0});}
function rvSkinKey(name){return String(name||'').toLocaleLowerCase().replace(/★/g,'').replace(/\s+/g,' ').trim();}
function rvPaintSkinImages(){document.querySelectorAll('img[data-cs2-name]').forEach(img=>{
 const url=rvSkinImages.get(rvSkinKey(img.dataset.cs2Name));if(url&&img.src!==url){img.classList.remove('missing');img.src=url;}
});}
let rvSkinImagesAttempted=false;
async function rvLoadSkinImages(){rvPaintSkinImages();if(rvImagesLoading||rvSkinImagesAttempted)return;rvImagesLoading=true;rvSkinImagesAttempted=true;
 try{
  const cached=localStorage.getItem('rv_cs2_images_v1');
  if(cached){const parsed=JSON.parse(cached);if(parsed&&parsed.timestamp>Date.now()-7*864e5){for(const [k,v] of Object.entries(parsed.images||{}))if(typeof v==='string'&&v.startsWith('https://'))rvSkinImages.set(k,v);rvPaintSkinImages();if(rvSkinImages.size)return;}}
 }catch{}
 // Node.js makes the same public catalog available when browser-side CORS is blocked.
 try{const payload=await api('skin_images');for(const [name,url] of Object.entries(payload.images||{}))if(url.startsWith('https://'))rvSkinImages.set(name,url);
  if(rvSkinImages.size){rvPaintSkinImages();try{localStorage.setItem('rv_cs2_images_v1',JSON.stringify({timestamp:Date.now(),images:Object.fromEntries(rvSkinImages)}));}catch{}rvImagesLoading=false;return;}
 }catch(err){console.info('Server-side image catalog unavailable:',err.message);}
 const sources=['https://bymykel.github.io/CSGO-API/api/en/skins.json','https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json'];
 try{for(const source of sources){try{
   const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),9000);let res;try{res=await fetch(source,{signal:ctl.signal,mode:'cors'});}finally{clearTimeout(timer);}
   if(!res.ok)continue;const arr=await res.json();if(!Array.isArray(arr))continue;
   for(const skin of arr){if(typeof skin?.name==='string'&&typeof skin?.image==='string'&&/^https:\/\//.test(skin.image))rvSkinImages.set(rvSkinKey(skin.name),skin.image);}
   if(rvSkinImages.size){try{localStorage.setItem('rv_cs2_images_v1',JSON.stringify({timestamp:Date.now(),images:Object.fromEntries(rvSkinImages)}));}catch{}break;}
  }catch(err){console.warn('Skin image source unavailable:',err.message);}}
  rvPaintSkinImages();
 }finally{rvImagesLoading=false;}
}
function skinTile(item){const skin=item.skin||item,div=el('div','rv-skin rarity-'+skin.rarity+(skin.case_super_rare?' rv-superrare':''));
 if(skin.is_cs2){const art=el('div','rv-skin-picture');const img=el('img','rv-skin-img');img.alt=skin.name;img.loading='lazy';img.dataset.cs2Name=skin.name;const source=rvSkinImages.get(rvSkinKey(skin.name));if(source)img.src=source;img.referrerPolicy='no-referrer';img.onerror=()=>img.classList.add('missing');art.append(img,el('span','rv-skin-fallback',skin.icon||'🔫'));div.append(art);}else div.append(el('span','rv-skin-icon',skin.icon||'🎨'));
 div.append(el('b','rv-skin-name',skin.name),el('span','rv-skin-rarity',skin.case_super_rare?'✦ SUPER RARE JACKPOT ✦':skin.rarity.toUpperCase()));if(skin.is_cs2)div.append(el('span','rv-skin-price',rvSkinPrice(skin)));if(Number.isFinite(Number(item.sell_value_cents)))div.append(el('span','rv-skin-sell-value','Sell for '+arcadeMoney(item.sell_value_cents)));
 if(item.id)div.append(el('small','',`#${item.id} · Wear ${Number(item.wear).toFixed(4)}`));return div;}
function renderCases(body){
 const panel=arcadeBox('CS2 Collector Case · ONE CASE ONLY');
 panel.append(aPara('One $100 case for everyone. Every skin can be sold for at least $20 in VIRTUAL credits. AWP | Dragon Lore is the 1-in-10,000 jackpot and sells for $10,000 virtual credits. These are Voicey collectibles, not real Steam items.'));
 const caseInfo=(arcadeSnapshot?.cases||[])[0];
 if(caseInfo){
  const feature=el('div','rv-case-feature');
  const face=el('div','rv-case-feature-main');
  face.append(el('span','rv-case-star','✦ VIRTUAL COLLECTOR DROP'),el('div','rv-case-hero','📦'),el('h3','',caseInfo.name),el('div','rv-case-feature-price',arcadeMoney(caseInfo.price_cents)+' / OPEN'));
  const prize=el('div','rv-case-prize');prize.append(el('span','rv-case-jackpot-tag','✦ SUPER RARE • 0.01%'),el('strong','','AWP | Dragon Lore'),el('span','',arcadeMoney(caseInfo.jackpot_sell_cents)+' virtual resale'),el('small','','Minimum skin resale: '+arcadeMoney(caseInfo.minimum_sell_cents)));
  const dragon=(arcadeSnapshot?.skin_catalog||[]).find(v=>v.key==='cs2_awp_dragon_lore');if(dragon)prize.prepend(skinTile({skin:dragon,sell_value_cents:caseInfo.jackpot_sell_cents}));
  feature.append(face,prize);panel.append(feature);
  panel.append(aBtn('OPEN CASE — '+arcadeMoney(caseInfo.price_cents),'arcade-primary rv-case-main-button',()=>arcadeDo('case_open',{case_id:caseInfo.id}),arcadeBusy||Number(arcadeSnapshot?.balance_cents)<caseInfo.price_cents));
  panel.append(el('small','rv-case-odds','Odds per open: Common 51.01% · Uncommon 28% · Rare 14% · Epic 5% · Legendary 1.9% · Other Mythic 0.08% · Dragon Lore 0.01%. All prices are fictional virtual-credit resale amounts.'));
 }
 if(arcadeBusy)panel.append(el('div','rv-opening-status','Unsealing your $100 case…'));
 if(arcadeOutcome?.view==='cases'&&arcadeOutcome.event?.item){const result=el('div','rv-case-pull'+(arcadeOutcome.event.jackpot?' rv-jackpot-pull':''));result.append(el('h3','',arcadeOutcome.event.jackpot?'✦ DRAGON LORE JACKPOT ✦':'NEW DROP!'),skinTile(arcadeOutcome.event.item));panel.append(result);}
 const listing=arcadeBox('CS2 Skin Collection · 113 featured finishes');const filter=el('input','rv-skin-search');filter.type='search';filter.placeholder='Search AWP, AK-47, Dragon Lore, knife…';filter.value=arcadeCatalogQuery;
 const all=arcadeSnapshot?.skin_catalog||[];const total=el('small','rv-catalog-count');const tiles=el('div','rv-inventory-grid');function show(){tiles.replaceChildren();const matches=all.filter(item=>item.name.toLowerCase().includes(arcadeCatalogQuery.toLowerCase()));total.textContent=`${matches.length} matching skins · illustrative reference prices`;for(const skin of matches.slice(0,36))tiles.append(skinTile({skin}));if(matches.length>36)tiles.append(aPara('Showing first 36. Refine your search to find other skins.'));rvLoadSkinImages();}
 filter.oninput=()=>{arcadeCatalogQuery=filter.value;show();};listing.append(filter,total,tiles);show();panel.append(listing);
 arcadePrintOutcome(panel);body.append(panel);rvLoadSkinImages();
}
function renderInventory(body){const panel=arcadeBox(`Your Collection · ${arcadeSnapshot?.inventory?.length||0} skins`),inventory=arcadeSnapshot?.inventory||[];
 panel.append(aPara('These are virtual Voicey collectibles, not Steam items. Sell for fixed virtual credits or offer a trade. Every skin has a guaranteed $20 minimum virtual resale price. Dragon Lore sells for exactly $10,000. Other skin prices are based on illustrative static references, not live markets.'));
 if(!inventory.length)panel.append(aPara('No skins yet. Open a case in #cases to start your collection.','arcade-no-inventory'));
 const grid=el('div','rv-inventory-grid');for(const item of inventory){const tile=skinTile(item);const buttons=el('div','rv-skin-actions');buttons.append(aBtn('Create Trade','arcade-mini-button',()=>{window.razaGiveItem=item.id;const r=state.rooms.find(x=>x.name==='trades');if(r)selectRoom(Number(r.id));}));
  buttons.append(aBtn('Sell '+arcadeMoney(item.sell_value_cents),'arcade-mini-button rv-sell-btn',()=>{
   if(confirm('Sell '+item.skin.name+' for '+arcadeMoney(item.sell_value_cents)+' VIRTUAL credits? This permanently removes your collectible and cannot be undone.'))arcadeDo('skin_sell',{item_id:item.id});
  },arcadeBusy));tile.append(buttons);grid.append(tile);}panel.append(grid);body.append(panel);rvLoadSkinImages();
}
async function rvAnimateCase(item){if(rvReducedMotion()||state.view!=='arcade'||arcadeView!=='cases')return;const body=document.getElementById('arcadeBody');if(!body)return;
 const overlay=el('div','rv-case-reveal');const title=el('h3','','OPENING CASE…');const track=el('div','rv-reel-track');const selection=(arcadeSnapshot?.skin_catalog||[]);for(let n=0;n<19;n++){const skin=n===16?item.skin:selection[Math.floor(Math.random()*selection.length)]||item.skin;track.append(skinTile({skin}));}const mask=el('div','rv-case-reel-mask');mask.append(track);overlay.append(title,mask);body.prepend(overlay);rvLoadSkinImages();await rvDelay(100);
 const itemW=172,totalW=mask.clientWidth||600,target=16*itemW-totalW/2+itemW/2;
 track.style.transition='transform 3200ms cubic-bezier(.16,.77,.21,1)';track.style.transform=`translateX(${-Math.max(0,target)}px)`;await rvDelay(3300);overlay.remove();}
function tradeSel(title,options,selected){const field=aField(title),sel=el('select','arcade-select');for(const option of options){const o=el('option','',option.label);o.value=String(option.value);if(String(option.value)===String(selected))o.selected=true;sel.append(o);}field.append(sel);return [field,sel];}
function renderTrades(body){const panel=arcadeBox('Trade with Members'),form=el('form','rv-trade-form');form.append(aPara('Offer one of your skins, optionally requesting one skin in exchange. The recipient must accept. Gifts are possible.'));
 const users=(arcadeSnapshot?.users||[]).filter(u=>Number(u.id)!==Number(state.user?.id));const [targetField,target]=tradeSel('Send trade to',users.map(u=>({value:u.id,label:u.display_name+' (@'+u.username+')'})),window.razaTradeTarget||users[0]?.id||0);
 const [giveField,give]=tradeSel('Your offered skin',(arcadeSnapshot?.inventory||[]).map(v=>({value:v.id,label:'#'+v.id+' '+v.skin.name})),window.razaGiveItem||0);
 const [wantField,want]=tradeSel('Request their skin (optional)',[{value:'',label:'Nothing — send as a gift'}]);
 target.onchange=()=>{window.razaTradeTarget=Number(target.value);updateTradeDesired(target.value,want);};
 if(target.value)updateTradeDesired(target.value,want);
 form.append(targetField,giveField,wantField,aBtn('Send Trade Offer','arcade-primary',async()=>{
  try{const g=Number(give.value),t=Number(target.value),w=want.value?Number(want.value):null;if(!g||!t)throw Error('Select a recipient and one of your skins.');
   if(!confirm('Send this skin offer? Once accepted, the ownership will change permanently.'))return;
   await arcadeDo('trade_offer',{recipient_id:t,give_item_id:g,want_item_id:w});}catch(e){toast(e.message);}
 },arcadeBusy||!(arcadeSnapshot?.inventory?.length)));
 panel.append(form);const trades=el('div','rv-trades');trades.append(el('h3','','Offers'));
 if(!(arcadeSnapshot?.trades||[]).length)trades.append(aPara('No offers yet. Open cases, then trade with friends.'));
 for(const t of arcadeSnapshot?.trades||[]){const incoming=Number(t.recipient_id)===Number(state.user?.id),row=el('div','rv-trade-row');row.append(el('strong','',incoming?'← From '+t.sender_name:'→ To '+t.recipient_name));
  const desc=(t.give_item?.skin?.name||'Item no longer owned')+' ⇄ '+(t.want_item?.skin?.name||'Gift / no item requested');row.append(aPara(desc),el('small','rv-trade-status',t.status.toUpperCase()));
  if(t.status==='pending'){const actions=el('div','rv-trade-actions');if(incoming){actions.append(aBtn('Accept','arcade-mini-button',()=>arcadeDo('trade_accept',{trade_id:t.id})),aBtn('Decline','arcade-mini-button',()=>arcadeDo('trade_decline',{trade_id:t.id})));}else actions.append(aBtn('Cancel','arcade-mini-button',()=>arcadeDo('trade_cancel',{trade_id:t.id})));row.append(actions);}trades.append(row);
 }panel.append(trades);arcadePrintOutcome(panel);body.append(panel);
}
async function updateTradeDesired(targetId,select){if(!select)return;select.replaceChildren();const empty=el('option','','Nothing — gift this skin');empty.value='';select.append(empty);
 try{const r=await api('user_inventory',null,{user_id:targetId});if(String(targetId)!==String($('arcadeBody').querySelector('.rv-trade-form select')?.value))return;
  for(const item of r.inventory||[]){const option=el('option','',`#${item.id} ${item.skin.name}`);option.value=String(item.id);select.append(option);}
 }catch(e){console.warn('Trade inventory unavailable',e);}}
// Premium original Plinko, Keno, Blackjack and Limbo interfaces.
const RV_PLINKO_PAYS=[72,18,5.8,2.2,.8,.45,.13,.45,.8,2.2,5.8,18,72];
function rvPlinkoDraw(canvas,balls=[],landed=null){
 const ctx=canvas.getContext('2d');if(!ctx)return;
 const W=560,H=460;ctx.clearRect(0,0,W,H);
 const bg=ctx.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#121a32');bg.addColorStop(1,'#0a1123');ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
 const stars=ctx.createRadialGradient(280,154,10,280,154,260);stars.addColorStop(0,'#39497b46');stars.addColorStop(1,'#0b102300');ctx.fillStyle=stars;ctx.fillRect(0,0,W,H);
 ctx.strokeStyle='#5264ab66';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(263,44);ctx.lineTo(74,385);ctx.moveTo(297,44);ctx.lineTo(486,385);ctx.stroke();
 ctx.textAlign='center';ctx.font='800 13px system-ui';ctx.fillStyle='#b8c6e7';ctx.fillText('RAZA // PLINKO',280,24);
 for(let row=0;row<12;row++)for(let j=0;j<=row;j++){
  const x=280+(j-row/2)*34,y=52+row*29;
  ctx.beginPath();ctx.arc(x,y,4.9,0,Math.PI*2);ctx.fillStyle='#9aace0';ctx.shadowColor='#6275fd';ctx.shadowBlur=10;ctx.fill();ctx.shadowBlur=0;
 }
 for(let slot=0;slot<13;slot++){
  const x=280+(slot-6)*34,hi=RV_PLINKO_PAYS[slot]>=10;
  ctx.fillStyle=slot===landed?'#b4ff9e':hi?'#bb5a76':slot===6?'#43617d':'#298d98';
  ctx.beginPath();ctx.roundRect(x-16,406,32,37,4);ctx.fill();
  ctx.fillStyle=slot===landed?'#0e2622':'#f3fbff';ctx.font='800 10px system-ui';ctx.fillText(RV_PLINKO_PAYS[slot]+'×',x,428);
 }
 if(!Array.isArray(balls))balls=balls?[balls]:[];
 for(const ball of balls){
  const glow=ctx.createRadialGradient(ball.x,ball.y,1,ball.x,ball.y,22);glow.addColorStop(0,'#ffffff');glow.addColorStop(.25,ball.color||'#8ddaff');glow.addColorStop(1,'#4c9aff00');
  ctx.fillStyle=glow;ctx.beginPath();ctx.arc(ball.x,ball.y,22,0,Math.PI*2);ctx.fill();
  ctx.fillStyle=ball.color||'#8ddaff';ctx.strokeStyle='#e4feff';ctx.lineWidth=1.7;ctx.beginPath();ctx.arc(ball.x,ball.y,7.5,0,Math.PI*2);ctx.fill();ctx.stroke();
 }
}
function rvPlinkoUpdateUi(){
 const queue=$('rvPlinkoQueue'),stats=$('rvPlinkoStats'),status=$('rvPlinkoStatus'),btn=$('rvPlinkoDrop');
 if(queue)queue.textContent=String(rvPlinkoQueue.length+(rvPlinkoWorking?1:0));
 if(stats)stats.textContent=`${rvPlinkoTotalDrops.toLocaleString()} balls settled · ${arcadeMoney(rvPlinkoTotalPayout)} paid this session`;
 if(status)status.textContent=rvPlinkoLastError||'Drop balls rapidly or queue 10 at once. Every bet is processed and priced on the server.';
 if(btn)btn.disabled=!arcadeSnapshot||rvPlinkoQueue.length>=30;
}
function rvPlinkoQueueDrop(count=1){
 if(!arcadeSnapshot)return toast('Loading your balance…');
 let wager;try{wager=arcadeGetBet();}catch(err){return toast(err.message);}
 // A bounded queue prevents accidentally running hundreds of wagers during browser lag.
 if(rvPlinkoQueue.length+count>30){toast('The Plinko queue is full (30).');return;}
 for(let i=0;i<count;i++)rvPlinkoQueue.push(wager);
 rvPlinkoLastError='';rvPlinkoUpdateUi();rvPlinkoRunQueue();
}
function rvPlinkoStartBall(event){
 const path=event?.detail?.path;if(!Array.isArray(path)||path.length!==12)return;
 const points=[{x:280,y:31}];let x=280;
 for(let i=0;i<12;i++){x+=(path[i]===1?17:-17);points.push({x,y:68+i*29});}
 points.push({x,y:422});
 rvPlinkoBalls.push({points,start:performance.now(),duration:rvPlinkoFast?930:2050,slot:event.detail.slot,color:rvPlinkoTotalDrops%3===0?'#ffca7a':rvPlinkoTotalDrops%3===1?'#96b9ff':'#9af9e4'});
 if(!rvPlinkoFrame)rvPlinkoFrame=requestAnimationFrame(rvPlinkoTick);
}
function rvPlinkoTick(now){
 rvPlinkoFrame=0;
 if(state.view!=='arcade'||arcadeView!=='plinko'){rvPlinkoBalls=[];return;}
 const board=$('rvPlinkoCanvas');if(!board){rvPlinkoBalls=[];return;}
 const positions=[];
 for(const b of rvPlinkoBalls){
  const t=Math.min(1,(now-b.start)/b.duration),pos=t*(b.points.length-1),i=Math.min(b.points.length-2,Math.floor(pos)),f=pos-i;
  const bounce=8*Math.sin(Math.PI*f),pp=b.points[i],pn=b.points[i+1];
  positions.push({x:pp.x+(pn.x-pp.x)*f,y:pp.y+(pn.y-pp.y)*f-bounce,color:b.color});
  if(t>=1){rvPlinkoLastSlot=b.slot; if(!rvReducedMotion())soundCue('win');}
 }
 rvPlinkoBalls=rvPlinkoBalls.filter(b=>now-b.start<b.duration);
 rvPlinkoDraw(board,positions,rvPlinkoLastSlot);
 if(rvPlinkoBalls.length)rvPlinkoFrame=requestAnimationFrame(rvPlinkoTick);
}
async function rvPlinkoRunQueue(){
 if(rvPlinkoWorking)return;
 rvPlinkoWorking=true;rvPlinkoUpdateUi();
 try{
  while(rvPlinkoQueue.length){
   const bet=rvPlinkoQueue.shift();rvPlinkoUpdateUi();
   try{
    // A single in-flight request avoids server-side SQLite contention and keeps the
    // wallet ledger monotonic even when dozens of clicks happen in one second.
    const response=await api('plinko_play',{bet_cents:bet});
    arcadeSnapshot=response;arcadeOutcome={view:'plinko',event:response.event};
    rvPlinkoTotalDrops++;rvPlinkoTotalPayout+=Number(response.event?.payout_cents||0);
    rvPlinkoStartBall(response.event);
    if(state.view==='arcade'&&arcadeView==='plinko'){
     $('arcadeBalance').textContent=arcadeMoney(response.balance_cents);updateWalletBadge(response.balance_cents);
     const result=$('rvPlinkoLastResult');if(result)result.textContent=`Last drop: ${Number(response.event?.detail?.multiplier||0).toFixed(2)}× · ${arcadeMoney(response.event?.payout_cents||0)} paid`;
    }
   }catch(err){rvPlinkoLastError=err.message;rvPlinkoQueue.length=0;toast('Plinko: '+err.message);
    try{arcadeSnapshot=await api('arcade_state');if(state.view==='arcade'&&arcadeView==='plinko'){$('arcadeBalance').textContent=arcadeMoney(arcadeSnapshot.balance_cents);updateWalletBadge(arcadeSnapshot.balance_cents);}}catch{}
    break;
   }
   rvPlinkoUpdateUi();
  }
 }finally{rvPlinkoWorking=false;rvPlinkoUpdateUi();}
}
function renderPlinko(body){
 const panel=arcadeBox('PLINKO · MULTI-BALL DROP ZONE'),layout=el('div','rv-plinko-layout rv12-plinko-layout'),controls=el('div','rv-plinko-controls');panel.classList.add('rv12-plinko-card');
 controls.append(el('div','rv12-plinko-kicker','VOICEY ORIGINALS   /   12 ROWS'),arcadeBetInput());
 const buttons=el('div','rv12-plinko-buttons');
 const drop=aBtn('DROP BALL','arcade-primary rv-plinko-button',()=>rvPlinkoQueueDrop(1),!arcadeSnapshot||rvPlinkoQueue.length>=30);drop.id='rvPlinkoDrop';
 const multi=aBtn('DROP ×10','arcade-mini-button rv12-plinko-ten',()=>rvPlinkoQueueDrop(10),!arcadeSnapshot||rvPlinkoQueue.length>20);
 buttons.append(drop,multi);controls.append(buttons);
 const speed=el('label','rv12-plinko-speed');const speedButton=el('input');speedButton.type='checkbox';speedButton.checked=rvPlinkoFast;
 speedButton.onchange=()=>rvPlinkoFast=speedButton.checked;speed.append(speedButton,el('span','','Fast ball animation'));controls.append(speed);
 controls.append(el('div','rv-plinko-odds','12 ROWS  ·  13 PAYOUT SLOTS  ·  UP TO 72×'));
 const queue=el('div','rv12-plinko-queue');queue.append(el('span','','QUEUED'),el('strong','',String(rvPlinkoQueue.length+(rvPlinkoWorking?1:0))));queue.querySelector('strong').id='rvPlinkoQueue';controls.append(queue);
 const stats=el('div','rv12-plinko-stats',`${rvPlinkoTotalDrops.toLocaleString()} balls settled · ${arcadeMoney(rvPlinkoTotalPayout)} paid this session`);stats.id='rvPlinkoStats';controls.append(stats);
 const result=el('div','rv12-plinko-last','Drop a ball to see your payout');result.id='rvPlinkoLastResult';controls.append(result);
 const status=el('p','arcade-help','Drop balls rapidly or queue 10 at once. Every bet is processed and priced on the server.');status.id='rvPlinkoStatus';controls.append(status);
 const boardWrap=el('div','rv12-plinko-board-wrap'),board=el('canvas','rv-plinko-board');board.id='rvPlinkoCanvas';board.width=560;board.height=460;
 boardWrap.append(board,el('div','rv12-plinko-board-caption','ORIGINAL GRAPHICS  ·  SERVER-SETTLED OUTCOMES'));layout.append(controls,boardWrap);panel.append(layout);arcadeHistory(panel,'plinko');body.append(panel);
 requestAnimationFrame(()=>{if(board.isConnected&&!(rvPlinkoFrame&&rvPlinkoBalls.length))rvPlinkoDraw(board,[],rvPlinkoLastSlot);});
 rvPlinkoUpdateUi();
}
// Compatibility for older game animation dispatcher; multi-ball animation is now nonblocking.
async function rvAnimatePlinko(event){rvPlinkoStartBall(event);}
function renderKeno(body){const panel=arcadeBox('✦ KENO · PICK YOUR NUMBERS'),layout=el('div','rv-keno-layout'),controls=el('div','rv-keno-controls');controls.append(arcadeBetInput());
 const count=arcadeKenoPicks.size;controls.append(el('p','rv-keno-subtitle',`${count}/5 numbers selected · 10 balls will be drawn`));
 controls.append(aBtn('✦ DRAW 10 BALLS','arcade-primary',()=>arcadeDo('keno_play',{bet_cents:arcadeGetBet(),numbers:[...arcadeKenoPicks].sort((a,b)=>a-b)}),arcadeBusy||count!==5));
 controls.append(aBtn('Clear Picks','arcade-mini-button',()=>{arcadeKenoPicks.clear();arcadeKenoDrawn.clear();arcadeOutcome=null;renderArcade();},arcadeBusy));
 controls.append(el('p','arcade-help','Select exactly five. Match 3 for 4×, 4 for 28×, or all 5 for 260×. Each number is drawn without replacement.'));
 const grid=el('div','rv-keno-grid');for(let i=1;i<=40;i++){
  const picked=arcadeKenoPicks.has(i),drawn=arcadeKenoDrawn.has(i);const btn=aBtn(String(i),'rv-keno-tile'+(picked?' selected':'')+(drawn?' drawn':'')+(picked&&drawn?' hit':''),()=>{
   if(arcadeKenoPicks.has(i))arcadeKenoPicks.delete(i);else if(arcadeKenoPicks.size<5)arcadeKenoPicks.add(i);else return toast('Select only five numbers.');
   arcadeKenoDrawn.clear();arcadeOutcome=null;renderArcade();
  },arcadeBusy);grid.append(btn);
 }layout.append(controls,grid);panel.append(layout);const countHits=[...arcadeKenoPicks].filter(v=>arcadeKenoDrawn.has(v)).length;
 if(arcadeKenoDrawn.size)panel.append(el('div','rv-keno-summary',`🎯 ${countHits} matching numbers · ${arcadeKenoDrawn.size}/10 drawn`));
 arcadePrintOutcome(panel);arcadeHistory(panel,'keno');body.append(panel);
}
async function rvAnimateKeno(event){if(rvReducedMotion()){arcadeKenoDrawn=new Set(event.detail.draw);return;}
 arcadeKenoDrawn.clear();for(const num of event.detail.draw){arcadeKenoDrawn.add(num);const tile=[...document.querySelectorAll('.rv-keno-tile')].find(x=>Number(x.textContent)===num);if(tile){tile.classList.add('drawn','keno-pop');if(arcadeKenoPicks.has(num))tile.classList.add('hit');}await rvDelay(145);}
}
function rvCardFace(card,hidden=false){const rank=card?.rank||0,suit=card?.suit||'♠',letter=rank===1?'A':rank===11?'J':rank===12?'Q':rank===13?'K':String(rank||'?');
 const node=el('div','rv-playing-card'+(hidden?' face-down':'')+(suit==='♥'||suit==='♦'?' red-card':''));node.append(el('strong','',hidden?'RV':letter),el('span','',hidden?'✦':suit),el('small','',hidden?'':letter));return node;}
function renderBlackjack(body){const g=arcadeSnapshot?.blackjack,active=g?.status==='active',panel=arcadeBox('♠ BLACKJACK · THE HOUSE');panel.classList.add('rv-blackjack-panel');
 const layout=el('div','rv-blackjack-layout'),controls=el('div','rv-blackjack-controls');controls.append(arcadeBetInput());
 if(active){controls.append(el('div','rv-blackjack-total','Your hand: '+g.player_value));
  controls.append(aBtn('✦ HIT','arcade-primary',()=>arcadeDo('blackjack_hit',{}),arcadeBusy));
  controls.append(aBtn('⏹ STAND','arcade-mini-button',()=>arcadeDo('blackjack_stand',{}),arcadeBusy));
  controls.append(aBtn('2× DOUBLE DOWN','arcade-mini-button',()=>arcadeDo('blackjack_double',{}),arcadeBusy||!g.can_double));
 }else controls.append(aBtn(g?'▶ DEAL AGAIN':'▶ PLACE BET & DEAL','arcade-primary',()=>arcadeDo('blackjack_start',{bet_cents:arcadeGetBet()}),arcadeBusy));
 controls.append(el('p','arcade-help','Dealer stands on 17. Natural blackjack pays 3:2. Push returns your bet. Double draws exactly one card. No split or insurance.'));
 const table=el('div','rv-blackjack-table');table.append(el('span','rv-table-brand','R A Z A V O I C E   ·   BLACKJACK'));
 const dealer=el('div','rv-blackjack-hand');dealer.append(el('b','',`DEALER ${g?('· '+g.dealer_value+(g.dealer_hidden?' + ?':'')):''}`));
 const dealerCards=el('div','rv-cards-row');for(const c of g?.dealer||[])dealerCards.append(rvCardFace(c));if(g?.dealer_hidden)dealerCards.append(rvCardFace(null,true));dealer.append(dealerCards);
 const player=el('div','rv-blackjack-hand');player.append(el('b','',`YOU ${g?('· '+g.player_value):''}`));const cards=el('div','rv-cards-row');for(const c of g?.player||[])cards.append(rvCardFace(c));player.append(cards);
 table.append(dealer,el('div','rv-table-divider','BLACKJACK PAYS 3 TO 2'),player);layout.append(controls,table);panel.append(layout);
 if(g&&!active)panel.append(el('div','rv-bj-result',`${g.status.toUpperCase().replace('_',' ')} · Payout ${arcadeMoney(g.payout_cents)}`));
 arcadePrintOutcome(panel);arcadeHistory(panel,'blackjack');body.append(panel);
}
function renderLimbo(body){const panel=arcadeBox('🚀 LIMBO · REACH THE STARS'),layout=el('div','rv-limbo-layout'),controls=el('div','rv-limbo-controls');controls.append(arcadeBetInput());
 const field=aField('Target Multiplier (1.01× to 1000×)'),input=el('input','rv-limbo-input');input.type='number';input.min='1.01';input.max='1000';input.step='.01';input.value=arcadeLimboTarget;input.oninput=()=>arcadeLimboTarget=input.value;field.append(input);controls.append(field);
 controls.append(el('p','arcade-help','Higher targets offer bigger prizes but smaller chances. A 2× target wins approximately 48.5% of rounds. Server-selected results.'));
 controls.append(aBtn('🚀 LAUNCH ROCKET','arcade-primary',()=>arcadeDo('limbo_play',{bet_cents:arcadeGetBet(),target:Number(arcadeLimboTarget)}),arcadeBusy));
 const stage=el('div','rv-limbo-stage'),stars=el('div','rv-limbo-stars'),rocket=el('div','rv-limbo-rocket','🚀');rocket.id='rvLimboRocket';
 const output=el('div','rv-limbo-figure',arcadeOutcome?.view==='limbo'&&arcadeOutcome.event?.detail?Number(arcadeOutcome.event.detail.result).toFixed(2)+'×':'1.00×');output.id='rvLimboFigure';
 stage.append(stars,rocket,output,el('span','rv-limbo-hint','TARGET '+Number(arcadeLimboTarget||2).toFixed(2)+'×'));layout.append(controls,stage);panel.append(layout);arcadePrintOutcome(panel);arcadeHistory(panel,'limbo');body.append(panel);
}
async function rvAnimateLimbo(event){const figure=$('rvLimboFigure'),rocket=$('rvLimboRocket');if(!figure||!rocket||rvReducedMotion())return;
 rocket.classList.add('launching');const final=Number(event.detail.result||1),start=performance.now();await new Promise(resolve=>{function frame(now){const t=Math.min(1,(now-start)/1900),display=1+(final-1)*t*t;
 figure.textContent=(Math.min(display,99999)).toFixed(2)+'×';if(t<1&&figure.isConnected)requestAnimationFrame(frame);else resolve();}requestAnimationFrame(frame);});rocket.classList.remove('launching');}
async function rvAnimateV10(action,event){
 if(state.view!=='arcade')return;
 if(action==='plinko_play')return rvAnimatePlinko(event);
 if(action==='keno_play')return rvAnimateKeno(event);
 if(action==='limbo_play')return rvAnimateLimbo(event);
 if(action.startsWith('blackjack_'))return rvDelay(rvReducedMotion()?0:450);
}
function renderArcade(){if(state.view!=='arcade'||!ARCADE_NAMES.has(arcadeView))return;
 $('arcadeTitle').textContent=ARCADE_TITLES[arcadeView];$('arcadeDesc').textContent=ARCADE_DESCS[arcadeView];
 const balance=arcadeSnapshot?.balance_cents||0;$('arcadeBalance').textContent=arcadeMoney(balance);updateWalletBadge(balance);
 const body=$('arcadeBody');body.replaceChildren();if(!arcadeSnapshot){body.append(aPara('Loading game data...'));return;}
 if(arcadeView==='plinko')renderPlinko(body);else if(arcadeView==='keno')renderKeno(body);else if(arcadeView==='blackjack')renderBlackjack(body);else if(arcadeView==='limbo')renderLimbo(body);else if(arcadeView==='mines')renderMines(body);else if(arcadeView==='dragon-tower')renderDragonTower(body);else if(arcadeView==='chicken-road')renderChickenRoad(body);else if(['dice','coin-flip','roulette','slots','wheel'].includes(arcadeView))renderQuickGame(body);
 else if(arcadeView==='cases')renderCases(body);else if(arcadeView==='inventory')renderInventory(body);else if(arcadeView==='trades')renderTrades(body);
}
async function openArcade(name){arcadeView=name;arcadeOutcome=null;if(name==='keno')arcadeKenoDrawn.clear();renderArcade();const response=await api('arcade_state');if(state.view==='arcade'&&arcadeView===name){arcadeSnapshot=response;renderArcade();}}
async function arcadeDo(endpoint,data){if(arcadeBusy)return;const seq=++arcadeActionSequence,view=arcadeView;
 arcadeBusy=true;if(state.view==='arcade')renderArcade();
 try{const result=await api(endpoint,data);if(seq!==arcadeActionSequence)return;
  if(endpoint==='arcade_play'&&result.event?.detail)await rvAnimateGame(data.game,result.event);
  if(['plinko_play','keno_play','limbo_play','blackjack_start','blackjack_hit','blackjack_stand','blackjack_double'].includes(endpoint)&&result.event)await rvAnimateV10(endpoint,result.event);
  if(endpoint==='chicken_step'&&result.event)await rvAnimateChicken(result.event);
  if(endpoint==='case_open'&&result.event?.item){arcadeSnapshot=result;await rvAnimateCase(result.event.item);}
  arcadeSnapshot=result;arcadeOutcome={view,event:result.event};
  soundCue(['lose','chicken_lose'].includes(result.event?.kind)?'lose':['safe','chicken_safe'].includes(result.event?.kind)?'win':result.event?.kind==='case_open'?'cashout':'win');
  if(result.event?.kind==='case_open')toast('Unboxed '+result.event.item.skin.name+'!');
  if(result.event?.kind==='skin_sold')toast('Sold '+result.event.name+' for '+arcadeMoney(result.event.payout_cents));
 }catch(e){toast(e.message);try{arcadeSnapshot=await api('arcade_state');}catch{}}
 finally{arcadeBusy=false;if(state.view==='arcade')renderArcade();}
}
setInterval(()=>{if(!state.user||state.view!=='arcade'||arcadeBusy)return;api('arcade_state').then(res=>{if(!arcadeBusy&&state.view==='arcade'){arcadeSnapshot=res;renderArcade();}}).catch(()=>{});},15000);
