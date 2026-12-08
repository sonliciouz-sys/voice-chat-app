'use strict';
// Voicey v13: original arcade games, animations and optional local favorites.
// Animation never determines outcomes. PHP settles every bet atomically.
const RV13_GAMES={
 'rocket-run':{title:'Rocket Run',tag:'SPACE · CRASH',desc:'Pick an automatic exit multiplier. The rocket must reach your target before it crashes.',tip:'Winning chance is 97% divided by your target multiplier. Maximum target 100×.',theme:'rocket'},
 'penalty-pro':{title:'Penalty Shootout',tag:'SPORTS · SKILL PICK',desc:'Aim left, center or right. Score when the keeper dives somewhere else.',tip:'2 of 3 directions score. Payout 1.455×.',theme:'penalty'},
 'shell-shuffle':{title:'Shell Shuffle',tag:'MAGIC · SHELLS',desc:'Three cups, one glowing pearl. Track the shuffle and select the winning cup.',tip:'1 in 3 wins. Payout 2.91×.',theme:'shell'},
 'treasure-vault':{title:'Treasure Vault',tag:'ADVENTURE · CHESTS',desc:'Six mysterious treasure chests. Open one to reveal its reward.',tip:'Three empty, three paying chests. Max payout 2.88×.',theme:'treasure'},
 'neon-derby':{title:'Neon Derby',tag:'RACING · FOUR HORSES',desc:'Choose a neon racer and watch the sprint to the finish.',tip:'Each racer has a 25% chance. Winner pays 3.88×.',theme:'derby'},
 'bullseye-darts':{title:'Bullseye Darts',tag:'SPORTS · TARGET',desc:'Choose a wide, medium, or pinpoint target. Riskier throws pay more.',tip:'Wide 80% at 1.20× · Ring 40% at 2.40× · Bullseye 10% at 9.60×.',theme:'darts'},
 'deep-sea':{title:'Deep Sea Fishing',tag:'OCEAN · CAST',desc:'Cast your line into three different fishing spots. Discover what bites.',tip:'Each spot has different fish prizes, ranging from 0× to 16×.',theme:'sea'},
 'memory-match':{title:'Memory Match',tag:'PUZZLE · CARDS',desc:'Choose two mystery cards. Match their gems to unlock a rare multiplier.',tip:'Six pairs are shuffled among 12 cards. Chance of a match: 1 in 11 · 10.67×.',theme:'memory'},
 'meteor-dodge':{title:'Meteor Dodge',tag:'SPACE · SURVIVAL',desc:'Pick one of five shield lanes. Two of them will be hit by meteors.',tip:'Three of five shield lanes survive. Payout 1.616×.',theme:'meteor'},
 'gold-rush':{title:'Gold Rush',tag:'ADVENTURE · PROGRESSIVE',desc:'Climb a gold mine, choose one of three doors each floor, and cash out before hitting a trap.',tip:'Two safe doors each floor. Eight floors max. Cash out after one safe door.',theme:'gold'}
};
window.rv13Games=Object.keys(RV13_GAMES);
let rv13Game='rocket-run',rv13Data=null,rv13Busy=false,rv13Last=null,rv13Bet='10.00';
let rv13Selections={},rv13HubSearch='',rv13HubFavorites=false,rv13SessionStarted=Date.now();
let rv13Favorites=new Set(),rv13Recently=[];
try{rv13Favorites=new Set(JSON.parse(localStorage.getItem('rv13_favorites')||'[]'));rv13Recently=JSON.parse(localStorage.getItem('rv13_recent')||'[]');}catch{}
const rv13Currency=c=>hiloMoney(Number(c)||0);
const rv13Pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const rv13Less=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function rv13Save(){try{localStorage.setItem('rv13_favorites',JSON.stringify([...rv13Favorites]));localStorage.setItem('rv13_recent',JSON.stringify(rv13Recently));}catch{}}
function rv13EnhanceHub(){
 const grid=$('gamesGrid');if(!grid)return;
 let bar=$('rv13GameTools');
 if(!bar){bar=document.createElement('div');bar.id='rv13GameTools';bar.className='rv13-game-tools';grid.parentNode.insertBefore(bar,grid);}
 bar.replaceChildren();
 const search=document.createElement('input');search.type='search';search.className='rv13-hub-search';search.placeholder='Search all 25 games…';search.setAttribute('aria-label','Search arcade games');search.value=rv13HubSearch;
 const fav=document.createElement('button');fav.type='button';fav.className='rv13-filter'+(rv13HubFavorites?' is-on':'');fav.textContent=rv13HubFavorites?'★ Favorites on':'☆ Favorites';
 const info=document.createElement('span');info.className='rv13-hub-count';
 bar.append(search,fav);
 if(rv13Recently.length){
  const last=rv13Recently.find(id=>RV13_GAMES[id]);
  if(last){const recent=document.createElement('button');recent.type='button';recent.className='rv13-filter rv13-continue';recent.textContent='▶ Continue '+RV13_GAMES[last].title;recent.title='Return to your most recently played new game';recent.onclick=()=>openGameView(last);bar.append(recent);}
 }
 bar.append(info);
 const cards=[...grid.querySelectorAll('.games-card')];
 cards.forEach((card,i)=>{
  const name=RV_GAMES[i]?.[0];if(!name)return;card.dataset.game=name;
  const star=document.createElement('span');star.tabIndex=0;star.setAttribute('role','button');star.className='rv13-fav-toggle'+(rv13Favorites.has(name)?' marked':'');star.textContent=rv13Favorites.has(name)?'★':'☆';star.title='Toggle game favorite';star.setAttribute('aria-label','Favorite '+name);
  star.onclick=e=>{e.stopPropagation();if(rv13Favorites.has(name))rv13Favorites.delete(name);else rv13Favorites.add(name);rv13Save();star.classList.toggle('marked',rv13Favorites.has(name));star.textContent=rv13Favorites.has(name)?'★':'☆';filter();};
  star.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();star.click();}};card.append(star);if(RV13_GAMES[name]){const badge=document.createElement('span');badge.className='rv13-new-tag';badge.textContent='NEW';card.append(badge);}
 });
 function filter(){let shown=0;for(const card of cards){const name=card.dataset.game||'';const title=card.querySelector('.games-card-info b')?.textContent||name;const visible=(!rv13HubFavorites||rv13Favorites.has(name))&&(!rv13HubSearch||(`${title} ${name}`).toLowerCase().includes(rv13HubSearch.toLowerCase()));card.classList.toggle('hidden',!visible);if(visible)shown++;}info.textContent=`${shown} games`;}
 search.oninput=()=>{rv13HubSearch=search.value;filter();};
 fav.onclick=()=>{rv13HubFavorites=!rv13HubFavorites;fav.textContent=rv13HubFavorites?'★ Favorites on':'☆ Favorites';fav.classList.toggle('is-on',rv13HubFavorites);filter();};
 filter();
}
window.rv13EnhanceHub=rv13EnhanceHub;
function rv13Dom(html){const t=document.createElement('template');t.innerHTML=html.trim();return t.content.firstElementChild;}
function rv13Options(game){if(!rv13Selections[game])rv13Selections[game]={choice:game==='bullseye-darts'?'safe':game==='deep-sea'?'reef':0,target:2,first:null,second:null};return rv13Selections[game];}
function rv13Choice(game,choice){const opt=rv13Options(game);opt.choice=choice;rv13Draw();}
function rv13MemoryChoice(n){const opt=rv13Options('memory-match');if(opt.first===null){opt.first=n;}else if(opt.second===null&&opt.first!==n){opt.second=n;}else{opt.first=n;opt.second=null;}rv13Draw();}
function rv13CardPick(game,items){const selected=rv13Options(game).choice;
 return `<div class="rv13-choices">${items.map(([value,label],i)=>`<button type="button" class="rv13-pick ${String(selected)===String(value)?'is-picked':''}" data-choice="${value}"><span>${label}</span></button>`).join('')}</div>`;
}
function rv13Stage(game){const option=rv13Options(game),last=rv13Last?.game===game?rv13Last.event:null,detail=last?.detail||{};
 switch(game){
 case 'rocket-run':return `<div class="rv13-space-scene"><div class="rv13-stars"></div><div class="rv13-launch-platform"></div><div class="rv13-rocket" id="rv13Rocket">🚀</div><span class="rv13-stage-big" id="rv13RocketValue">${last?Number(detail.crash||1).toFixed(2):'1.00'}×</span><span class="rv13-stage-note">AUTO EXIT ${Number(option.target||2).toFixed(2)}×</span></div>`;
 case 'penalty-pro':return `<div class="rv13-pitch"><div class="rv13-goal"><div class="rv13-keeper" id="rv13Keeper">🧤</div></div><div class="rv13-ball" id="rv13Ball">⚽</div><div class="rv13-goal-zones">${['LEFT','CENTER','RIGHT'].map((n,i)=>`<span class="${Number(option.choice)===i?'picked':''}">${n}</span>`).join('')}</div></div>`;
 case 'shell-shuffle':return `<div class="rv13-shell-scene"><div class="rv13-shell-glow">FOLLOW THE LIGHT</div><div class="rv13-shell-row">${[0,1,2].map(n=>`<button class="rv13-shell ${Number(option.choice)===n?'selected':''}" data-choice="${n}" aria-label="Choose cup ${n+1}"><span class="rv13-cup">▰</span><small>CUP ${n+1}</small>${last&&Number(detail.winning)===n?'<i>◆</i>':''}</button>`).join('')}</div></div>`;
 case 'treasure-vault':return `<div class="rv13-treasure-scene"><div class="rv13-treasure-light"></div><div class="rv13-chest-grid">${[0,1,2,3,4,5].map(n=>`<button class="rv13-chest ${Number(option.choice)===n?'selected':''}" data-choice="${n}" aria-label="Select chest ${n+1}"><span class="rv13-chest-lid">▰</span><span class="rv13-chest-body">✦</span><small>VAULT ${n+1}</small>${last&&detail.prizes?`<em>${Number(detail.prizes[n]).toFixed(2)}×</em>`:''}</button>`).join('')}</div></div>`;
 case 'neon-derby':return `<div class="rv13-derby-scene"><span class="rv13-finish-line">FINISH</span>${['AZURE','RUBY','EMERALD','GOLD'].map((n,i)=>`<div class="rv13-racer-lane lane-${i} ${Number(option.choice)===i?'picked':''}" data-choice="${i}"><span>${n}</span><span class="rv13-racer" data-horse="${i}">♞</span><span class="rv13-racer-line"></span></div>`).join('')}</div>`;
 case 'bullseye-darts':return `<div class="rv13-darts-scene"><div class="rv13-dartboard" id="rv13Dartboard"><div class="rv13-bull">◎</div></div><div class="rv13-dart" id="rv13Dart">➤</div><span class="rv13-board-label">AIM · FIRE · REVEAL</span></div>`;
 case 'deep-sea':return `<div class="rv13-ocean-scene"><div class="rv13-skyline"></div><div class="rv13-boat">⛵<span id="rv13Hook"></span></div><div class="rv13-ocean-wave"></div><div class="rv13-ocean-fish" id="rv13Fish">🐠</div><span class="rv13-sea-label">${String(option.choice||'reef').toUpperCase()} · FIND YOUR CATCH</span></div>`;
 case 'memory-match':return `<div class="rv13-memory-scene"><div class="rv13-memory-grid">${Array.from({length:12},(_,n)=>{const picked=n===option.first||n===option.second;return `<button type="button" class="rv13-memory-card ${picked?'selected':''}" data-memory="${n}" ${rv13Busy?'disabled':''}><span class="rv13-memory-back">?</span><span class="rv13-memory-face">◆</span></button>`;}).join('')}</div><span>CHOOSE ANY TWO CARDS</span></div>`;
 case 'meteor-dodge':return `<div class="rv13-meteor-scene"><div class="rv13-meteor-stars"></div><div class="rv13-meteor-lanes">${[0,1,2,3,4].map(n=>`<button class="rv13-meteor-lane ${Number(option.choice)===n?'selected':''}" data-choice="${n}"><i class="rv13-meteor-rock">☄</i><span>◆</span><small>LANE ${n+1}</small></button>`).join('')}</div></div>`;
 case 'gold-rush':{
  const g=rv13Data?.gold,active=g?.status==='active',floor=Number(g?.floor||0);
  return `<div class="rv13-gold-scene"><div class="rv13-gold-depth"><span>GOLD MINE · ${floor}/8 FLOORS</span><div class="rv13-gold-progress">${Array.from({length:8},(_,i)=>`<i class="${i<floor?'cleared':''}"></i>`).join('')}</div></div><div class="rv13-gold-doors">${[0,1,2].map(i=>`<button class="rv13-gold-door" data-door="${i}" ${!active||rv13Busy?'disabled':''}><span class="rv13-door-lock">✦</span><small>DOOR ${i+1}</small></button>`).join('')}</div><div class="rv13-gold-summary">${active?`Floor ${floor+1}: Choose one of three mine doors`:`${g?'Last run: '+g.status.toUpperCase():'Start a run to enter the mine'}`}</div></div>`;
 }
 }
 return '';
}
function rv13ExtraControls(game){const options=rv13Options(game);
 switch(game){
 case 'rocket-run':return `<label class="rv13-target"><span>Auto cash-out target</span><input id="rv13Target" type="number" min="1.20" max="100" step="0.1" value="${Number(options.target||2).toFixed(2)}"/><b>${Number(options.target||2).toFixed(2)}×</b></label>`;
 case 'penalty-pro':return `<b class="rv13-field-label">Aim your shot</b>${rv13CardPick(game,[[0,'LEFT'],[1,'CENTER'],[2,'RIGHT']])}`;
 case 'shell-shuffle':return `<p class="rv13-hint">Pick a cup in the arena, or choose here:</p>${rv13CardPick(game,[[0,'CUP 1'],[1,'CUP 2'],[2,'CUP 3']])}`;
 case 'treasure-vault':return `<b class="rv13-field-label">Select a chest</b>${rv13CardPick(game,[0,1,2,3,4,5].map(v=>[v,String(v+1)]))}`;
 case 'neon-derby':return `<b class="rv13-field-label">Choose your racer</b>${rv13CardPick(game,[[0,'AZURE'],[1,'RUBY'],[2,'EMERALD'],[3,'GOLD']])}`;
 case 'bullseye-darts':return `<b class="rv13-field-label">Target precision</b>${rv13CardPick(game,[['safe','WIDE · 1.2×'],['ring','RING · 2.4×'],['bull','BULL · 9.6×']])}`;
 case 'deep-sea':return `<b class="rv13-field-label">Fishing location</b>${rv13CardPick(game,[['reef','CORAL REEF'],['bay','MOONLIT BAY'],['abyss','DEEP ABYSS']])}`;
 case 'memory-match':return `<p class="rv13-hint">Two different cards required. ${options.first===null?'0':options.second===null?'1':'2'} / 2 selected</p><button class="rv13-reset-pick" id="rv13ResetMemory" type="button">↺ Reset card picks</button>`;
 case 'meteor-dodge':return `<b class="rv13-field-label">Protect a lane</b>${rv13CardPick(game,[0,1,2,3,4].map(i=>[i,`LANE ${i+1}`]))}`;
 case 'gold-rush':return `<div class="rv13-gold-odds">Two safe doors of three every floor.<br>Safe floor = +50% fair-multiplier growth.</div>`;
 }
 return '';
}
function rv13Draw(){if(state.view!=='rv13')return;const panel=$('rv13Panel'),cfg=RV13_GAMES[rv13Game],gold=rv13Data?.gold,active=rv13Game==='gold-rush'&&gold?.status==='active';
 const select=rv13Options(rv13Game);const current=rv13Last?.game===rv13Game?rv13Last.event:null;
 panel.innerHTML=`<div class="rv13-topline"><button type="button" class="rv13-back" id="rv13Back">← ALL GAMES</button><span>VOICEY ORIGINALS / 10 NEW GAMES</span><button type="button" class="rv13-fave" id="rv13Favorite">${rv13Favorites.has(rv13Game)?'★ FAVORITED':'☆ ADD TO FAVORITES'}</button></div>
  <div class="rv13-hero rv13-hero-${cfg.theme}" style="--game-banner:url('media/games/${rv13Game}.webp')"><span class="rv13-hero-kicker">${cfg.tag}</span><h1>${cfg.title}</h1><p>${cfg.desc}</p><span class="rv13-hero-badge">100% VIRTUAL CREDITS · SERVER VERIFIED</span></div>
  <div class="rv13-layout"><aside class="rv13-control-panel"><div class="rv13-wallet"><span>YOUR WALLET</span><strong id="rv13Wallet">${rv13Currency(rv13Data?.balance_cents)}</strong></div>
  ${!active?`<label class="rv13-bet-label">Bet amount <small>Virtual dollars</small><input id="rv13Bet" type="number" min="1" step=".01" value="${rv13Bet}" inputmode="decimal"></label><div class="rv13-presets"><button type="button" data-preset="half">½</button><button type="button" data-preset="double">2×</button><button type="button" data-preset="max">MAX</button></div>`:`<div class="rv13-active-stake"><span>ACTIVE WAGER</span><strong>${rv13Currency(gold.bet_cents)}</strong><span>FLOOR ${gold.floor} · ${gold.floor?Number(gold.multiplier).toFixed(3)+'×':'STARTING'}</span></div>`}
  ${rv13ExtraControls(rv13Game)}
  <div class="rv13-actions">${!active?`<button type="button" class="rv13-play" id="rv13Play" ${rv13Busy?'disabled':''}>${rv13Busy?'REVEALING…':rv13Game==='gold-rush'?'▶ START GOLD RUSH':'▶ '+({ 'rocket-run':'LAUNCH ROCKET','penalty-pro':'KICK BALL','shell-shuffle':'SHUFFLE CUPS','treasure-vault':'OPEN CHEST','neon-derby':'START RACE','bullseye-darts':'THROW DART','deep-sea':'CAST LINE','memory-match':'FLIP CARDS','meteor-dodge':'ACTIVATE SHIELD'}[rv13Game]||'PLAY ROUND')}</button>`:`<button type="button" class="rv13-play rv13-cashout" id="rv13Cashout" ${rv13Busy||gold.floor<1?'disabled':''}>CASH OUT ${rv13Currency(gold.potential_cents)}</button>`}</div>
  <div class="rv13-rules"><b>HOW IT WORKS</b><p>${cfg.tip}</p><small>No money deposits, cash withdrawals, or real-world prizes. Every result is generated by the server.</small></div></aside>
  <div class="rv13-display"><div class="rv13-stage rv13-stage-${cfg.theme}" id="rv13Stage">${rv13Stage(rv13Game)}</div><div id="rv13Result" class="rv13-result ${current?(current.kind==='lose'?'lost':'won'):''}" aria-live="polite">${current?rv13EventText(current):'Choose your bet and get ready to play.'}</div></div></div>
  <div class="rv13-history"><div><span>RECENT ROUNDS</span><b>Game history</b></div><div class="rv13-history-list">${(rv13Data?.history||[]).filter(h=>h.game===rv13Game).slice(0,5).map(h=>`<div class="rv13-history-item"><span>${rv13Currency(h.bet_cents)} bet</span><b class="${h.payout_cents>h.bet_cents?'profit':'loss'}">${h.payout_cents?rv13Currency(h.payout_cents)+' paid':'No payout'}</b></div>`).join('')||'<p>No rounds played yet. Your first result will appear here.</p>'}</div></div>`;
 $('rv13Back').onclick=openGamesHome;
 $('rv13Favorite').onclick=()=>{if(rv13Favorites.has(rv13Game))rv13Favorites.delete(rv13Game);else rv13Favorites.add(rv13Game);rv13Save();rv13Draw();};
 const bet=$('rv13Bet');if(bet)bet.oninput=()=>{rv13Bet=bet.value;};
 panel.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{const v=Number(rv13Bet)||10;const balance=(rv13Data?.balance_cents||0)/100;rv13Bet=(b.dataset.preset==='half'?Math.max(1,v/2):b.dataset.preset==='double'?Math.min(balance,v*2):balance).toFixed(2);rv13Draw();});
 panel.querySelectorAll('[data-choice]').forEach(btn=>btn.onclick=()=>rv13Choice(rv13Game,/^\d+$/.test(btn.dataset.choice)?Number(btn.dataset.choice):btn.dataset.choice));
 panel.querySelectorAll('[data-memory]').forEach(btn=>btn.onclick=()=>rv13MemoryChoice(Number(btn.dataset.memory)));
 panel.querySelectorAll('[data-door]').forEach(btn=>btn.onclick=()=>rv13Action('rv13_gold_step',{door:Number(btn.dataset.door)}));
 for(const racer of panel.querySelectorAll('.rv13-racer-lane'))racer.onclick=()=>rv13Choice(rv13Game,Number(racer.dataset.choice));
 if($('rv13Target'))$('rv13Target').oninput=e=>{rv13Options('rocket-run').target=Number(e.target.value)||2;const tag=e.target.parentNode.querySelector('b');if(tag)tag.textContent=(Number(e.target.value)||2).toFixed(2)+'×';};
 if($('rv13ResetMemory'))$('rv13ResetMemory').onclick=()=>{rv13Options('memory-match').first=null;rv13Options('memory-match').second=null;rv13Draw();};
 if($('rv13Play'))$('rv13Play').onclick=()=>rv13Play();if($('rv13Cashout'))$('rv13Cashout').onclick=()=>rv13Action('rv13_gold_cashout',{});
}
function rv13EventText(event){const c=rv13Currency(event.payout_cents||0);const detail=event.detail||{};
 if(event.kind==='start')return 'Gold Rush started! Choose a door to climb.';
 if(event.kind==='safe')return `SAFE! Floor ${event.floor} cleared · ${Number(event.multiplier).toFixed(3)}×. Continue or cash out.`;
 if(event.kind==='cashout'||event.kind==='finish')return `CASHED OUT ${c} · You finished on floor ${event.floor}.`;
 if(event.kind==='lose')return `${detail.result||'Round lost'} · No payout. You can play again.`;
 return `WIN! ${c} paid${event.multiplier?' · '+Number(event.multiplier).toFixed(2)+'×':''} · ${detail.result||'Nice play!'}`;
}
function rv13BetCents(){const value=Number(rv13Bet),cents=Math.round(value*100);if(!Number.isFinite(value)||!Number.isSafeInteger(cents)||cents<100||Math.abs(value*100-cents)>.001)throw Error('Enter a valid bet of at least $1.00.');if(cents>Number(rv13Data?.balance_cents||0))throw Error('Not enough virtual dollars.');return cents;}
function rv13Play(){if(rv13Busy)return;try{const bet=rv13BetCents();if(rv13Game==='gold-rush')return rv13Action('rv13_gold_start',{bet_cents:bet});
 const selection=rv13Options(rv13Game),data={game:rv13Game,bet_cents:bet};
 if(rv13Game==='rocket-run')data.target=Number(selection.target)||2;
 else if(rv13Game==='memory-match'){if(selection.first===null||selection.second===null){toast('Select two different cards first.');return;}data.first=selection.first;data.second=selection.second;}
 else data.choice=selection.choice;
 rv13Action('rv13_play',data);
 }catch(error){toast(error.message);}}
async function rv13Action(action,params){if(rv13Busy)return;rv13Busy=true;const game=rv13Game;
 const btn=$('rv13Play')||$('rv13Cashout');if(btn){btn.disabled=true;btn.textContent='REVEALING…';}const status=$('rv13Result');if(status)status.textContent='The result is being revealed…';
 try{const payload=await api(action,params),event=payload.event;if(!event)throw Error('No game outcome returned.');rv13Data=payload;
  if(state.view==='rv13'&&rv13Game===game)await rv13Animate(game,event);
  rv13Last={game,event};if(state.view==='rv13'&&rv13Game===game){rv13Draw();}
  if(typeof updateWalletBadge==='function')updateWalletBadge(payload.balance_cents);
  if(event.kind==='win'||['safe','cashout','finish'].includes(event.kind))soundCue('win');else if(event.kind==='lose')soundCue('lose');
 }catch(error){toast(error.message);try{rv13Data=await api('rv13_state');}catch{}if(state.view==='rv13'&&rv13Game===game)rv13Draw();}
 finally{rv13Busy=false;if(state.view==='rv13'&&rv13Game===game)rv13Draw();}}
async function rv13Animate(game,event){if(rv13Less())return;const stage=$('rv13Stage');if(!stage)return;
 const d=event.detail||{};const duration=game==='neon-derby'?2300:game==='rocket-run'?2100:game==='shell-shuffle'?1950:1400;
 if(game==='rocket-run'){
  const rocket=$('rv13Rocket'),value=$('rv13RocketValue');rocket?.animate([{transform:'translate(0,0) rotate(-15deg)'},{transform:'translate(140px,-95px) rotate(-28deg)'},{transform:'translate(360px,-230px) rotate(-35deg)'}],{duration,fill:'forwards',easing:'ease-in'});
  const start=performance.now();await new Promise(resolve=>{function frame(now){const progress=Math.min(1,(now-start)/duration);if(value?.isConnected)value.textContent=(1+Math.min(Number(d.crash||1),1000)*progress).toFixed(2)+'×';if(progress<1&&stage.isConnected)requestAnimationFrame(frame);else resolve();}requestAnimationFrame(frame);});
 }else if(game==='penalty-pro'){
  $('rv13Ball')?.animate([{transform:'translate(-50%,0) scale(1)'},{transform:`translate(calc(-50% + ${(Number(d.choice)-1)*150}px),-145px) scale(.4)`}],{duration,fill:'forwards',easing:'ease-in'});
  $('rv13Keeper')?.animate([{transform:'translateX(0)'},{transform:`translateX(${(Number(d.goalie)-1)*120}px) rotate(${(Number(d.goalie)-1)*25}deg)`}],{duration:duration*.7,fill:'forwards'});
  await rv13Pause(duration);
 }else if(game==='shell-shuffle'){
  const cups=[...stage.querySelectorAll('.rv13-cup')];for(const [idx,c] of cups.entries()){c.animate([{transform:'translateX(0) rotate(0deg)'},{transform:`translateX(${idx===0?115:idx===2?-115:0}px) rotate(8deg)`},{transform:'translateX(0) rotate(0deg)'}],{duration:1800,easing:'ease-in-out'});}await rv13Pause(duration);
 }else if(game==='treasure-vault'){
  const choice=stage.querySelectorAll('.rv13-chest')[Number(d.choice)];choice?.classList.add('opening');await rv13Pause(duration);
 }else if(game==='neon-derby'){
  const runners=[...stage.querySelectorAll('.rv13-racer')];const order=d.finish_order||[0,1,2,3];runners.forEach((h,i)=>{h.animate([{transform:'translateX(0)'},{transform:`translateX(${(i===Number(d.winning)?1:.75)*Math.max(350,stage.clientWidth-110)}px)`}],{duration:i===Number(d.winning)?1950:2250+(order.indexOf(i)*70),fill:'forwards',easing:'cubic-bezier(.22,.85,.4,1)'});});await rv13Pause(duration);
 }else if(game==='bullseye-darts'){$('rv13Dart')?.animate([{transform:'translate(0,0) rotate(22deg)',opacity:1},{transform:'translate(-210px,-100px) rotate(0deg)',opacity:1}],{duration:duration,fill:'forwards',easing:'ease-in'});await rv13Pause(duration);
 }else if(game==='deep-sea'){$('rv13Hook')?.animate([{height:'0'},{height:'130px'},{height:'30px'}],{duration,fill:'forwards'});$('rv13Fish')?.animate([{transform:'translateY(45px)',opacity:0},{transform:'translateY(-25px)',opacity:1}],{duration,fill:'forwards'});await rv13Pause(duration);
 }else if(game==='memory-match'){const cards=[...stage.querySelectorAll('.rv13-memory-card')];const p=[d.first,d.second];p.forEach((n,i)=>{const card=cards[n];card?.classList.add('revealed');card?.animate([{transform:'rotateY(0deg)'},{transform:'rotateY(180deg)'},{transform:'rotateY(0deg)'}],{duration:850,delay:150*i});const face=card?.querySelector('.rv13-memory-face');if(face)face.textContent=['◆','★','●','✿','✦','♥'][Number(d.cards?.[n])||0];});await rv13Pause(1100);
 }else if(game==='meteor-dodge'){const lanes=[...stage.querySelectorAll('.rv13-meteor-lane')];for(const n of d.danger||[])lanes[n]?.classList.add('impact');lanes[Number(d.choice)]?.classList.add('protected');await rv13Pause(duration);
 }else if(game==='gold-rush'){const door=stage.querySelectorAll('.rv13-gold-door')[Number(event.door)];door?.classList.add(event.kind==='lose'?'trap':'safe');await rv13Pause(950);
 }else await rv13Pause(duration);
}
window.rv13Open=async function(game){if(!RV13_GAMES[game])return;rv13Game=game;rv13Last=null;rv13SessionStarted=Date.now();
 state.view='rv13';state.room=null;state.replyTo=null;state.messageCache.clear();
 for(const id of ['gamesHome','hiloPanel','shopPanel','arcadePanel','leaderboardPanel','voiceLobby','slotPanel','messages','messageForm','typingLine','replyBar','searchResults'])$(id)?.classList.add('hidden');
 $('rv13Panel').classList.remove('hidden');window.scrollTo(0,0);$('rv13Panel').scrollTop=0;$('channelIcon').textContent='◈';$('channelTitle').textContent=RV13_GAMES[game].title;$('channelTopic').textContent='Voicey Originals · Virtual credits';
 $('gamesNav').classList.add('selected');$('shopNav').classList.remove('selected');$('leaderboardNav').classList.remove('selected');$('searchInput').classList.add('hidden');$('searchButton').classList.add('hidden');
 document.querySelector('.sidebar')?.classList.remove('open');rv13Recently=[game,...rv13Recently.filter(x=>x!==game)].slice(0,6);rv13Save();
 rv13Data=null;rv13Draw();updateRoomSelected();
 try{const res=await api('rv13_state');if(state.view==='rv13'&&game===rv13Game){rv13Data=res;rv13Draw();}}catch(e){toast(e.message);}
};
