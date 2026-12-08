'use strict';
const $ = id => document.getElementById(id);
const state = {
  user:null, csrf:window.RAZA_CSRF, rooms:[], voiceMembers:{}, memberDirectory:new Map(),
  room:null, view:'text', selectedVoice:null, last:0, messageCache:new Map(), replyTo:null, lastTyping:0,
  voiceRoom:null, voiceToken:null, stream:null, outboundStream:null, audioContext:null, micGain:null,
  peers:new Map(), peerNames:new Map(), soundMeters:new Map(), speaking:new Map(), meterTimer:null,
  muted:false, busy:false, lastActivity:null, lastActivityAt:0, voiceTickBusy:false,
  lastVoiceSyncAt:0, voiceJoinedAt:0, voiceSignalErrors:0, turnConfigured:false, lastRepair:new Map(),
  voiceSocket:null, voiceSocketReady:false, voiceSocketPeers:new Set(), voiceSocketReconnect:null,
  peerSettings:{}, ownMicLevel:100, sensitivity:75, audioBlocked:false, lastStatus:'', voiceWarnings:new Set(), knownVoicePeers:new Set(),
  roomUiSignature:'', memberUiSignature:'', screenStream:null, screenStreams:new Map(), watchingId:null, remoteSpeechAt:new Map(), lastDcSpeech:'', lastDcSpeechAt:0
};
const RTC_CONFIG={iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.relay.metered.ca:80'}],iceTransportPolicy:'all'};
// No Metered credential appears in static JS. An authenticated voice member
// receives the ICE array from Node.js only after joining a room.
const ARCADE_NAMES=new Set(['mines','dragon-tower','chicken-road','dice','coin-flip','roulette','slots','wheel','plinko','keno','blackjack','limbo','cases','inventory','trades']);
const RV_SLOT_NAMES=new Set(['thunder-temple','candy-cascade']);
const GAMES_CHANNEL_NAMES=new Set(['hi-lo','shop',...ARCADE_NAMES,...RV_SLOT_NAMES]);
const EMOJIS=['👍','❤️','😂','🔥','🎉','😮','😢'];
// Original synthesized interface cues. No copyrighted audio or external sound files.
const soundFX={ctx:null,gameEnabled:true};
try{soundFX.gameEnabled=localStorage.getItem('rv_hilo_sound')!=='off';}catch{}
function unlockCues(){
 try{
  const Constructor=window.AudioContext||window.webkitAudioContext;
  if(!Constructor)return null;
  if(!soundFX.ctx)soundFX.ctx=new Constructor();
  if(soundFX.ctx.state==='suspended')soundFX.ctx.resume().catch(()=>{});
  return soundFX.ctx;
 }catch{return null;}
}
function soundCue(name,group='game'){
 if(group==='game'&&!soundFX.gameEnabled)return;
 const ctx=unlockCues();if(!ctx||ctx.state==='closed')return;
 const patterns={
  deal:[[440,0,.055],[610,.070,.10]],
  skip:[[330,0,.045],[430,.05,.08]],
  win:[[470,0,.07],[630,.065,.09],[850,.14,.12]],
  lose:[[440,0,.09],[285,.11,.14]],
  cashout:[[550,0,.07],[700,.085,.09],[880,.18,.11],[1100,.28,.16]],
  refill:[[510,0,.075],[675,.10,.12],[900,.20,.18]],
  voicejoin:[[455,0,.11],[605,.125,.17]],
  voiceleave:[[540,0,.075],[360,.09,.12]]
 };
 const notes=patterns[name];if(!notes)return;
 // Ensure the short cues cannot clip the user's microphone or incoming audio.
 const total=group==='voice'?.044:.06;
 for(const [hz,delay,duration] of notes){
  try{
   const osc=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime+delay;
   osc.type=name==='lose'?'sine':'triangle';osc.frequency.setValueAtTime(hz,t);
   gain.gain.setValueAtTime(.0001,t);
   gain.gain.exponentialRampToValueAtTime(total,t+.012);
   gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
   osc.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+duration+.025);
  }catch{}
 }
}
document.addEventListener('pointerdown',()=>{if(soundFX.ctx?.state==='suspended')soundFX.ctx.resume().catch(()=>{});},{passive:true});

function el(tag,cls='',text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;}
function toast(message){const n=$('toast');n.textContent=message;n.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>n.style.display='none',4500);}
async function api(name,data=null,query={}){
  const opt={credentials:'same-origin',cache:'no-store'};
  if(data!==null){opt.method='POST';opt.headers={'Content-Type':'application/json','X-CSRF-Token':state.csrf};opt.body=JSON.stringify(data);}
  const res=await fetch('index.php?'+new URLSearchParams({api:name,...query}),opt);
  let result;try{result=await res.json();}catch{throw Error('Invalid server response. Check Render logs.');}
  if(!res.ok||!result.ok)throw Error(result.error||'Request failed');return result;
}
function authVisible(show){
 $('auth').classList.toggle('hidden',!show);
 $('app').classList.toggle('hidden',show);
 document.body.classList.remove('rv-booting');
 document.getElementById('rvBootScreen')?.classList.add('rv-boot-done');
}
function rememberLastView(kind,id){
 try{sessionStorage.setItem('rv_last_view',JSON.stringify({kind,id:Number(id)||0}));}catch{}
}
function readLastView(){try{return JSON.parse(sessionStorage.getItem('rv_last_view')||'null');}catch{return null;}}

// Fast, authenticated voice signaling through Node.js, with HTTP fallback when
// the WebSocket is temporarily unavailable. Media uses WebRTC, never raw PCM.
async function voiceFast(action, params, method='GET'){
 const request={credentials:'same-origin',cache:'no-store'};
 let url='voice_fast.php?api='+encodeURIComponent(action);
 if(method==='POST'){
  request.method='POST';request.headers={'Content-Type':'application/json','X-CSRF-Token':state.csrf};
  request.body=JSON.stringify(params);
 }else url+='&'+new URLSearchParams(params);
 // A stalled hosting request should not hold up WebRTC negotiation forever.
 const controller=new AbortController();request.signal=controller.signal;
 const timeout=setTimeout(()=>controller.abort(),7000);
 let response;
 try{response=await fetch(url,request);}catch(error){throw Error(error.name==='AbortError'?'Voice signaling timed out':error.message);}
 finally{clearTimeout(timeout);}
 let result;
 try{result=await response.json();}catch{throw Error('Voice signaling server returned invalid JSON. Check Render logs.');}
 if(!response.ok||!result.ok)throw Error(result.error||'Voice signaling error');
 return result;
}
function voiceConnected(peer){return peer.pc.connectionState==='connected'||['connected','completed'].includes(peer.pc.iceConnectionState);}
function voiceSyncInterval(){
 if(!state.voiceRoom)return 1500;
 if(state.voiceSocketReady)return 3300; // WebSocket delivers signaling; Node HTTP sync maintains presence
 const peers=[...state.peers.values()];
 if(peers.length && peers.every(voiceConnected))return 950;
 return Date.now()-state.voiceJoinedAt<15000?280:620;
}
function nameOf(user){return user?.username||'Unknown member';}
const NAME_STYLES=new Set(['style_ruby','style_ocean','style_mint','style_pink','style_gold','style_ice','style_fire','style_rainbow','style_aurora','style_galaxy','style_glitch','style_lightning','style_sunset','style_neonpulse','style_hologram','style_void','style_stardust','style_phoenix']);
const BADGE_ICONS={badge_star:'★',badge_moon:'☾',badge_heart:'♥',badge_bolt:'⚡',badge_flame:'🔥',badge_crown:'👑',badge_diamond:'💎',badge_wings:'🪽',badge_dragon:'🐉',badge_comet:'☄️',badge_controller:'🎮',badge_ghost:'👻',badge_samurai:'⚔️',badge_planet:'🪐',badge_phoenix:'🦅',badge_infinity:'♾️'};
function nameDecor(node,person){
 if(!node)return node;
 const info=person?.style?person:state.memberDirectory.get(Number(person?.id))||person||{};
 for(const cls of [...node.classList])if(cls.startsWith('cosmetic-style-'))node.classList.remove(cls);
 node.classList.add('cosmetic-name');
 if(NAME_STYLES.has(info.style))node.classList.add('cosmetic-style-'+info.style.slice(6));
 node.querySelectorAll(':scope > .cosmetic-badge').forEach(n=>n.remove());
 const badge=BADGE_ICONS[info.badge];
 if(badge){const n=el('span','cosmetic-badge',badge);n.setAttribute('aria-label','Profile badge');node.append(n);}
 return node;
}
function applyMyCosmetics(){
 if(!state.user)return;
 nameDecor($('myName'),state.user);$('shopPreviewName').textContent=nameOf(state.user);nameDecor($('shopPreviewName'),state.user);
 $('shopPreviewAvatar').textContent=nameOf(state.user)[0].toUpperCase();
}

function getSetting(id){return state.peerSettings[String(id)]||{muted:false,volume:100};}
function savePeerSettings(){try{localStorage.setItem('voicey_peer_settings',JSON.stringify(state.peerSettings));localStorage.setItem('voicey_mic_level',String(state.ownMicLevel));localStorage.setItem('voicey_mic_sensitivity',String(state.sensitivity));}catch{}}
function loadPeerSettings(){
  try{
    const v=JSON.parse(localStorage.getItem('voicey_peer_settings')||'{}');
    if(v&&typeof v==='object'&&!Array.isArray(v))state.peerSettings=v;
    // Old versions did Number(null) === 0 here, silently muting EVERY new user.
    // Repair missing settings and existing accidental zeroes once. From then on,
    // an intentionally chosen 0% input level remains supported.
    let savedLevel=localStorage.getItem('voicey_mic_level');
    if(localStorage.getItem('voicey_mic_gain_fix_1')!=='done'){
      if(savedLevel===null||savedLevel==='0'){
        savedLevel='100';localStorage.setItem('voicey_mic_level','100');
      }
      localStorage.setItem('voicey_mic_gain_fix_1','done');
    }
    if(savedLevel!==null){
      const level=Number(savedLevel);
      if(Number.isFinite(level)&&level>=0&&level<=200)state.ownMicLevel=level;
    }
    const sensitivityText=localStorage.getItem('voicey_mic_sensitivity');
    if(sensitivityText!==null){
      const sensitivity=Number(sensitivityText);
      if(Number.isFinite(sensitivity)&&sensitivity>=0&&sensitivity<=100)state.sensitivity=sensitivity;
    }
  }catch(err){console.warn('Audio preferences unavailable:',err);}
}
function isVoiceMember(id){return Object.values(state.voiceMembers).some(m=>m.some(p=>Number(p.id)===Number(id)));}
function getVoiceMember(id){for(const group of Object.values(state.voiceMembers)){const match=group.find(u=>Number(u.id)===Number(id));if(match)return match;}return null;}
function micSvg(){const wrap=el('span','participant-mic');wrap.innerHTML='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg>';return wrap;}
function useContextMenu(node,member){node.classList.add('user-menu-target');node.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();openUserMenu(member,e.clientX,e.clientY);});node.addEventListener('click',e=>{e.stopPropagation();openUserMenu(member,e.clientX,e.clientY);});node.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();const r=node.getBoundingClientRect();openUserMenu(member,r.left+20,r.top+24);}});}
function userRow(member,cls='channel-member participant'){
  const row=el('div',cls);row.dataset.userId=String(member.id);row.tabIndex=0;row.title=`Right-click ${nameOf(member)} for user controls`;
  const avatar=el('span','member-avatar',nameOf(member)[0].toUpperCase());const label=nameDecor(el('span','participant-name',nameOf(member)),member);const mic=micSvg();
  row.append(avatar,label,mic);if(member.sharing)row.append(el('span','live-user-badge','LIVE'));useContextMenu(row,member);return row;
}
function paintSpeaking(){
  if(!state.user)return;
  for(const node of document.querySelectorAll('[data-user-id]')){
    const id=Number(node.dataset.userId), member=getVoiceMember(id);
    const live=(state.remoteSpeechAt.get(id)&&Date.now()-state.remoteSpeechAt.get(id)<2500)?Boolean(state.speaking.get(id)):(state.speaking.has(id)?state.speaking.get(id):Boolean(member?.speaking));
    const active=Boolean(member&&live&&!member.muted) || (id===Number(state.user.id)&&state.voiceRoom!==null&&Boolean(state.speaking.get(id))&&!state.muted);
    const streaming=Boolean(member?.sharing)||(id===Number(state.user.id)&&Boolean(state.screenStream));
    node.querySelectorAll(':scope > .live-user-badge').forEach(b=>b.classList.toggle('hidden',!streaming));
    node.classList.toggle('speaking',active);
    node.classList.toggle('server-muted',Boolean(member?.muted)||(id===Number(state.user.id)&&state.muted));
    node.classList.toggle('muted-for-me',id!==Number(state.user.id)&&Boolean(getSetting(id).muted));
    const mic=node.querySelector('.participant-mic');if(mic)mic.title=member?.muted?'Microphone muted':active?'Speaking':'Microphone connected';
  }
  const own=state.voiceRoom!==null&&Boolean(state.speaking.get(Number(state.user.id)))&&!state.muted;
  $('myLiveBadge').classList.toggle('hidden',!Boolean(state.screenStream));
  $('myMicIndicator').classList.toggle('speaking',own);
  $('myMicIndicator').classList.toggle('muted',state.muted||!state.voiceRoom);
  $('myMicIndicator').title=state.muted?'Unmute microphone':own?'Speaking':state.voiceRoom?'Mute microphone':'Join a voice channel first';
  $('myName').classList.toggle('name-speaking',own);
  $('myMicIndicator').textContent=state.muted?'⌁':'🎙';
  const join=$('voiceJoinButton');
  if(state.view==='voice'){
    join.textContent=state.busy?'Connecting…':state.voiceRoom===state.selectedVoice?'Connected — Disconnect':'Join Voice';
    join.disabled=state.busy;
    join.classList.toggle('connected',state.voiceRoom===state.selectedVoice);
  }
}
function renderLobbyMembers(){
  const host=$('voiceLobbyMembers');host.replaceChildren();
  if(state.view!=='voice')return;
  const peers=state.voiceMembers[state.selectedVoice]||[];
  host.append(el('div','lobby-subtitle',`${peers.length} / 20 MEMBERS IN VOICE`));
  if(!peers.length)host.append(el('p','lobby-empty','No one has joined yet.'));
  for(const peer of peers)host.append(userRow(peer,'lobby-member participant'));
  renderScreenShareList();paintSpeaking();
}
async function loadRooms(){
  const res=await api('rooms');state.rooms=res.rooms;state.voiceMembers=res.voice_members||{};
  // Most room polls only update speaking flags. Never destroy/recreate usernames
  // on every poll: it resets CSS animations and causes visible speaking lag.
  const signature=JSON.stringify({rooms:state.rooms,people:Object.entries(state.voiceMembers).map(([k,m])=>[k,m.map(u=>[u.id,u.username,u.style,u.badge,u.muted,u.sharing])]),view:state.view,room:state.room,voice:state.selectedVoice,connected:state.voiceRoom});
  if(signature===state.roomUiSignature){renderScreenShareList();paintSpeaking();return;}
  state.roomUiSignature=signature;
  for(const kind of ['text','voice']){
    const target=$(kind+'Rooms');target.replaceChildren();
    for(const room of state.rooms.filter(r=>r.kind===kind&&(kind==='voice'||!GAMES_CHANNEL_NAMES.has(r.name)))){
      const group=el('div',kind==='voice'?'voice-channel-group':'text-channel-group');
      const btn=el('button','channel '+(kind==='voice'?'voice-channel':'text-channel'));
      btn.type='button';
      if(kind==='text')btn.append(el('span','symbol','#'));
      btn.append(el('span','channel-name',room.name));
      if((kind==='text'&&(state.view==='text'||state.view==='shop'||state.view==='arcade'||state.view==='slot')&&Number(state.room)===Number(room.id))||(kind==='voice'&&state.view==='voice'&&Number(state.selectedVoice)===Number(room.id)))btn.classList.add('active');
      if(kind==='voice'&&Number(state.voiceRoom)===Number(room.id))btn.classList.add('connected-room');
      btn.title=kind==='voice'?'Click to join this voice channel.':'Open text channel';
      btn.onclick=()=>{document.querySelector('.sidebar').classList.remove('open');if(kind==='text')selectRoom(Number(room.id));else { selectVoiceRoom(Number(room.id)); if(state.voiceRoom!==Number(room.id))joinVoice(Number(room.id)); }};
      btn.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();openChannelMenu(room,e.clientX,e.clientY);});
      group.append(btn);
      if(kind==='voice'){
        const list=el('div','channel-members');list.dataset.room=String(room.id);
        for(const member of state.voiceMembers[room.id]||[])list.append(userRow(member));
        group.append(list);
      }
      target.append(group);
    }
  }
  renderLobbyMembers();paintSpeaking();
}
function updateRoomSelected(){loadRooms().catch(e=>console.warn('Rooms:',e));}
function selectVoiceRoom(id){
  const r=state.rooms.find(r=>r.kind==='voice'&&Number(r.id)===id);if(!r)return;
  state.view='voice';state.selectedVoice=id;rememberLastView('voice',id);
  $('channelIcon').textContent='';$('channelTitle').textContent=r.name;$('channelTopic').textContent='Voice channel';
  $('rv13Panel').classList.add('hidden');$('gamesHome').classList.add('hidden');$('hiloPanel').classList.add('hidden');$('shopPanel').classList.add('hidden');$('arcadePanel').classList.add('hidden');$('messages').classList.add('hidden');$('messageForm').classList.add('hidden');$('typingLine').classList.add('hidden');$('replyBar').classList.add('hidden');
  $('leaderboardPanel').classList.add('hidden');$('slotPanel').classList.add('hidden');
  $('voiceLobby').classList.remove('hidden');$('voiceLobbyTitle').textContent=r.name;
  $('voiceLobbyDescription').textContent='Selecting another voice channel connects automatically. Microphone access will be requested if needed.';
  $('searchInput').classList.add('hidden');$('searchButton').classList.add('hidden');$('searchResults').classList.add('hidden');
  $('gamesNav').classList.remove('selected');$('shopNav').classList.remove('selected');$('leaderboardNav').classList.remove('selected');
  renderLobbyMembers();paintSpeaking();updateRoomSelected();
}
const RV_GAMES=[
 ['rocket-run','🚀','Rocket Run','Set an auto-exit target before the rocket crashes.','rocket'],
 ['penalty-pro','⚽','Penalty Shootout','Aim for a corner and outsmart the goalkeeper.','penalty'],
 ['shell-shuffle','🔮','Shell Shuffle','Track the pearl beneath three spinning cups.','shell'],
 ['treasure-vault','💰','Treasure Vault','Choose a chest to uncover a random prize.','treasure'],
 ['neon-derby','🏇','Neon Derby','Pick one racer and watch four horses charge.','derby'],
 ['bullseye-darts','🎯','Bullseye Darts','Choose your dart risk and aim for the board.','darts'],
 ['deep-sea','🐠','Deep Sea Fishing','Cast into the reef, bay or deep sea.','sea'],
 ['memory-match','🃏','Memory Match','Choose two hidden cards to find a matching pair.','memory'],
 ['meteor-dodge','☄️','Meteor Dodge','Choose a safe shield lane in an asteroid storm.','meteor'],
 ['gold-rush','⛏','Gold Rush','Climb eight mine floors, then cash out before a trap.','gold'],
 ['thunder-temple','⚡','Thunder Temple','Lightning orbs and cascading reel wins.','thunder'],
 ['candy-cascade','🍬','Candy Cascade','Sweet matching clusters and tumbles.','candy'],
 ['hi-lo','🃏','Hi-Lo','Higher, lower or equal. Infinite rounds.','card'],
 ['mines','💎','Mines','Find gems. Dodge the mines.','gem'],
 ['roulette','🎡','Roulette','European wheel and live ball physics.','roulette'],
 ['plinko','🔵','Plinko','Drop a bouncing ball through 12 rows.','plinko'],
 ['blackjack','♠','Blackjack','Hit, stand and double down.','blackjack'],
 ['keno','🔢','Keno','Pick 5 lucky numbers out of 40.','keno'],
 ['limbo','🚀','Limbo','Target a multiplier. Take your shot.','limbo'],
 ['dragon-tower','🐉','Dragon Tower','Climb floors, avoid hidden traps.','dragon'],
 ['chicken-road','🐥','Chicken Crossing','Jump across traffic and cash out.','chicken'],
 ['dice','🎲','Dice','Roll over or under 50.','dice'],
 ['coin-flip','🪙','Coin Flip','Pick heads or tails.','coin'],
 ['slots','🎰','Slots','Animated triple reels.','slots'],
 ['wheel','🌟','Prize Wheel','Spin the virtual prize wheel.','wheel']
];
const RV_COLLECTIBLES=[['cases','🎁','Case Opener','$100 CS2-themed drops.','cases'],['inventory','🎒','My Inventory','View and sell collected skins.','inventory'],['trades','🤝','Skin Trading','Trade items with other members.','trades']];
function renderGamesHome(){
 const draw=(id,entries)=>{const host=$(id);host.replaceChildren();for(const [game,emoji,name,desc,kind] of entries){
  const b=el('button','games-card games-card-'+kind);b.type='button';const art=el('div','games-card-art');const img=el('img','games-card-image');img.src='media/games/'+game+'.webp';img.alt=name+' banner';img.loading='lazy';art.append(img);b.append(art,el('div','games-card-info'));
  b.querySelector('.games-card-info').append(el('b','',name),el('p','',desc),el('span','games-card-action','PLAY NOW ↗'));b.onclick=()=>openGameView(game);host.append(b);
 }};
 draw('gamesGrid',RV_GAMES);draw('gamesCollectibles',RV_COLLECTIBLES);window.rv13EnhanceHub?.();
}
function openGamesHome(){
 state.view='games';state.room=null;state.last=0;state.messageCache.clear();state.replyTo=null;
 $('channelIcon').textContent='◈';$('channelTitle').textContent='Games';$('channelTopic').textContent='Voicey Arcade · Virtual credits';
 for(const id of ['voiceLobby','hiloPanel','shopPanel','arcadePanel','leaderboardPanel','slotPanel','rv13Panel','messages','messageForm','typingLine','replyBar','searchResults'])$(id).classList.add('hidden');
 $('gamesHome').classList.remove('hidden');window.scrollTo(0,0);$('gamesHome').scrollTop=0;$('searchInput').classList.add('hidden');$('searchButton').classList.add('hidden');
 $('gamesNav').classList.add('selected');$('leaderboardNav').classList.remove('selected');$('shopNav').classList.remove('selected');document.querySelector('.sidebar').classList.remove('open');renderGamesHome();updateRoomSelected();
 api('arcade_state').then(r=>{$('gamesBalance').textContent=hiloMoney(r.balance_cents);updateWalletBadge(r.balance_cents);}).catch(()=>{});
}

// Hall of Fame: top ten wallets as reported by the database, never calculated by client.
async function refreshLeaderboard(){
 const r=await api('leaderboard');if(state.view!=='leaderboard')return;
 const podium=$('leaderboardPodium'),list=$('leaderboardList');podium.replaceChildren();list.replaceChildren();
 const leaders=r.leaders||[];
 for(const player of leaders.slice(0,3)){
  const item=el('div','lb-podium-member lb-podium-'+player.rank);
  const medal=el('div','lb-medal',['','♛','◆','✦'][player.rank]||'✦');
  const av=el('div','lb-avatar',nameOf(player)[0]?.toUpperCase()||'?');
  const name=nameDecor(el('div','lb-player-name',nameOf(player)),player);
  item.append(medal,av,name,el('strong','lb-winnings',hiloMoney(player.balance_cents)),el('span','lb-rank','#'+player.rank));
  podium.append(item);
 }
 for(const player of leaders){
  const row=el('div','lb-row'+(Number(player.id)===Number(state.user?.id)?' is-me':''));
  const rank=el('span','lb-row-rank',String(player.rank).padStart(2,'0'));
  const badge=el('span','lb-row-avatar',nameOf(player)[0]?.toUpperCase()||'?');
  const name=nameDecor(el('b','lb-row-name',nameOf(player)),player);
  row.append(rank,badge,name,el('strong','lb-row-amount',hiloMoney(player.balance_cents)));list.append(row);
 }
 if(!leaders.length)list.append(el('p','lb-empty','No members yet.'));
}
function openLeaderboard(){
 state.view='leaderboard';state.room=null;state.messageCache.clear();
 $('channelIcon').textContent='♛';$('channelTitle').textContent='Leaderboard';$('channelTopic').textContent='Top 10 virtual balances';
 for(const id of ['gamesHome','slotPanel','rv13Panel','voiceLobby','hiloPanel','shopPanel','arcadePanel','messages','messageForm','typingLine','replyBar','searchResults'])$(id).classList.add('hidden');
 $('leaderboardPanel').classList.remove('hidden');$('searchInput').classList.add('hidden');$('searchButton').classList.add('hidden');
 $('leaderboardNav').classList.add('selected');$('shopNav').classList.remove('selected');$('gamesNav').classList.remove('selected');
 document.querySelector('.sidebar').classList.remove('open');updateRoomSelected();
 refreshLeaderboard().catch(e=>toast(e.message));
}
// Users can administer channels they created; Son can administer all custom channels.
const RESERVED_ROOM_NAMES=new Set(['general','gaming','hi-lo','shop','mines','dragon-tower','chicken-road','dice','coin-flip','roulette','slots','wheel','plinko','keno','blackjack','limbo','cases','inventory','trades','thunder-temple','candy-cascade']);
function closeChannelMenu(){$('channelContextMenu').classList.add('hidden');}
function openChannelMenu(room,x,y){
 closeUserMenu();const menu=$('channelContextMenu');menu.replaceChildren();
 menu.append(el('div','user-menu-name',(room.kind==='text'?'# ':'◉ ')+room.name));
 const canEdit=!RESERVED_ROOM_NAMES.has(room.name.toLowerCase())&&(state.user?.is_admin||Number(room.created_by)===Number(state.user?.id));
 if(!canEdit){menu.append(el('div','user-menu-hint','Only a channel creator or Son can manage custom channels.'));}
 else{
  const rename=makeMenuButton('✎ Rename Channel',async()=>{closeChannelMenu();
   const value=prompt('Rename '+room.name+' to:',room.name);if(value===null||value.trim()===room.name)return;
   await api('manage_channel',{room:Number(room.id),operation:'rename',name:value.trim()});
   state.roomUiSignature='';await loadRooms();if(state.view==='voice'&&Number(state.selectedVoice)===Number(room.id))selectVoiceRoom(Number(room.id));
   if(state.room===Number(room.id)&&state.view==='text'){$('channelTitle').textContent=value.trim();$('messageInput').placeholder='Message #'+value.trim();}
   toast('Channel renamed successfully.');
  });
  const del=makeMenuButton('🗑 Delete Channel',async()=>{closeChannelMenu();
   if(!confirm('Permanently delete '+room.name+' and ALL its messages? This cannot be undone.'))return;
   await api('manage_channel',{room:Number(room.id),operation:'delete'});const selected=Number(state.room)===Number(room.id)||Number(state.selectedVoice)===Number(room.id);
   state.roomUiSignature='';if(selected){state.room=null;state.selectedVoice=null;openGamesHome();}await loadRooms();toast('Channel deleted.');
  },false,'danger');
  menu.append(rename,del);
 }
 const width=240;menu.style.left=Math.max(8,Math.min(x,innerWidth-width-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-180))+'px';menu.classList.remove('hidden');
}
// Original 6-column slot games; the PHP response settles all wins and credit changes.
let slotGame='thunder-temple',slotBusy=false,slotWallet=100000;
const SLOT_ICONS={bolt:'ϟ',orb:'◈',crown:'♛',ring:'◎',gem:'◆',flame:'✦',berry:'●',star:'★',lemon:'⬡',heart:'♥',candy:'✿'};
function slotPaint(stage,animate=true){
 const holder=$('slotReels');holder.replaceChildren();
 const grid=stage?.grid||Array.from({length:30},()=>Object.keys(SLOT_ICONS)[Math.floor(Math.random()*11)]);
 const winners=new Set(stage?.winning_cells||[]);
 grid.forEach((name,i)=>{const cell=el('div','slot-icon slot-icon-'+name,SLOT_ICONS[name]||'◆');cell.style.setProperty('--delay',(i%6*.035+Math.floor(i/6)*.055)+'s');if(animate)cell.classList.add('slot-drop');if(winners.has(i))cell.classList.add('slot-match');holder.append(cell);});
}
function openSlotGame(game){
 slotGame=game;$('slotHero').classList.toggle('slot-hero-candy',game==='candy-cascade');
 $('slotTitle').textContent=game==='thunder-temple'?'Thunder Temple':'Candy Cascade';
 $('slotDescription').textContent=game==='thunder-temple'?'Lightning symbols, multiplier orbs and golden cascade wins.':'A colorful candy world with matching clusters and sweet tumbles.';
 $('slotStatus').textContent='Choose your wager and spin.';$('slotReward').textContent='✦ Ready to play ✦';slotPaint(null,false);
 api('wallet').then(r=>{slotWallet=Number(r.balance_cents||0);$('slotBalance').textContent='Balance: '+hiloMoney(slotWallet);updateWalletBadge(slotWallet);}).catch(e=>toast(e.message));
}
const rvSleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function spinSlot(){
 if(slotBusy||state.view!=='slot')return;
 const amount=Math.round(Number($('slotBet').value)*100);
 if(!Number.isSafeInteger(amount)||amount<100||amount>slotWallet)return toast('Enter a bet of at least $1 within your available virtual balance.');
 slotBusy=true;$('slotSpin').disabled=true;$('slotReward').textContent='✦ Spinning…';$('slotStatus').textContent='Reels spinning · Server selecting symbols…';
 try{
  const result=await api('slot_spin',{game:slotGame,bet_cents:amount});
  for(let i=0;i<result.stages.length;i++){
   if(state.view!=='slot')break;
   const step=result.stages[i];slotPaint(step,true);soundCue('deal');
   $('slotStatus').textContent='Cascade '+(i+1)+' · '+(step.hits?.length?step.hits.map(h=>`${h.count} ${h.symbol} = ${h.multiplier}×`).join(' · '):'No matching cluster');
   if(step.awarded_cents>0)soundCue('win');await rvSleep(1050);
  }
  slotWallet=Number(result.balance_cents||0);$('slotBalance').textContent='Balance: '+hiloMoney(slotWallet);updateWalletBadge(slotWallet);
  $('slotReward').textContent=result.payout_cents?`Payout ${hiloMoney(result.payout_cents)} · ${result.multiplier}×`:'No win this round';
  $('slotReward').classList.toggle('slot-bigwin',result.payout_cents>amount);
  if(result.payout_cents>amount)soundCue('cashout');else if(!result.payout_cents)soundCue('lose');
 }catch(e){toast('Slot spin: '+e.message);$('slotStatus').textContent=e.message;}
 finally{slotBusy=false;$('slotSpin').disabled=false;}
}
$('slotSpin').onclick=spinSlot;
$('slotHalf').onclick=()=>{$('slotBet').value=Math.max(1,Math.floor(Number($('slotBet').value)*50)/100).toFixed(2);};
$('slotDouble').onclick=()=>{$('slotBet').value=Math.min(slotWallet/100,Number($('slotBet').value)*2).toFixed(2);};
$('slotMax').onclick=()=>{$('slotBet').value=(slotWallet/100).toFixed(2);};
function openGameView(name){
 if(window.rv13Games?.includes(name)){window.rv13Open(name);return;}
 const r=state.rooms.find(x=>x.kind==='text'&&x.name===name);
 if(!r)return toast('Game unavailable. Please refresh Voicey.');
 selectRoom(Number(r.id));
}
function welcome(room){const box=el('div','welcome');box.append(el('div','welcome-symbol','#'),el('h2','',`Welcome to #${room.name}`),el('div','','This is the beginning of the conversation.'));return box;}
async function selectRoom(id){
  const r=state.rooms.find(r=>Number(r.id)===id&&r.kind==='text');if(!r)return;
  const changed=state.room!==id;const isShop=r.name==='shop',isArcade=ARCADE_NAMES.has(r.name),isSlot=RV_SLOT_NAMES.has(r.name);state.room=id;rememberLastView('text',id);state.view=isSlot?'slot':(isArcade?'arcade':(isShop?'shop':'text'));if(changed){state.last=0;state.messageCache.clear();$('messages').replaceChildren(welcome(r));}
  $('rv13Panel').classList.add('hidden');$('voiceLobby').classList.add('hidden');$('gamesHome').classList.add('hidden');$('leaderboardPanel').classList.add('hidden');$('slotPanel').classList.toggle('hidden',!isSlot);$('shopPanel').classList.toggle('hidden',!isShop);$('arcadePanel').classList.toggle('hidden',!isArcade);$('hiloPanel').classList.toggle('hidden',isShop||isArcade||isSlot||r.name!=='hi-lo');$('messages').classList.toggle('hidden',isShop||isArcade||isSlot||r.name==='hi-lo');$('messageForm').classList.toggle('hidden',isShop||isArcade||isSlot||r.name==='hi-lo');$('typingLine').classList.toggle('hidden',isShop||isArcade||isSlot||r.name==='hi-lo');
  const gamePage=isArcade||isSlot||r.name==='hi-lo';$('channelIcon').textContent=gamePage?'◈':'#';$('channelTitle').textContent=gamePage?r.name.split('-').map(part=>part[0].toUpperCase()+part.slice(1)).join(' '):r.name;$('channelTopic').textContent=gamePage?'Games · Virtual credits':'Text channel';$('messageInput').placeholder='Message #'+r.name;
  $('searchInput').classList.toggle('hidden',isShop||isArcade||isSlot);$('searchButton').classList.toggle('hidden',isShop||isArcade||isSlot);$('searchResults').classList.add('hidden');
  $('gamesNav').classList.toggle('selected',r.name==='hi-lo'||isArcade||isSlot);$('shopNav').classList.toggle('selected',isShop);$('leaderboardNav').classList.remove('selected');updateRoomSelected();if(isShop)refreshShop().catch(e=>toast(e.message));if(r.name==='hi-lo')refreshHilo().catch(e=>toast(e.message));if(isArcade)openArcade(r.name).catch(e=>toast(e.message));if(isSlot)openSlotGame(r.name);if(changed&&!isShop&&!isArcade&&!isSlot&&r.name!=='hi-lo')await pollMessages();
}
function renderMessage(m){
  state.messageCache.set(Number(m.id),m);
  const item=el('div','message');item.dataset.messageId=String(m.id);
  const user={id:Number(m.user_id),username:m.username,style:m.style,badge:m.badge};const avatar=el('div','avatar',m.username[0]?.toUpperCase()||'?');avatar.tabIndex=0;useContextMenu(avatar,user);
  const body=el('div','message-body');const head=el('div','head');const author=nameDecor(el('b','',m.username),user);author.tabIndex=0;useContextMenu(author,user);
  const date=new Date(Number(m.created_at)*1000);head.append(author);if(getVoiceMember(Number(m.user_id))?.sharing)head.append(el('span','live-user-badge','LIVE'));head.append(el('time','',date.toLocaleString([], {hour:'2-digit',minute:'2-digit'})+(m.edited_at?' (edited)':'')));body.append(head);
  if(m.reply_to){const reply=el('button','reply-quote','↳ '+(m.reply_user||'Deleted')+': '+(m.reply_body||'Message deleted').slice(0,100));reply.onclick=()=>{const node=$('messages').querySelector(`[data-message-id="${Number(m.reply_to)}"]`);if(node){node.scrollIntoView({block:'center',behavior:'smooth'});node.classList.add('flash');setTimeout(()=>node.classList.remove('flash'),1400);}};body.append(reply);}
  if(m.body)body.append(el('div','content',m.body));
  if(Number(m.file_id)>0){const file=el('a','chat-file-attachment');file.href='index.php?api=chat_file&id='+Number(m.file_id);file.download=m.file_name||'attachment';const fileIcon=el('span','chat-file-icon',Number(m.file_preview)?'▣':'▤');const details=el('span','chat-file-details');details.append(el('b','',m.file_name||'Attachment'),el('small','',((Number(m.file_size)||0)/1048576).toFixed(2)+' MB · Download'));file.append(fileIcon,details,el('span','chat-file-arrow','↓'));body.append(file);if(Number(m.file_preview)){const preview=el('img','chat-upload-image');preview.loading='lazy';preview.alt=m.file_name||'Attached image';preview.src='index.php?api=chat_file&id='+Number(m.file_id)+'&preview=1';preview.onclick=()=>{$('chatImageModalImg').src=preview.src;$('chatImageModal').classList.remove('hidden');};body.append(preview);}}
  if(Number(m.image_id)>0){const im=el('img','chat-upload-image');im.src='index.php?api=chat_image&id='+Number(m.image_id);im.alt='Image shared by '+m.username;im.loading='lazy';im.decoding='async';im.referrerPolicy='no-referrer';im.onclick=()=>{$('chatImageModalImg').src=im.src;$('chatImageModal').classList.remove('hidden');};body.append(im);}
  const reactRow=el('div','reactions');const counts=new Map();for(const r of m.reactions||[]){if(!counts.has(r.emoji))counts.set(r.emoji,{count:0,mine:false});const v=counts.get(r.emoji);v.count++;if(Number(r.id)===Number(state.user.id))v.mine=true;}
  for(const [emoji,v] of counts){const button=el('button','reaction'+(v.mine?' mine':''),emoji+' '+v.count);button.onclick=async()=>{try{await api('react',{id:m.id,emoji});await refreshMessages();}catch(e){toast(e.message);}};reactRow.append(button);}body.append(reactRow);
  const actions=el('div','message-actions');const replyBtn=el('button','','↩');replyBtn.title='Reply';replyBtn.onclick=()=>{state.replyTo=Number(m.id);$('replyBar').classList.remove('hidden');$('replyText').textContent=`Replying to ${m.username}: ${m.body.slice(0,80)}`;$('messageInput').focus();};actions.append(replyBtn);
  const emojiBtn=el('button','','☺');emojiBtn.title='Add reaction';emojiBtn.onclick=()=>openEmojiPicker(m.id);actions.append(emojiBtn);
  if(Number(m.user_id)===Number(state.user.id)){
    const edit=el('button','','✎');edit.title='Edit message';edit.onclick=async()=>{const next=prompt('Edit your message',m.body);if(next===null||next===m.body)return;try{await api('edit_message',{id:m.id,body:next});await refreshMessages();}catch(e){toast(e.message);}};actions.append(edit);
    const del=el('button','','🗑');del.title='Delete message';del.onclick=async()=>{if(!confirm('Delete this message?'))return;try{await api('delete_message',{id:m.id});await refreshMessages();}catch(e){toast(e.message);}};actions.append(del);
  }
  item.append(avatar,body,actions);$('messages').append(item);
}
async function pollMessages(){const room=state.room;if(!room||state.view!=='text')return;const res=await api('messages',null,{room,after:state.last});if(room!==state.room||state.view!=='text')return;const panel=$('messages');const bottom=panel.scrollHeight-panel.scrollTop-panel.clientHeight<140;for(const m of res.messages){state.last=Math.max(state.last,Number(m.id));renderMessage(m);}if(bottom)panel.scrollTop=panel.scrollHeight;}
async function refreshMessages(){const room=state.room;if(!room||state.view!=='text')return;const res=await api('messages',null,{room,after:0});if(room!==state.room||state.view!=='text')return;const panel=$('messages');const bottom=panel.scrollHeight-panel.scrollTop-panel.clientHeight<140,top=panel.scrollTop;panel.replaceChildren(welcome(state.rooms.find(r=>Number(r.id)===room)||{name:'chat'}));state.last=0;state.messageCache.clear();for(const m of res.messages){state.last=Math.max(state.last,Number(m.id));renderMessage(m);}panel.scrollTop=bottom?panel.scrollHeight:top;}
async function loadMembers(){
  if(!state.user)return;try{
    const r=await api('members');state.memberDirectory=new Map(r.members.map(m=>[Number(m.id),m]));
    const signature=JSON.stringify(r.members.map(m=>[m.id,m.username,m.room_id,m.style,m.badge,Boolean(getVoiceMember(Number(m.id))?.sharing)]));
    if(signature===state.memberUiSignature){paintSpeaking();return;}
    state.memberUiSignature=signature;
    const list=$('memberList');list.replaceChildren();const voice=r.members.filter(m=>m.room_id!==null),others=r.members.filter(m=>m.room_id===null);
    for(const [members,title] of [[voice,`IN VOICE — ${voice.length}`],[others,`MEMBERS — ${others.length}`]]){
      list.append(el('div','member-subtitle',title));
      for(const member of members){const node=el('div','member-item');node.dataset.userId=String(member.id);node.tabIndex=0;
        const av=el('span','avatar mini',member.username[0]?.toUpperCase()||'?');av.append(el('i','status-dot '+(member.room_id!==null?'online':'offline')));
        node.append(av,nameDecor(el('span','member-display-name',member.username),member));if(getVoiceMember(Number(member.id))?.sharing)node.append(el('span','live-user-badge','LIVE'));useContextMenu(node,member);list.append(node);
      }
    }paintSpeaking();
  }catch(e){console.warn('Member directory:',e);}
}
function closeUserMenu(){$('userContextMenu').classList.add('hidden');}
function makeMenuButton(label,callback,disabled=false,extra=''){
  const b=el('button','user-menu-action '+extra,label);b.type='button';b.disabled=disabled;b.setAttribute('role','menuitem');b.onclick=async e=>{e.stopPropagation();closeUserMenu();try{await callback();}catch(err){toast(err.message);}};return b;
}
function makeMenuSlider(label,value,onInput,max=200){
  const wrapper=el('div','menu-slider');const title=el('label','menu-slider-title',label);const readout=el('span','menu-slider-value',value+'%');title.append(readout);
  const input=el('input');input.type='range';input.min='0';input.max=String(max);input.step='5';input.value=String(value);input.setAttribute('aria-label',label);
  input.oninput=()=>{readout.textContent=input.value+'%';onInput(Number(input.value));};wrapper.append(title,input);return wrapper;
}
function applyPeerVolume(id){
  // Always prefer a real HTML audio element: unlike an AudioContext it continues
  // playback when the browser suspends Web Audio. Use Web Audio only to boost >100%.
  const pref=getSetting(id),meter=state.soundMeters.get(Number(id)),audio=$('audio-'+id);
  const requested=Number(pref.volume);
  const volume=Number.isFinite(requested)?Math.max(0,Math.min(200,requested)):100;
  const boost=!pref.muted&&volume>100&&meter&&state.audioContext?.state==='running';
  if(boost){
    if(!meter.gain){
      meter.gain=state.audioContext.createGain();
      meter.source.connect(meter.gain);
      meter.gain.connect(state.audioContext.destination);
    }
    meter.gain.gain.value=volume/100;
  }else if(meter?.gain){
    meter.source.disconnect(meter.gain);
    meter.gain.disconnect();meter.gain=null;
  }
  if(audio){
    audio.volume=Math.min(1,volume/100);
    audio.muted=Boolean(pref.muted)||Boolean(boost);
  }
  paintSpeaking();
}
function audioStatus(text,warning=false){
  state.lastStatus=text;
  const label=$('audioStatus');
  if(label){label.textContent=text;label.classList.toggle('audio-warning',warning);}
}
function refreshSoundButton(){
  const show=Boolean(state.voiceRoom);
  for(const id of ['soundButton','voiceSoundButton']){
    const btn=$(id);if(!btn)continue;
    btn.classList.toggle('hidden',!show);
    btn.textContent=state.audioBlocked?'🔊 Enable Sound':'🔊 Audio On';
    btn.title='Click to allow incoming voice audio in this browser';
  }
}
async function enableSound(){
  if(!state.voiceRoom)return;
  try{
    if(state.audioContext?.state!=='running')await state.audioContext?.resume();
    for(const [id,meter] of state.soundMeters){if(Number(id)!==Number(state.user?.id))applyPeerVolume(id);}
    const results=await Promise.allSettled([...document.querySelectorAll('#audioHolder audio')].map(async audio=>{
      if(audio.srcObject){await audio.play();return audio.id;}
    }));
    const failed=results.filter(r=>r.status==='rejected');
    state.audioBlocked=failed.length>0;
    refreshSoundButton();
    if(failed.length){audioStatus('Audio playback blocked: allow sound in your browser.',true);toast('Click the sound button again or allow site audio in browser settings.');}
    else audioStatus('Sound enabled. Waiting for other members to connect.');
  }catch(e){state.audioBlocked=true;refreshSoundButton();audioStatus('Audio playback blocked: '+e.message,true);toast('Could not enable sound: '+e.message);}
}
function voiceHealth(){
  if(!state.voiceRoom)return;
  const peers=[...state.peers.values()];
  if(!peers.length){audioStatus('Waiting for others to join this voice channel.');return;}
  const connected=peers.filter(x=>x.pc.connectionState==='connected'||['connected','completed'].includes(x.pc.iceConnectionState)).length;
  const failed=peers.filter(x=>x.pc.connectionState==='failed'||x.pc.iceConnectionState==='failed').length;
  if(failed){audioStatus(state.turnConfigured?`Audio failed for ${failed} member(s). Retrying connection automatically; check microphone permissions and TURN settings.`:`Audio failed for ${failed} member(s). Auto-retrying, but restricted networks require TURN on Render.`,true);}
  else if(state.audioBlocked){audioStatus('Microphone connected, but this browser is blocking sound. Click Enable Sound.',true);}
  else if(connected===peers.length){audioStatus(`Voice connected to ${connected} ${connected===1?'person':'people'}.`);}
  else audioStatus(`Connecting audio… ${connected} of ${peers.length} connected.`);
}

function changePeerPref(id,property,value){const previous=getSetting(id);state.peerSettings[String(id)]={...previous,[property]:value};savePeerSettings();applyPeerVolume(id);}
function openUserMenu(user,x,y){
  if(!state.user||!user?.id)return;const id=Number(user.id);const own=id===Number(state.user.id);
  const liveName=state.memberDirectory.get(id)?.username||getVoiceMember(id)?.username||nameOf(user);
  const menu=$('userContextMenu');menu.replaceChildren();menu.append(nameDecor(el('div','user-menu-name',liveName),state.memberDirectory.get(id)||user),el('div','user-menu-hint',own?'Your voice controls':'Right-click user options'));
  menu.append(makeMenuButton('Change Nickname',async()=>{
    const name=prompt(`Nickname for ${liveName}\n(Leave empty to reset. Their login username stays the same.)`,liveName);
    if(name===null)return;await api('rename_member',{user_id:id,nickname:name.trim()});
    if(own){const session=await api('session');state.user=session.user;$('myName').textContent=session.user.username;applyMyCosmetics();$('myAvatar').textContent=session.user.username[0].toUpperCase();}
    await Promise.all([loadMembers(),loadRooms(),refreshMessages()]);toast('Nickname updated for everyone.');
  }));
  const walletLine=el('div','user-menu-wallet','💵 Loading virtual balance…');menu.append(walletLine);
  const currentProfile=id;menu.dataset.profileId=String(id);
  api('profile_wallet',null,{user_id:id}).then(data=>{
    if(menu.dataset.profileId===String(currentProfile))walletLine.textContent='💵 '+hiloMoney(data.balance_cents)+' · 🎨 '+data.skin_count+' skins';
  }).catch(()=>{if(menu.dataset.profileId===String(currentProfile))walletLine.textContent='Balance unavailable';});
  if(!own){
    menu.append(makeMenuButton('💸 Send Virtual Dollars',async()=>{
      const raw=prompt('Send virtual dollars to '+liveName+' (e.g. 50.00):','10.00');if(raw===null)return;
      const amount=Number(raw),cents=Math.round(amount*100);
      if(!Number.isSafeInteger(cents)||cents<1||Math.abs(amount*100-cents)>0.001){toast('Enter a positive dollar amount with at most 2 decimals.');return;}
      if(!confirm('Send '+hiloMoney(cents)+' virtual dollars to '+liveName+'? This cannot be undone.'))return;
      const res=await api('wallet_send',{to_user_id:id,amount_cents:cents});updateWalletBadge(res.balance_cents);
      toast('Sent '+hiloMoney(cents)+' to '+liveName);soundCue('cashout');
      if(state.view==='shop')refreshShop().catch(()=>{});
    }));
    menu.append(makeMenuButton('🎁 Trade Skins',async()=>{
      const room=state.rooms.find(r=>r.name==='trades'&&r.kind==='text');if(!room){toast('Trades channel unavailable');return;}
      window.razaTradeTarget=id;await selectRoom(Number(room.id));
    }));
  }
  const isLive=Boolean(getVoiceMember(id)?.sharing)||(own&&Boolean(state.screenStream));
  if(isLive){menu.append(makeMenuButton('🔴 Watch Stream · LIVE',async()=>{await watchUserStream(id);closeUserMenu();}));}
  menu.append(el('div','menu-rule'));
  if(own){
    menu.append(makeMenuButton(state.muted?'Unmute Microphone':'Mute Microphone',async()=>{if(!state.voiceRoom){toast('Join a voice channel first.');return;}toggleMic();},!state.voiceRoom));
    menu.append(makeMenuSlider('My Microphone Level',state.ownMicLevel,level=>{setMicrophoneLevel(level).catch(error=>console.warn('Microphone level:',error));}));
    menu.append(makeMenuSlider('Speaking Sensitivity',state.sensitivity,level=>{state.sensitivity=level;savePeerSettings();},100));
  }else{
    const pref=getSetting(id);
    menu.append(makeMenuButton(pref.muted?'Unmute for Me':'Mute for Me',()=>changePeerPref(id,'muted',!pref.muted)));
    menu.append(makeMenuSlider('User Volume',Number.isFinite(Number(pref.volume))?Number(pref.volume):100,volume=>changePeerPref(id,'volume',volume)));
  }
  menu.append(el('div','menu-rule'));
  menu.append(makeMenuButton(own?'Disconnect from Voice':'Disconnect User from Voice',async()=>{
    if(own){await leaveVoice();return;}
    if(!confirm(`Disconnect ${liveName} from voice? This affects everyone.`))return;
    await api('voice_disconnect_user',{user_id:id});await Promise.all([loadRooms(),loadMembers()]);toast(`${liveName} has been disconnected from voice.`);
  },own?!state.voiceRoom:!isVoiceMember(id),'user-menu-danger'));
  menu.classList.remove('hidden');menu.style.left='0px';menu.style.top='0px';
  const box=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(x,window.innerWidth-box.width-8))+'px';menu.style.top=Math.max(8,Math.min(y,window.innerHeight-box.height-8))+'px';menu.focus({preventScroll:true});
}
function trackAudio(id,stream,remote=false){
  if(!state.audioContext||!stream?.getAudioTracks().length||state.soundMeters.has(id))return;
  try{
    const source=state.audioContext.createMediaStreamSource(stream),analyser=state.audioContext.createAnalyser();
    analyser.fftSize=1024;analyser.smoothingTimeConstant=.38;
    source.connect(analyser);
    const meter={source,analyser,bytes:new Uint8Array(analyser.fftSize),lastLoud:0,gain:null};
    state.soundMeters.set(id,meter);
    if(remote)applyPeerVolume(id);
  }catch(err){console.warn('Audio detection:',err);}
}
function untrackAudio(id){const meter=state.soundMeters.get(id);if(meter){try{meter.source.disconnect();meter.gain?.disconnect();}catch{}state.soundMeters.delete(id);}state.speaking.delete(Number(id));}
function sendVoiceActivity(force=false){
  if(!state.voiceRoom||!state.voiceToken||!state.user)return;
  const payload={room:state.voiceRoom,voice_token:state.voiceToken,speaking:Boolean(state.speaking.get(Number(state.user.id)))&&!state.muted,muted:state.muted};
  const key=String(Number(payload.speaking))+':'+String(Number(payload.muted));const now=Date.now();
  if(!force&&state.lastActivity===key&&now-state.lastActivityAt<2600)return;
  if(!force&&now-state.lastActivityAt<320)return;
  state.lastActivity=key;state.lastActivityAt=now;
  api('voice_activity',payload).catch(e=>console.warn('Speech status:',e));
}
function sampleAudio(){
  const now=Date.now();let changed=false;for(const [id,meter] of state.soundMeters){
    if(id!==Number(state.user?.id)&&state.remoteSpeechAt.get(id)&&now-state.remoteSpeechAt.get(id)<2300)continue;
    meter.analyser.getByteTimeDomainData(meter.bytes);let sum=0;
    for(const sample of meter.bytes){const centered=(sample-128)/128;sum+=centered*centered;}
    const rms=Math.sqrt(sum/meter.bytes.length);
    const threshold=id===Number(state.user?.id) ? 0.0025 + (100-state.sensitivity)*0.00018 : 0.006;
    if(rms>threshold)meter.lastLoud=now;
    const active=(now-meter.lastLoud)<260 && (id!==Number(state.user?.id)||!state.muted);
    if(state.speaking.get(id)!==active){state.speaking.set(id,active);changed=true;}
  }
  if(changed)paintSpeaking();sendVoiceActivity();sendPeerActivity();
}
function sendPeerControl(data){
 const message=JSON.stringify(data);
 for(const peer of state.peers.values())if(peer.control?.readyState==='open')try{peer.control.send(message);}catch{}
}
function sendPeerActivity(force=false){
 if(!state.voiceRoom||!state.user)return;
 const active=Boolean(state.speaking.get(Number(state.user.id)))&&!state.muted;
 const key=String(Number(active))+':'+String(Number(state.muted)),now=Date.now();
 if(!force&&key===state.lastDcSpeech&&now-state.lastDcSpeechAt<1200)return;
 state.lastDcSpeech=key;state.lastDcSpeechAt=now;
 sendPeerControl({type:'speech',active,muted:state.muted});
}
function peerControlMessage(id,event){
 try{
  const packet=JSON.parse(event.data);
  if(packet?.type==='speech'&&typeof packet.active==='boolean'){
    state.remoteSpeechAt.set(id,Date.now());state.speaking.set(id,packet.active&&!packet.muted);paintSpeaking();
  }else if(packet?.type==='screen-resync'){
    if(state.screenStream){const entry=state.peers.get(id);if(entry)renegotiateScreen(id,entry).catch(err=>console.warn('Video resync:',err));}
  }else if(packet?.type==='screen'&&typeof packet.sharing==='boolean'){
    const member=getVoiceMember(id);if(member)member.sharing=packet.sharing;
    if(!packet.sharing){/* Keep the negotiated receiver track for the next share. */if(state.watchingId===id)stopWatchingScreen();}
    loadRooms().catch(()=>{});renderScreenShareList();
  }
 }catch(err){console.warn('Voice data:',err);}
}
function attachControlChannel(id,entry,ch){
 entry.control=ch;
 ch.onmessage=event=>{if(state.peers.get(id)===entry)peerControlMessage(id,event);};
 ch.onopen=()=>{
  if(state.peers.get(id)!==entry)return;
  try{ch.send(JSON.stringify({type:'speech',active:Boolean(state.speaking.get(Number(state.user.id)))&&!state.muted,muted:state.muted}));
      ch.send(JSON.stringify({type:'screen',sharing:Boolean(state.screenStream)}));}catch{}
 };
}
function renderScreenShareList(){
 const holder=$('screenShareList'),start=$('screenShareButton');if(!holder||!start)return;
 const inRoom=Boolean(state.voiceRoom&&Number(state.selectedVoice)===Number(state.voiceRoom));
 start.disabled=!inRoom||state.busy;
 start.textContent=state.screenStream?'⏹ Stop Sharing':inRoom?'🖥 Share Screen':'🖥 Join Voice to Share';
 holder.replaceChildren();
 if(state.view!=='voice')return;
 const peers=state.voiceMembers[state.selectedVoice]||[];
 const sharers=peers.filter(u=>u.sharing||Number(u.id)===Number(state.user?.id)&&Boolean(state.screenStream));
 if(!sharers.length){holder.append(el('span','share-empty','Nobody is sharing a screen.'));return;}
 for(const member of sharers){
  const name=Number(member.id)===Number(state.user?.id)?'Your screen':nameOf(member);
  const btn=el('button','share-watch-button',`▣ Watch ${name}`);btn.type='button';
  btn.onclick=()=>watchScreen(Number(member.id));holder.append(btn);
 }
}
async function renegotiateScreen(id,entry){
 if(!entry||!state.voiceRoom||!state.screenStream)return;
 if(entry.pc.signalingState!=='stable'){
  if(!entry.videoRetry)entry.videoRetry=setTimeout(()=>{entry.videoRetry=null;renegotiateScreen(id,entry).catch(err=>console.warn('Delayed screen negotiation:',err));},650);
  return;
 }
 await offerPeer(id);
}
async function watchUserStream(id){
 const roomEntry=Object.entries(state.voiceMembers).find(([,members])=>members.some(m=>Number(m.id)===id&&m.sharing));
 const room=roomEntry?Number(roomEntry[0]):(id===Number(state.user?.id)&&state.screenStream?state.voiceRoom:null);
 if(!room)return toast('This member is not broadcasting right now.');
 if(state.voiceRoom!==room){selectVoiceRoom(room);await joinVoice(room);if(state.voiceRoom!==room)return;}else if(state.view!=='voice')selectVoiceRoom(room);
 watchScreen(id);
}
function watchScreen(id){
 if(!state.voiceRoom){toast('Join voice to watch a screen.');return;}
 state.watchingId=id;$('screenViewer').classList.remove('hidden');
 $('screenViewerTitle').textContent=id===Number(state.user.id)?'Your screen':(state.peerNames.get(id)||getVoiceMember(id)?.username||'Member')+' · Live screen';
 const stream=id===Number(state.user.id)?state.screenStream:state.screenStreams.get(id);
 $('screenVideo').srcObject=stream||null;
  const track=stream?.getVideoTracks()[0];
  $('screenViewerHelp').textContent=track?.muted?'Waiting for screen video frames…':stream?'Connecting live screen…':'Waiting for screen video to connect…';
  $('screenViewerHelp').classList.remove('hidden');
  if(stream){const video=$('screenVideo');video.muted=true;video.autoplay=true;video.playsInline=true;video.play().catch(err=>{$('screenViewerHelp').textContent='Playback blocked: '+err.message;});
   clearTimeout(watchScreen.frameTimer);watchScreen.frameTimer=setTimeout(()=>{if(state.watchingId!==id)return;if(video.videoWidth===0||video.readyState<2)$('screenViewerHelp').textContent='No screen frames received. Try Reconnect video or rejoin the channel.';},5000);
  }
}
function stopWatchingScreen(){clearTimeout(watchScreen.frameTimer);state.watchingId=null;$('screenViewer').classList.add('hidden');$('screenVideo').srcObject=null;}
async function startScreenShare(){
 if(!state.voiceRoom||state.selectedVoice!==state.voiceRoom)return toast('Join this voice channel before sharing your screen.');
 if(!navigator.mediaDevices?.getDisplayMedia)return toast('Screen sharing requires HTTPS and a supported browser.');
 let stream;
 try{ // Must run directly from the user's button click to preserve the capture gesture.
  stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:8,max:12},width:{ideal:960,max:1280}},audio:false});
  if(state.screenStream){stream.getTracks().forEach(t=>t.stop());return;}
  const track=stream.getVideoTracks()[0];if(!track)throw Error('No screen video was selected.');
  state.screenStream=stream;track.onended=()=>stopScreenShare();
  // A reserved m-line alone can leave remote tracks muted (black) on some Chromium builds.
  // Install the capture track and renegotiate once per peer to publish real video frames.
  await Promise.allSettled([...state.peers.entries()].map(async ([id,p])=>{await p.videoSender?.replaceTrack(track);await renegotiateScreen(id,p);}));
  await api('voice_share',{room:state.voiceRoom,voice_token:state.voiceToken,sharing:true});
  sendPeerControl({type:'screen',sharing:true});
  const self=getVoiceMember(Number(state.user.id));if(self)self.sharing=true;
  await loadRooms();await loadMembers();paintSpeaking();renderScreenShareList();toast('You are LIVE. Other users can right-click your name and choose Watch Stream.');
 }catch(err){if(stream&&!state.screenStream)stream.getTracks().forEach(t=>t.stop());if(state.screenStream)await stopScreenShare();toast('Screen sharing: '+err.message);}
}
async function stopScreenShare(){
 const stream=state.screenStream;if(!stream)return;
 state.screenStream=null;stream.getTracks().forEach(t=>{t.onended=null;t.stop();});
 await Promise.all([...state.peers.values()].map(p=>p.videoSender?.replaceTrack(null).catch(()=>{})));
 if(state.voiceRoom&&state.voiceToken)api('voice_share',{room:state.voiceRoom,voice_token:state.voiceToken,sharing:false}).catch(()=>{});
 sendPeerControl({type:'screen',sharing:false});
 const self=getVoiceMember(Number(state.user?.id));if(self)self.sharing=false;
 if(state.watchingId===Number(state.user?.id))stopWatchingScreen();
 paintSpeaking();loadRooms().then(()=>loadMembers()).catch(()=>{});renderScreenShareList();
}
// Node.js real-time signaling: same-account Node session + voice token are
// authenticated by the Node server before it can join the WebSocket room.
// If WebSockets are blocked, the Node.js HTTP signaling fallback still works.
function closeVoiceSocket(){
 clearTimeout(state.voiceSocketReconnect);state.voiceSocketReconnect=null;
 const socket=state.voiceSocket;state.voiceSocket=null;
 state.voiceSocketReady=false;state.voiceSocketPeers.clear();
 if(socket){socket.onclose=null;socket.onerror=null;socket.onmessage=null;try{socket.close(1000,'Leaving voice');}catch{}}
}
function openVoiceSocket(room,token){
 if(state.voiceRoom!==room||state.voiceToken!==token||!('WebSocket' in window))return Promise.resolve(false);
 if(state.voiceSocket && (state.voiceSocket.readyState===WebSocket.CONNECTING||state.voiceSocket.readyState===WebSocket.OPEN))return Promise.resolve(state.voiceSocketReady);
 return new Promise(resolve=>{
  let settled=false;
  const finish=ok=>{if(!settled){settled=true;clearTimeout(timer);resolve(ok);}};
  const wsUrl=(location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws/voice?'+new URLSearchParams({room,voice_token:token});
  let socket;
  try{socket=new WebSocket(wsUrl);}catch(error){console.warn('WebSocket signaling unsupported:',error);resolve(false);return;}
  state.voiceSocket=socket;
  const timer=setTimeout(()=>finish(false),2200);
  socket.onmessage=event=>{
   if(state.voiceRoom!==room||state.voiceToken!==token)return;
   let message;try{message=JSON.parse(event.data);}catch{return;}
   if(message.type==='ready'){
    state.voiceSocketReady=true;
    state.voiceSocketPeers=new Set((message.peers||[]).map(peer=>Number(peer.id)));
    finish(true);
    for(const peer of message.peers||[]){
     const id=Number(peer.id);if(!Number.isInteger(id))continue;
     state.peerNames.set(id,String(peer.username||'Member'));
     if(id>Number(state.user?.id)&&!state.peers.has(id))newPeer(id,true).catch(error=>console.warn('WebSocket peer:',error));
    }
   }else if(message.type==='peer-joined'){
    const id=Number(message.id);if(!Number.isInteger(id)||id===Number(state.user?.id))return;
    state.voiceSocketPeers.add(id);
    state.peerNames.set(id,String(message.username||'Member'));
    if(Number(state.user?.id)<id&&!state.peers.has(id))newPeer(id,true).catch(error=>console.warn('WebSocket peer:',error));
   }else if(message.type==='peer-left'){
    state.voiceSocketPeers.delete(Number(message.id));
    // The Node.js heartbeat owns the authoritative roster; a dropped WebSocket
    // alone must not terminate an otherwise healthy audio connection.
   }else if(message.type==='signal'){
    onSignal({from:message.from,payload:message.payload}).catch(error=>console.warn('WebSocket voice signal:',error));
   }
  };
  socket.onclose=()=>{
   finish(false);
   if(state.voiceSocket!==socket)return;
   state.voiceSocket=null;state.voiceSocketReady=false;state.voiceSocketPeers.clear();
   if(state.voiceRoom===room&&state.voiceToken===token){
    clearTimeout(state.voiceSocketReconnect);
    state.voiceSocketReconnect=setTimeout(()=>{state.voiceSocketReconnect=null;openVoiceSocket(room,token).catch(()=>{});},2200);
   }
  };
  socket.onerror=()=>finish(false);
 });
}
// Browser-native WebRTC / Opus provides audio compression and jitter control.
// Node.js runs authenticated signaling, WebSocket presence and accounts.
// TURN credentials in Render Environment are required for some firewalls.
async function sendVoiceSignal(room,to,payload){
 const token=state.voiceToken;
 if(!token||state.voiceRoom!==room)return false;
 // Prefer immediate WebSocket delivery; retain HTTP as a reliable fallback.
 if(state.voiceSocketReady&&state.voiceSocket?.readyState===WebSocket.OPEN&&state.voiceSocketPeers.has(Number(to))){
  try{state.voiceSocket.send(JSON.stringify({type:'signal',to:Number(to),payload}));return true;}
  catch(error){console.warn('Live voice signal fallback:',error);}
 }
 // Retrying an occasional failed HTTP request is safer than restarting the
 // entire ICE connection or forcing everyone to rejoin.
 for(let attempt=0;attempt<3;attempt++){
  if(state.voiceToken!==token||state.voiceRoom!==room||!state.peers.has(Number(to)))return false;
  try{await voiceFast('signal',{room,to,voice_token:token,payload},'POST');return true;}
  catch(error){
   if(/peer not in room|voice session has ended|not connected to voice/i.test(error.message||''))return false;
   if(attempt===2){console.warn('Could not send WebRTC '+payload.type+' to '+to+':',error);return false;}
   await new Promise(resolve=>setTimeout(resolve,160+attempt*230));
  }
 }
 return false;
}
async function offerPeer(id){
 const entry=state.peers.get(Number(id));
 if(!entry||!state.voiceRoom||entry.makingOffer||entry.pc.signalingState!=='stable')return;
 entry.makingOffer=true;
 try{
  await entry.pc.setLocalDescription(); // Browser generates the offer (as in php-voice-simple).
  const description=entry.pc.localDescription;
  const delivered=await sendVoiceSignal(state.voiceRoom,Number(id),{type:'description',description:description.toJSON?.()||description});
  if(!delivered)console.warn('Offer delivery failed for member',id);
 }catch(error){console.warn('Voice offer:',error);audioStatus('Could not negotiate voice: '+error.message,true);}
 finally{entry.makingOffer=false;}
}
// At 100% the browser's ORIGINAL microphone track goes straight to WebRTC,
// just like the uploaded app. Only a custom mic level creates a Web Audio gain
// track, and we switch existing senders without replacing their connections.
async function setMicrophoneLevel(level){
 state.ownMicLevel=Math.max(0,Math.min(200,Number(level)||0));savePeerSettings();
 if(!state.stream||!state.audioContext)return;
 const direct=state.ownMicLevel===100;
 if(!direct&&!state.micGain){
  const source=state.audioContext.createMediaStreamSource(state.stream);
  const gain=state.audioContext.createGain();
  const destination=state.audioContext.createMediaStreamDestination();
  source.connect(gain).connect(destination);
  state.micSource=source;state.micGain=gain;state.micDestination=destination;
 }
 if(state.micGain)state.micGain.gain.value=state.ownMicLevel/100;
 const target=direct?state.stream:state.micDestination.stream;
 if(state.outboundStream===target)return;
 state.outboundStream=target;
 const track=target.getAudioTracks()[0];
 if(!track)return;
 track.enabled=!state.muted;
 await Promise.allSettled([...state.peers.values()].map(async peer=>{
  const sender=peer.pc.getSenders().find(sender=>sender.track?.kind==='audio');
  if(sender)await sender.replaceTrack(track);
 }));
 if(direct&&state.micGain){
  try{state.micSource.disconnect();state.micGain.disconnect();}catch{}
  state.micDestination.stream.getTracks().forEach(t=>t.stop());
  state.micSource=null;state.micGain=null;state.micDestination=null;
 }
}
async function newPeer(id,initiator=false){
 id=Number(id);
 if(!state.stream||!state.voiceRoom||state.peers.has(id))return state.peers.get(id);
 const pc=new RTCPeerConnection(RTC_CONFIG);
 const entry={pc,pending:[],makingOffer:false,videoRetry:null,control:null,videoSender:null,iceRetry:null,retryCount:0};
 state.peers.set(id,entry);
 // Use the direct microphone stream by default. It avoids an unnecessary
 // mixer/encoder stage and matches php-voice-simple's working audio path.
 const outgoing=state.outboundStream||state.stream;
 outgoing.getTracks().forEach(track=>pc.addTrack(track,outgoing));
 // Opus is the native real-time speech codec in modern WebRTC browsers.
 // Keep the source microphone's 48kHz capture when available; do not transcode
 // to raw PCM or queue manually in JavaScript, which caused the prior glitches.
 try{
  const audioTransceiver=pc.getTransceivers().find(x=>x.sender?.track?.kind==='audio');
  const codecs=RTCRtpSender.getCapabilities?.('audio')?.codecs||[];
  const opus=codecs.filter(c=>c.mimeType?.toLowerCase()==='audio/opus');
  if(audioTransceiver?.setCodecPreferences&&opus.length)
   audioTransceiver.setCodecPreferences([...opus,...codecs.filter(c=>!opus.includes(c))]);
 }catch(error){console.warn('Using browser default audio codec:',error);}

 // Maintain the pre-existing Voicey screen-sharing feature.
 const video=pc.addTransceiver('video',{direction:'sendrecv'});
 entry.videoSender=video.sender;
 try{
  const params=entry.videoSender.getParameters();
  if(!params.encodings?.length)params.encodings=[{}];
  params.encodings[0].maxBitrate=850000;
  entry.videoSender.setParameters(params).catch(()=>{});
 }catch{}
 if(state.screenStream){
  const track=state.screenStream.getVideoTracks()[0];
  if(track)await entry.videoSender.replaceTrack(track).catch(error=>console.warn('Screen track:',error));
 }
 pc.ondatachannel=event=>{if(event.channel.label==='raza-presence')attachControlChannel(id,entry,event.channel);};
 if(initiator)attachControlChannel(id,entry,pc.createDataChannel('raza-presence',{ordered:false,maxRetransmits:0}));
 const room=state.voiceRoom;
 pc.onicecandidate=event=>{
  if(event.candidate&&state.voiceRoom===room)
   sendVoiceSignal(room,id,{type:'ice',candidate:event.candidate.toJSON?.()||event.candidate});
 };
 pc.ontrack=event=>{
  if(state.peers.get(id)!==entry)return;
  if(event.track.kind==='video'){
   const incoming=event.streams?.find(s=>s.getVideoTracks().includes(event.track))||new MediaStream([event.track]);
   state.screenStreams.set(id,incoming);
   event.track.onunmute=()=>{if(state.watchingId===id)watchScreen(id);};
   event.track.onmute=()=>{if(state.watchingId===id){$('screenViewerHelp').textContent='Waiting for video frames…';$('screenViewerHelp').classList.remove('hidden');}};
   event.track.onended=()=>{state.screenStreams.delete(id);if(state.watchingId===id)stopWatchingScreen();};
   if(state.watchingId===id)watchScreen(id);
   return;
  }
  if(event.track.kind!=='audio')return;
  let audio=$('audio-'+id);
  if(!audio){audio=el('audio');audio.id='audio-'+id;audio.autoplay=true;audio.playsInline=true;audio.setAttribute('aria-label',`Voice from ${state.peerNames.get(id)||'member'}`);$('audioHolder').append(audio);}
  // Identical playback mechanism to the working sample: a real <audio> tag,
  // with per-user volume and optional microphone-level metering layered on top.
  audio.srcObject=event.streams[0]||new MediaStream([event.track]);
  trackAudio(id,audio.srcObject,true);
  applyPeerVolume(id);
  audio.play().then(()=>{state.audioBlocked=false;refreshSoundButton();voiceHealth();}).catch(error=>{
   state.audioBlocked=true;refreshSoundButton();
   audioStatus('Click Enable Sound to allow voice playback.',true);
   console.warn('Voice playback:',error);
  });
 };
 const monitorICE=()=>{
  voiceHealth();
  if(!state.peers.has(id)||state.peers.get(id)!==entry)return;
  if(pc.connectionState==='connected'||pc.iceConnectionState==='connected'||pc.iceConnectionState==='completed'){
   clearTimeout(entry.iceRetry);entry.iceRetry=null;entry.retryCount=0;return;
  }
  if(!['failed','disconnected'].includes(pc.connectionState)&&!['failed','disconnected'].includes(pc.iceConnectionState))return;
  // Only the lower user ID offers, preventing simultaneous-offer collisions.
  // ICE restarts handle brief network changes; rebuilding the peer recovers
  // permanently stuck browser ICE state. Attempts are throttled by member.
  if(entry.iceRetry)return;
  const weOffer=Number(state.user?.id)<id;
  entry.iceRetry=setTimeout(async()=>{
   entry.iceRetry=null;
   if(state.peers.get(id)!==entry||state.voiceRoom!==room||pc.signalingState==='closed'||voiceConnected(entry))return;
   entry.retryCount++;
   try{
    if(weOffer&&entry.retryCount<=2){
     pc.restartIce();await offerPeer(id);
    }else{
     const last=state.lastRepair.get(id)||0;
     if(Date.now()-last<25000)return;
     state.lastRepair.set(id,Date.now());
     if(weOffer){removePeer(id);await newPeer(id,true);}
     else{await sendVoiceSignal(room,id,{type:'repair-request'});}
    }
   }catch(error){console.warn('Voice recovery:',error);}
  },entry.retryCount===0?2600:6000);
 };
 pc.onconnectionstatechange=monitorICE;
 pc.oniceconnectionstatechange=monitorICE;
 if(initiator)await offerPeer(id);
 voiceHealth();
 return entry;
}
function removePeer(id){
 id=Number(id);const entry=state.peers.get(id);
 if(entry){state.peers.delete(id);clearTimeout(entry.videoRetry);clearTimeout(entry.iceRetry);try{entry.pc.close();}catch{}}
 const audio=$('audio-'+id);if(audio){audio.srcObject=null;audio.remove();}
 untrackAudio(id);state.remoteSpeechAt.delete(id);state.screenStreams.delete(id);
 if(state.watchingId===id)stopWatchingScreen();
 state.peerNames.delete(id);renderScreenShareList();paintSpeaking();voiceHealth();
}
async function onSignal(signal){
 const id=Number(signal.from),payload=signal.payload;
 if(!state.voiceRoom||!payload||!Number.isInteger(id)||id===Number(state.user?.id))return;
 if(payload.type==='repair-request'){
  // The higher-id member asks the lower-id offerer to renegotiate.
  if(Number(state.user?.id)<id&&Date.now()-(state.lastRepair.get(id)||0)>12000){
   state.lastRepair.set(id,Date.now());removePeer(id);await newPeer(id,true);
  }
  return;
 }
 let entry=state.peers.get(id);
 if(payload.type==='description'&&payload.description?.type==='offer'&&entry&&
   ['failed','closed'].includes(entry.pc.connectionState)){
  removePeer(id);entry=null;
 }
 if(!entry)entry=await newPeer(id,false);
 if(!entry)return;
 const pc=entry.pc;
 // Also accept older format during transition, so a user with cached scripts
 // is less likely to break another user's voice. New sends use sample format.
 const description=payload.type==='description'?payload.description:((payload.type==='offer'||payload.type==='answer')?payload.sdp:null);
 if(description){
  if(description.type==='offer'){
   if(pc.signalingState!=='stable')await pc.setLocalDescription({type:'rollback'});
   await pc.setRemoteDescription(description);
   await pc.setLocalDescription(); // Browser generates the answer automatically.
   await sendVoiceSignal(state.voiceRoom,id,{type:'description',description:pc.localDescription.toJSON?.()||pc.localDescription});
  }else if(description.type==='answer'&&pc.signalingState==='have-local-offer'){
   await pc.setRemoteDescription(description);
  }
  if(pc.remoteDescription){
   for(const candidate of entry.pending.splice(0)){
    try{await pc.addIceCandidate(candidate);}catch(error){console.warn('Queued ICE candidate:',error);}
   }
  }
 }else if(payload.type==='ice'||payload.type==='candidate'){
  const candidate=payload.candidate;
  if(pc.remoteDescription)await pc.addIceCandidate(candidate);
  else entry.pending.push(candidate);
 }
}
async function loadMeteredICE(room,voiceToken){
 const config=await voiceFast('ice',{room,voice_token:voiceToken});
 if(!Array.isArray(config.iceServers)||!config.iceServers.length)throw Error('No STUN/TURN servers configured.');
 state.turnConfigured=Boolean(config.turnConfigured);
 RTC_CONFIG.iceServers=config.iceServers;
 RTC_CONFIG.iceTransportPolicy='all';
 RTC_CONFIG.iceCandidatePoolSize=1;
 return config;
}
async function joinVoice(room){
  if(state.busy)return;
  if(state.voiceRoom===room){toast('Already connected to this channel.');return;}
  state.busy=true;paintSpeaking();
  if(state.voiceRoom)await leaveVoice();
  try{
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext&&!window.webkitAudioContext)throw Error('Voice requires HTTPS and a browser with microphone and Web Audio support.');
    state.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,sampleRate:{ideal:48000},channelCount:{ideal:1}},video:false});
    for(const track of state.stream.getAudioTracks())try{track.contentHint='speech';}catch{}
    state.audioContext=new (window.AudioContext||window.webkitAudioContext)();await state.audioContext.resume();
    state.audioContext.onstatechange=()=>{for(const id of state.peers.keys())applyPeerVolume(id);if(state.audioContext?.state==='suspended'){state.audioBlocked=true;refreshSoundButton();}};
    trackAudio(Number(state.user.id),state.stream);
    state.outboundStream=state.stream;state.micGain=null;state.micSource=null;state.micDestination=null;
    if(state.ownMicLevel!==100)await setMicrophoneLevel(state.ownMicLevel);
    const r=await api('voice_join',{room});
    // Load configured STUN/TURN before creating peers. TURN is optional on open
    // networks, but necessary for many restricted NATs and corporate firewalls.
    try {await loadMeteredICE(room,r.voice_token);}
    catch(error){try{await api('voice_leave',{voice_token:r.voice_token});}catch{}throw error;}
    state.voiceRoom=room;state.voiceToken=r.voice_token;state.muted=false;state.knownVoicePeers=new Set(r.peers.map(peer=>Number(peer.id)));state.voiceJoinedAt=Date.now();state.lastVoiceSyncAt=0;state.voiceSignalErrors=0;soundCue('voicejoin','voice');
    state.lastActivity=null;state.lastActivityAt=0;state.lastDcSpeech='';state.lastDcSpeechAt=0;state.audioBlocked=false;state.voiceWarnings.clear();state.meterTimer=setInterval(sampleAudio,110);refreshSoundButton();audioStatus('Connecting to voice · Opus audio…');
    await openVoiceSocket(room,r.voice_token);
    await Promise.allSettled(r.peers.filter(peer=>Number(state.user.id)<Number(peer.id)).map(peer=>{state.peerNames.set(Number(peer.id),peer.username);return newPeer(Number(peer.id),true);}));
    const info=state.rooms.find(r=>Number(r.id)===room);
    $('connectedPanel').classList.remove('hidden');$('connectedRoomName').textContent=info?.name||'Voice';
    $('voiceStatus').textContent='Connected to '+(info?.name||'Voice');
    $('muteButton').disabled=false;$('leaveButton').disabled=false;$('muteButton').textContent='🎙 Mute';
    sendVoiceActivity(true);sendPeerActivity(true);
    // Start signaling immediately: waiting for the next timer tick adds up to a
    // second before a newly joined member can receive the first offer.
    voiceTick().catch(error=>console.warn('Initial voice sync:',error));
    await loadRooms();await loadMembers();voiceHealth();
  }catch(e){toast('Could not join voice: '+e.message);await leaveVoice();}
  finally{state.busy=false;paintSpeaking();renderScreenShareList();if(state.view==='voice'&&state.selectedVoice&&state.selectedVoice!==room&&state.voiceRoom!==state.selectedVoice)joinVoice(state.selectedVoice);}
}
async function leaveVoice(){
  const oldToken=state.voiceToken;if(oldToken)soundCue('voiceleave','voice');
  closeVoiceSocket();
  if(state.screenStream)await stopScreenShare();stopWatchingScreen();
  state.voiceRoom=null;state.voiceToken=null;state.lastActivity=null;state.audioBlocked=false;state.voiceWarnings.clear();state.knownVoicePeers.clear();state.lastVoiceSyncAt=0;state.voiceJoinedAt=0;state.lastRepair.clear();
  if(state.meterTimer){clearInterval(state.meterTimer);state.meterTimer=null;}
  for(const id of [...state.peers.keys()])removePeer(id);
  for(const id of [...state.soundMeters.keys()])untrackAudio(id);
  state.speaking.clear();state.remoteSpeechAt.clear();state.screenStreams.clear();state.peerNames.clear();
  if(state.outboundStream&&state.outboundStream!==state.stream){for(const track of state.outboundStream.getTracks())track.stop();}
  state.outboundStream=null;
  if(state.stream){for(const track of state.stream.getTracks())track.stop();state.stream=null;}
  try{state.micSource?.disconnect();state.micGain?.disconnect();}catch{}
  state.micSource=null;state.micDestination=null;state.micGain=null;const ctx=state.audioContext;state.audioContext=null;if(ctx)ctx.close().catch(()=>{});
  if(oldToken){try{await api('voice_leave',{voice_token:oldToken});}catch{}}
  $('voiceStatus').textContent='Not connected';$('connectedPanel').classList.add('hidden');
  $('muteButton').disabled=true;$('leaveButton').disabled=true;$('muteButton').textContent='🎙 Mute';state.muted=false;
  audioStatus('Not connected');refreshSoundButton();paintSpeaking();updateRoomSelected();
}
function toggleMic(){
  if(!state.voiceRoom||!state.stream)return;
  state.muted=!state.muted;
  for(const track of state.stream.getAudioTracks())track.enabled=!state.muted;
  if(state.outboundStream!==state.stream)for(const track of state.outboundStream.getAudioTracks())track.enabled=!state.muted;
  state.speaking.set(Number(state.user.id),false);
  $('muteButton').textContent=state.muted?'🔇 Unmute':'🎙 Mute';
  sendVoiceActivity(true);sendPeerActivity(true);paintSpeaking();
}
async function voiceTick(){
 if(!state.voiceRoom||!state.voiceToken||state.voiceTickBusy)return;
 if(Date.now()-state.lastVoiceSyncAt<voiceSyncInterval())return;
 state.voiceTickBusy=true;state.lastVoiceSyncAt=Date.now();
 const room=state.voiceRoom,token=state.voiceToken;
 try{
  // One lightweight PHP call fetches room members AND signaling messages.
  // We no longer serialize voice_ping -> signals against the full app bootstrap.
  const result=await voiceFast('sync',{room,voice_token:token});
  if(state.voiceToken!==token||state.voiceRoom!==room)return;
  state.voiceSignalErrors=0;
  const ids=new Set(result.peers.map(p=>Number(p.id)));
  for(const id of ids)if(!state.knownVoicePeers.has(id))soundCue('voicejoin','voice');
  state.knownVoicePeers=ids;
  const pending=[];
  for(const peer of result.peers){
   const id=Number(peer.id);state.peerNames.set(id,peer.username);
   const member=getVoiceMember(id);
   if(member&&member.sharing!==Boolean(peer.sharing)){member.sharing=Boolean(peer.sharing);renderScreenShareList();}
   // Exactly one initiator per pair. Screen share uses the same peer connection.
   if(!state.peers.has(id)&&Number(state.user.id)<id)pending.push(newPeer(id,true));
  }
  if(pending.length)await Promise.allSettled(pending);
  for(const id of [...state.peers.keys()])if(!ids.has(id))removePeer(id);
  // A connection stuck in 'checking' may never fire failed. Nudge recovery.
  if(Date.now()-state.voiceJoinedAt>18000){
   for(const [id,entry] of state.peers){
    if(!ids.has(id)||voiceConnected(entry)||entry.iceRetry)continue;
    if(entry.pc.iceConnectionState==='checking'&&Number(state.user.id)>id&&Date.now()-(state.lastRepair.get(id)||0)>30000){
     state.lastRepair.set(id,Date.now());
     sendVoiceSignal(room,id,{type:'repair-request'}).catch(()=>{});
    }
   }
  }
  for(const sig of result.signals){
   try{await onSignal(sig);}
   catch(error){console.warn('WebRTC signal from '+sig.from+':',error);}
  }
  voiceHealth();
 }catch(error){
  if(state.voiceToken!==token)return;
  if(/disconnected from voice|session has ended|not connected to voice/i.test(error.message||'')){
   await leaveVoice();toast('Your voice session ended. Click the channel to rejoin.');
  }else{
   state.voiceSignalErrors++;
   console.warn('Voice signaling temporary error:',error);
   if(state.voiceSignalErrors===4)audioStatus('Voice signaling delayed. Checking the connection…',true);
  }
 }finally{state.voiceTickBusy=false;}
}

async function boot(){
  let r=await api('session');state.csrf=r.csrf;
  if(!r.user&&window.voiceyDesktop?.enabled){
    try{
      const saved=await window.voiceyDesktop.getRememberedLogin();
      if(saved?.username&&saved.password){
        $('username').value=saved.username;
        $('desktopRemember').checked=true;
        try{
          await api('login',{username:saved.username,password:saved.password});
          r=await api('session');
        }catch(error){console.warn('Automatic sign-in failed:',error.message);}
      }
    }catch(error){console.warn('Windows Remember me:',error.message);}
  }
  state.csrf=r.csrf;state.user=r.user;
  if(!state.user){authVisible(true);return;}
  $('adminNav').classList.toggle('hidden',!state.user.is_admin);
  loadPeerSettings();authVisible(false);renderGamesHome();$('myName').textContent=nameOf(state.user);$('myAvatar').textContent=nameOf(state.user)[0].toUpperCase();applyMyCosmetics();
  // Login state is determined ONLY by the session response. A transient
  // channel/member API failure must never display the login screen.
  try{
    await loadRooms();await loadMembers();
    refreshHilo().catch(()=>{});refreshShop().catch(()=>{});
    const last=readLastView();
    const savedVoice=last?.kind==='voice'&&state.rooms.find(r=>r.kind==='voice'&&Number(r.id)===Number(last.id));
    const savedText=last?.kind==='text'&&state.rooms.find(r=>r.kind==='text'&&Number(r.id)===Number(last.id));
    const first=savedText||state.rooms.find(r=>r.kind==='text');
    if(savedVoice){selectVoiceRoom(Number(savedVoice.id));}
    else if(first){await selectRoom(Number(first.id));}
  }catch(e){console.error('Chat initialization failed while still signed in:',e);toast('Connected to your account. Chat is temporarily unavailable; refresh to retry.');}
}
let register=false;
$('authToggle').onclick=()=>{register=!register;$('authButton').textContent=register?'Create account':'Sign in';$('authToggle').textContent=register?'Already have an account? Sign in':'New here? Create an account';$('authError').textContent='';const field=$('password');field.pattern=register?'[0-9]{4}':'.{4,128}';field.maxLength=register?4:128;field.inputMode='numeric';field.placeholder=register?'4-digit PIN':'4-digit PIN (or older password)';};
$('authForm').onsubmit=async e=>{
  e.preventDefault();$('authError').textContent='';
  const username=$('username').value.trim(),password=$('password').value;
  try{
    const r=await api(register?'register':'login',{username,password});state.csrf=r.csrf;
    try{await window.voiceyDesktop.setRememberedLogin({username,password,remember:$('desktopRemember').checked});}
    catch(err){toast('Signed in, but saving Remember me failed: '+err.message);}
    await boot();
  }catch(e){$('authError').textContent=e.message;}
};

// Keep microphone/WebRTC alive by leaving the voice page open when an owner
// enters the Admin Dashboard. No pagehide is dispatched on this tab.
$('adminNav').addEventListener('click',event=>{
 if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 const panel=window.open('/admin','voicey_admin');
 if(panel)panel.focus();else toast('Allow popups to open Admin without leaving voice.');
});
$('logout').onclick=async()=>{
  await leaveVoice();
  try{await window.voiceyDesktop.setRememberedLogin({remember:false});}catch(e){console.warn('Could not forget credential:',e);}
  try{await api('logout',{});}catch{}location.reload();
};
$('mobileMenu').onclick=()=>document.querySelector('.sidebar').classList.toggle('open');
function openShopChannel(){const r=state.rooms.find(x=>x.name==='shop'&&x.kind==='text');if(r)selectRoom(Number(r.id));else toast('Shop is unavailable. Please refresh Voicey.');}
$('openShop').onclick=openShopChannel;
$('gamesNav').onclick=openGamesHome;
$('leaderboardNav').onclick=()=>openLeaderboard();
$('shopNav').onclick=()=>openShopChannel();
$('leaderboardRefresh').onclick=()=>refreshLeaderboard().catch(e=>toast(e.message));
$('backGamesSlots').onclick=openGamesHome;
$('backGamesArcade').onclick=openGamesHome;
$('backGamesHiLo').onclick=openGamesHome;
$('gamesFeatured').onclick=()=>openGameView('plinko');
$('walletBadge').onclick=openShopChannel;
$('walletBadge').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openShopChannel();}};
for(const button of document.querySelectorAll('[data-create]'))button.onclick=async()=>{const kind=button.dataset.create;const name=prompt('New '+kind+' channel name (2–32 characters):');if(name===null)return;try{const r=await api('create_room',{name,kind});await loadRooms();if(kind==='text')selectRoom(r.id);else {selectVoiceRoom(r.id);joinVoice(Number(r.id));}}catch(e){toast(e.message);}};
$('screenShareButton').onclick=()=>state.screenStream?stopScreenShare():startScreenShare();
$('screenCloseButton').onclick=stopWatchingScreen;
$('screenRetryButton').onclick=()=>{if(!state.watchingId)return toast('Open a stream first.');const id=state.watchingId,entry=state.peers.get(id);if(id===Number(state.user?.id)){watchScreen(id);return;}if(entry?.control?.readyState==='open')entry.control.send(JSON.stringify({type:'screen-resync'}));watchScreen(id);toast('Requested stream reconnection.');};
$('screenVideo').addEventListener('playing',()=>{$('screenViewerHelp').classList.add('hidden');});
$('screenVideo').addEventListener('resize',()=>{if($('screenVideo').videoWidth>0)$('screenViewerHelp').classList.add('hidden');});
$('screenVideo').addEventListener('waiting',()=>{if(state.watchingId!==null){$('screenViewerHelp').classList.remove('hidden');$('screenViewerHelp').textContent='Buffering screen video…';}});
$('screenFullButton').onclick=()=>{if($('screenVideo').requestFullscreen)$('screenVideo').requestFullscreen().catch(()=>{});};
$('voiceJoinButton').onclick=()=>{if(state.voiceRoom===state.selectedVoice)leaveVoice();else if(state.selectedVoice)joinVoice(state.selectedVoice);};
$('muteButton').onclick=toggleMic;
$('soundButton').onclick=enableSound;
$('voiceSoundButton').onclick=enableSound;
$('voiceRetryButton').onclick=async()=>{
 if(state.busy)return;
 const room=state.voiceRoom||state.selectedVoice;
 if(!room)return toast('Choose a voice channel first.');
 toast('Reconnecting to the voice channel…');
 if(state.voiceRoom)await leaveVoice();
 await joinVoice(room);
};
$('leaveButton').onclick=leaveVoice;
$('disconnectMini').onclick=leaveVoice;
$('myMicIndicator').onclick=()=>{if(!state.voiceRoom)toast('Click a voice channel to connect.');else toggleMic();};
$('myName').addEventListener('click',e=>openUserMenu(state.user,e.clientX,e.clientY));
$('myName').addEventListener('contextmenu',e=>{e.preventDefault();openUserMenu(state.user,e.clientX,e.clientY);});
$('myAvatar').addEventListener('click',e=>openUserMenu(state.user,e.clientX,e.clientY));
$('myAvatar').addEventListener('contextmenu',e=>{e.preventDefault();openUserMenu(state.user,e.clientX,e.clientY);});
let chatImageFile=null,chatImageObjectUrl=null;
function clearChatImage(){chatImageFile=null;$('chatImageInput').value='';$('imageDraft').classList.add('hidden');$('imageDraftPreview').removeAttribute('src');$('imageDraftPreview').style.display='none';if(chatImageObjectUrl)URL.revokeObjectURL(chatImageObjectUrl);chatImageObjectUrl=null;}
$('chatImageInput').onchange=()=>{const file=$('chatImageInput').files?.[0];if(!file)return;
 if(!file.size||file.size>31457280){toast('Choose any file up to 30 MB (the server may have a lower upload limit).');clearChatImage();return;}
 clearChatImage();chatImageFile=file;const previewable=['image/png','image/jpeg','image/webp','image/gif'].includes(file.type);if(previewable){chatImageObjectUrl=URL.createObjectURL(file);$('imageDraftPreview').src=chatImageObjectUrl;$('imageDraftPreview').style.display='block';}
 $('imageDraftName').textContent=file.name+' · '+(file.size/1048576).toFixed(2)+' MB';$('imageDraft').classList.remove('hidden');};
$('imageDraftClear').onclick=clearChatImage;
$('attachInfo').onclick=()=>{if(state.view!=='text')return toast('Open a text channel to share files.');$('chatImageInput').click();};
$('chatImageModalClose').onclick=()=>{$('chatImageModal').classList.add('hidden');$('chatImageModalImg').removeAttribute('src');};
$('chatImageModal').onclick=e=>{if(e.target===$('chatImageModal'))$('chatImageModalClose').click();};
$('messageForm').onsubmit=async e=>{e.preventDefault();const input=$('messageInput'),text=input.value.trim();if((!text&&!chatImageFile)||!state.room||state.view!=='text')return;
 const btn=$('sendButton');btn.disabled=true;
 try{
  if(chatImageFile){const form=new FormData();form.append('room',String(state.room));form.append('body',text);form.append('reply_to',String(state.replyTo||0));form.append('attachment',chatImageFile);
   const res=await fetch('index.php?api=send_attachment',{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':state.csrf},body:form});const result=await res.json();if(!res.ok||!result.ok)throw Error(result.error||'Upload failed');clearChatImage();
  }else await api('send',{room:state.room,body:text,reply_to:state.replyTo});
  input.value='';state.replyTo=null;$('replyBar').classList.add('hidden');await pollMessages();
 }catch(err){toast(err.message);}finally{btn.disabled=false;}
};
$('messageInput').addEventListener('input',()=>{const now=Date.now();if(state.room&&state.view==='text'&&now-state.lastTyping>1800){state.lastTyping=now;api('typing',{room:state.room}).catch(()=>{});}const area=$('messageInput');area.style.height='auto';area.style.height=Math.min(area.scrollHeight,180)+'px';});
$('messageInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('messageForm').requestSubmit();}});
$('cancelReply').onclick=()=>{state.replyTo=null;$('replyBar').classList.add('hidden');};
function openEmojiPicker(id=null){const picker=$('emojiPicker');picker.replaceChildren();for(const emoji of EMOJIS){const b=el('button','',emoji);b.onclick=async()=>{picker.classList.add('hidden');if(id){try{await api('react',{id,emoji});await refreshMessages();}catch(e){toast(e.message);}}else{const input=$('messageInput');input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end');input.focus();}};picker.append(b);}picker.classList.toggle('hidden');}
$('emojiButton').onclick=()=>openEmojiPicker();
$('searchButton').onclick=async()=>{const q=$('searchInput').value.trim();if(q.length<2){toast('Type at least 2 characters to search.');return;}try{const r=await api('search',null,{room:state.room,q});const panel=$('searchResults');panel.replaceChildren();const head=el('div','search-header',`Search: “${q}” (${r.messages.length})`);const close=el('button','','✕');close.onclick=()=>panel.classList.add('hidden');head.append(close);panel.append(head);for(const m of r.messages){const row=el('div','search-result');row.append(el('b','',m.username),el('p','',m.body));row.onclick=()=>{panel.classList.add('hidden');const node=$('messages').querySelector(`[data-message-id="${Number(m.id)}"]`);if(node){node.scrollIntoView({block:'center',behavior:'smooth'});node.classList.add('flash');setTimeout(()=>node.classList.remove('flash'),1400);}};panel.append(row);}panel.classList.remove('hidden');}catch(e){toast(e.message);}};
$('searchInput').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('searchButton').click();}};
$('toggleMembers').onclick=()=>$('membersPanel').classList.toggle('closed');
$('notificationButton').onclick=()=>{if('Notification' in window)Notification.requestPermission().then(s=>toast(s==='granted'?'Notifications enabled':'Notifications unavailable'));else toast('Notifications unavailable.');};
// Chat image attachment controls are configured above.
$('railHelp').onclick=()=>toast('Voicey: private voice and text community.');
document.addEventListener('pointerdown',e=>{if(state.audioContext?.state==='suspended')state.audioContext.resume().catch(()=>{});if(!$('userContextMenu').contains(e.target))closeUserMenu();if(!$('channelContextMenu').contains(e.target))closeChannelMenu();if(!$('emojiPicker').contains(e.target)&&e.target!==$('emojiButton'))$('emojiPicker').classList.add('hidden');});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeUserMenu();closeChannelMenu();$('emojiPicker').classList.add('hidden');}});
document.addEventListener('scroll',e=>{if(!e.target.closest?.('#userContextMenu'))closeUserMenu();if(!e.target.closest?.('#channelContextMenu'))closeChannelMenu();},true);
window.addEventListener('pagehide',()=>{if(!state.voiceToken)return;fetch('index.php?api=voice_leave',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({voice_token:state.voiceToken}),credentials:'same-origin',keepalive:true}).catch(()=>{});});

// Hi-Lo v2: all balances, bets, outcomes and multipliers come from the server.
let hiloBusy=false,hiloSnapshot=null,hiloRequestEpoch=0,hiloLastResult='';
const hiloMoney=cents=>'$'+(Number(cents||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const hiloRank=n=>['','A','2','3','4','5','6','7','8','9','10','J','Q','K'][Number(n)]||'?';
const HILO_SUITS=['♠','♥','♣','♦'];
function drawHiloCard(rank,suit=0,small=false){
 const symbol=HILO_SUITS[Number(suit)]||'♠';
 const face=el('div',small?'hilo-small-card':'hilo-card-face');
 face.classList.add((suit===1||suit===3)?'hilo-red-card':'hilo-black-card');
 const corner=el('div','hilo-card-corner');corner.append(el('b','',hiloRank(rank)),el('span','',symbol));
 const center=el('div','hilo-card-center',symbol);
 const lower=el('div','hilo-card-corner hilo-card-bottom');lower.append(el('b','',hiloRank(rank)),el('span','',symbol));
 face.append(corner,center,lower);
 face.setAttribute('aria-label',hiloRank(rank)+' of '+['spades','hearts','clubs','diamonds'][Number(suit)||0]);
 return face;
}
function paintHilo(r){
 if(!state.user||!r)return;
 const g=r.game,last=r.last_game,active=Boolean(g),view=g||last;
 updateWalletBadge(r.balance_cents);
 $('hiloBalance').textContent=hiloMoney(r.balance_cents);
 $('hiloWalletInline').textContent=hiloMoney(r.balance_cents);
 $('hiloStart').classList.toggle('hidden',active);
 $('hiloActions').classList.toggle('hidden',!active);
 $('hiloPlay').disabled=hiloBusy || active || Number(r.balance_cents)<100;
 $('hiloPlay').textContent=hiloBusy?'Processing…':!active&&last?.status==='lost'?'Place Bet Again':'Deal Cards · Place Bet';
 $('hiloHalf').disabled=hiloBusy||active;
 $('hiloDouble').disabled=hiloBusy||active;
 $('hiloMax').disabled=hiloBusy||active;
 for(const btn of document.querySelectorAll('[data-hilo-bet]'))btn.disabled=hiloBusy||active;
 $('hiloBetDisplay').textContent=active?hiloMoney(g.bet_cents):(last?hiloMoney(last.bet_cents):'—');
 $('hiloMultiplier').textContent=active?(g.multiplier/1e6).toFixed(2)+'×':last?.status==='cashed_out'?(last.multiplier/1e6).toFixed(2)+'×':'1.00×';
 $('hiloPotential').textContent=active?hiloMoney(Math.floor(g.bet_cents*g.multiplier/1e6)):last?.status==='cashed_out'?hiloMoney(last.payout_cents):'—';
 $('hiloStageCounter').textContent=active?`${g.rounds} predictions · ${g.skips} skips`:'No active round';
 const card=$('hiloCard');card.replaceChildren();
 card.className='hilo-card';
 if(view){card.append(drawHiloCard(view.card,view.suit));card.classList.toggle('hilo-card-lost',!active&&last.status==='lost');}
 else {card.append(el('span','hilo-card-back','♠'));card.classList.add('hilo-card-blank');}
 const trail=$('hiloTrail');trail.replaceChildren();
 const cards=view?.cards||[];
 if(cards.length){for(const item of cards.slice(-13)){const wrapper=el('div','hilo-trail-card');wrapper.append(drawHiloCard(item.rank,item.suit,true));if(item.outcome==='win')wrapper.classList.add('hilo-trail-win');if(item.outcome==='lose')wrapper.classList.add('hilo-trail-lost');if(item.outcome==='skip')wrapper.classList.add('hilo-trail-skip');wrapper.title='Card '+hiloRank(item.rank)+' · '+(item.outcome||'dealt');trail.append(wrapper);}}
 else trail.append(el('span','hilo-trail-empty','Card history appears here after you start'));
 const message=$('hiloMessage');
 const outcome=$('hiloOutcome');outcome.replaceChildren();outcome.className='hilo-outcome hidden';
 if(active){
  // Edge ranks have no tie protection; other ranks include the matching rank.
  const edgeRank=g.card===1||g.card===13;
  const high=13-g.card+(edgeRank?0:1),low=g.card-1+(edgeRank?0:1);
  const pHigh=high/13*100,pLow=low/13*100;
  $('hiloHigher').disabled=hiloBusy||high===0;
  $('hiloLower').disabled=hiloBusy||low===0;
  $('hiloEqual').disabled=hiloBusy;
  $('hiloCashout').disabled=hiloBusy||g.rounds<1;
  $('hiloSkip').disabled=hiloBusy||g.skips>=52;
  $('hiloHigher').replaceChildren(edgeRank?'↑ Higher':'↑ Higher or Same',el('span','',pHigh.toFixed(2)+'% · '+(high?(13*.97/high).toFixed(2)+'×':'—')));
  $('hiloLower').replaceChildren(edgeRank?'↓ Lower':'↓ Lower or Same',el('span','',pLow.toFixed(2)+'% · '+(low?(13*.97/low).toFixed(2)+'×':'—')));
  $('hiloEqual').replaceChildren('＝ Equal',el('span','',(100/13).toFixed(2)+'% · 12.61×'));
  $('hiloSkips').textContent=g.skips+' / 52';
  $('hiloCashout').textContent=g.rounds>0?'Cash Out '+hiloMoney(Math.floor(g.bet_cents*g.multiplier/1e6)):'Cash Out · Win First';
  $('hiloChances').textContent=`Higher${edgeRank?'':' / Same'} ${(pHigh).toFixed(1)}% · Lower${edgeRank?'':' / Same'} ${(pLow).toFixed(1)}% · Equal ${(100/13).toFixed(1)}%${edgeRank?' · Ace / King ties lose on Higher and Lower':''}`;
  message.textContent=hiloLastResult||'Will the next card be higher, lower, or equal?';
 }else{
  $('hiloChances').textContent='2–Queen: ties win Higher / Lower · Ace & King: ties lose';
  message.textContent=hiloLastResult||(last?.status==='lost'?'Your previous guess lost. You can bet again.':'Set your bet amount and deal a card.');
  if(last){
   outcome.classList.remove('hidden');outcome.classList.toggle('hilo-outcome-loss',last.status==='lost');outcome.classList.toggle('hilo-outcome-win',last.status==='cashed_out');
   outcome.append(el('b','',last.status==='lost'?'Round Lost':last.status==='cashed_out'?'Cashed Out':'Round Finished'),el('span','',last.status==='lost'?`Bet ${hiloMoney(last.bet_cents)} · Ready for your next bet`:`Payout ${hiloMoney(last.payout_cents)}`));
  }
 }
 $('hiloRefill').classList.add('hidden');
 $('hiloRefill').disabled=hiloBusy||!r.refill_available;
 const nextTime=new Date(Number(r.refill_at)*1000);
 $('hiloRefillHint').textContent=Number(r.balance_cents)<100?'Out of credits? Ask Son to add virtual dollars from the shop.':'';
 const history=$('hiloHistory');history.replaceChildren();
 for(const h of r.history||[]){
  const row=el('div','hilo-history-row');
  const info=el('div','hilo-history-info');info.append(el('b','',h.status==='cashed_out'?'Cashed Out':'Lost'),el('small','',new Date(Number(h.created_at)*1000).toLocaleString()+' · '+h.rounds+' guesses'));
  const wager=el('div','hilo-history-wager',hiloMoney(h.bet_cents));
  const payout=el('b',h.status==='cashed_out'?'hilo-win':'hilo-loss',h.status==='cashed_out'? '+'+hiloMoney(h.payout_cents):'-'+hiloMoney(h.bet_cents));
  row.append(info,wager,payout);history.append(row);
 }
 if(!history.children.length)history.append(el('p','hilo-empty-history','No completed rounds yet. Make your first prediction!'));
 $('hiloSoundToggle').textContent=soundFX.gameEnabled?'♫ Sound On':'♩ Sound Off';
 $('hiloSoundToggle').setAttribute('aria-pressed',String(soundFX.gameEnabled));
}
async function refreshHilo(response=null){
 if(!state.user)return;
 const epoch=hiloRequestEpoch;
 const r=response||await api('hilo_state');
 if(!response&&(epoch!==hiloRequestEpoch||hiloBusy))return;
 hiloSnapshot=r;paintHilo(r);
}
async function hiloAction(action,payload={}){
 if(hiloBusy)return;
 hiloBusy=true;++hiloRequestEpoch;if(hiloSnapshot)paintHilo(hiloSnapshot);
 try{
  const result=await api(action,payload);
  if(action==='hilo_start')hiloLastResult='Card dealt. Predict the next card!';
  else if(action==='hilo_skip')hiloLastResult='Card skipped. Your multiplier stays the same.';
  else if(action==='hilo_refill')hiloLastResult='Free virtual dollars claimed. Enjoy your game!';
  else if(action==='hilo_guess'){
   hiloLastResult=result.event?.kind==='win'?'Correct guess! Keep going or cash out.':'Wrong guess, or an Ace/King tie. Your bet was lost. Place another bet!';
  }else if(action==='hilo_cashout')hiloLastResult='Cashed out '+hiloMoney(result.event?.payout_cents)+' virtual dollars!';
  hiloSnapshot=result;paintHilo(result);
  soundCue(result.event?.kind||'deal');
  if(['deal','win','lose','skip','cashout'].includes(result.event?.kind||'')){
   const card=$('hiloCard');card.classList.remove('hilo-flipping');void card.offsetWidth;card.classList.add('hilo-flipping');
  }
 }catch(e){toast(e.message);try{await refreshHilo();}catch{}}
 finally{hiloBusy=false;if(hiloSnapshot)paintHilo(hiloSnapshot);}
}
$('hiloPlay').onclick=()=>{
 const dollars=Number($('hiloWager').value),cents=Math.round(dollars*100);
 if(!Number.isFinite(dollars)||!Number.isSafeInteger(cents)||Math.abs(dollars*100-cents)>0.001||cents<100){toast('Enter a bet of at least $1.00, with no more than two decimals.');return;}
 hiloAction('hilo_start',{bet_cents:cents});
};
$('hiloHigher').onclick=()=>hiloAction('hilo_guess',{direction:'higher'});
$('hiloLower').onclick=()=>hiloAction('hilo_guess',{direction:'lower'});
$('hiloEqual').onclick=()=>hiloAction('hilo_guess',{direction:'equal'});
$('hiloCashout').onclick=()=>hiloAction('hilo_cashout');
$('hiloSkip').onclick=()=>hiloAction('hilo_skip');
$('hiloRefill').onclick=()=>hiloAction('hilo_refill');
$('hiloHalf').onclick=()=>{$('hiloWager').value=(Math.max(1,Number($('hiloWager').value||1)/2)).toFixed(2);soundCue('skip');};
$('hiloDouble').onclick=()=>{$('hiloWager').value=(Math.min(Number(hiloSnapshot?.balance_cents||0)/100,Number($('hiloWager').value||1)*2)).toFixed(2);soundCue('skip');};
$('hiloMax').onclick=()=>{if(!hiloSnapshot)return;const max=hiloSnapshot.balance_cents/100;if(max>=1)$('hiloWager').value=max.toFixed(2);else toast('You need $1.00 to place a bet.');};
for(const btn of document.querySelectorAll('[data-hilo-bet]'))btn.onclick=()=>{$('hiloWager').value=Number(btn.dataset.hiloBet).toFixed(2);soundCue('skip');};
$('hiloSoundToggle').onclick=()=>{soundFX.gameEnabled=!soundFX.gameEnabled;try{localStorage.setItem('rv_hilo_sound',soundFX.gameEnabled?'on':'off');}catch{}$('hiloSoundToggle').textContent=soundFX.gameEnabled?'♫ Sound On':'♩ Sound Off';$('hiloSoundToggle').setAttribute('aria-pressed',String(soundFX.gameEnabled));if(soundFX.gameEnabled)soundCue('deal');};
setInterval(()=>{if(state.user&&!hiloBusy)refreshHilo().catch(()=>{});},12000);



// Server-backed virtual currency cosmetics shop. The frontend never supplies a price.
let shopSnapshot=null,shopBusy=false;
function updateWalletBadge(cents){$('walletBadge').textContent='💵 '+hiloMoney(cents)+' · Virtual';}
function paintShop(info){
 if(!info||!state.user)return;
 shopSnapshot=info;updateWalletBadge(info.balance_cents);$('shopBalance').textContent=hiloMoney(info.balance_cents);
 const catalog=info.catalog||[],owned=new Set(info.owned||[]),current=info.equipped||{style:'none',badge:'none'};
 state.user.style=current.style;state.user.badge=current.badge;
 state.memberDirectory.set(Number(state.user.id),{...state.memberDirectory.get(Number(state.user.id)),...state.user});
 applyMyCosmetics();
 for(const kind of ['style','badge']){
  const target=$(kind==='style'?'shopStyleItems':'shopBadgeItems');target.replaceChildren();
  for(const item of catalog.filter(x=>x.kind===kind)){
   const has=owned.has(item.id),equipped=current[kind]===item.id,affordable=Number(info.balance_cents)>=Number(item.price_cents);
   const tier=Number(item.price_cents)>=10000000?'mythic':Number(item.price_cents)>=5000000?'rare':'standard';const box=el('article','shop-item shop-tier-'+tier+(equipped?' equipped':''));
   const top=el('div','shop-item-top');
   const sample=el('span','shop-sample');
   if(kind==='style'){sample.textContent='Sonlicious';nameDecor(sample,{style:item.id,badge:'none'});}
   else{sample.textContent=BADGE_ICONS[item.id]||'✦';sample.classList.add('shop-icon-sample');}
   top.append(sample,el('span','shop-item-kind',tier==='mythic'?'✦ MYTHIC · 100K':tier==='rare'?'◆ RARE · 50K':kind==='style'?'NAME FX':'BADGE'));
   box.append(top,el('h3','',item.label),el('p','',item.description));
   const bottom=el('div','shop-item-footer');bottom.append(el('b','shop-item-price',has?'OWNED':hiloMoney(item.price_cents)));
   const btn=el('button','shop-purchase'+(equipped?' is-equipped':''),equipped?'Equipped':has?'Equip':affordable?'Buy':'Not enough $');
   btn.type='button';btn.disabled=shopBusy||equipped||(!has&&!affordable);
   btn.onclick=()=>shopAction(has?'shop_equip':'shop_buy',has?{item_id:item.id,kind}:{item_id:item.id},has?'Equipped '+item.label:'Purchased '+item.label);
   bottom.append(btn);box.append(bottom);target.append(box);
  }
 }
 $('shopClearStyle').disabled=shopBusy||current.style==='none';
 $('shopClearBadge').disabled=shopBusy||current.badge==='none';

}
function hiloMoneySigned(cents){return (Number(cents)<0?'-':'')+hiloMoney(Math.abs(Number(cents)));}
async function refreshShop(){if(!state.user||shopBusy)return;const r=await api('shop_state');if(!shopBusy)paintShop(r);}
async function shopAction(endpoint,data,success){
 if(shopBusy)return;
 shopBusy=true;if(shopSnapshot)paintShop(shopSnapshot);
 try{
  const res=await api(endpoint,data);shopBusy=false;paintShop(res);
  if(success)toast(success);soundCue('cashout');
  await Promise.all([loadMembers(),loadRooms(),refreshMessages()]);
 }catch(err){shopBusy=false;toast(err.message);if(shopSnapshot)paintShop(shopSnapshot);}
}
$('shopClearStyle').onclick=()=>shopAction('shop_equip',{kind:'style',item_id:'none'},'Name effect removed');
$('shopClearBadge').onclick=()=>shopAction('shop_equip',{kind:'badge',item_id:'none'},'Badge removed');
setInterval(()=>{if(state.user&&state.view==='shop'&&!shopBusy)refreshShop().catch(()=>{});},12000);

(async()=>{try{await boot();}catch(e){
 console.error('Unable to check login session:',e);
 $('authError').textContent='Unable to reach your account session. Please refresh the page; do not create a new account.';
 // A failed network request is not proof that the user signed out.
 const screen=document.getElementById('rvBootScreen');
 if(screen){screen.querySelector('.rv-boot-caption').textContent='CONNECTION UNAVAILABLE · REFRESH TO RETRY';screen.classList.add('rv-boot-error');}

}})();
// Navigating back from /admin can restore the page from browser history.
// Refresh the session on return without signing out or clearing cookies.
window.addEventListener('pageshow',event=>{
 if(!event.persisted)return;
 api('session').then(r=>{
  state.csrf=r.csrf;
  if(!r.user){state.user=null;authVisible(true);return;}
  state.user=r.user;
  $('adminNav').classList.toggle('hidden',!r.user.is_admin);
  authVisible(false);
 }).catch(e=>console.warn('Session check after admin:',e));
});
setInterval(()=>{if(state.user&&state.view==='text')pollMessages().catch(()=>{});},1800);
setInterval(()=>{if(state.user)loadRooms().catch(()=>{});},3100);
setInterval(()=>{if(state.user)loadMembers().catch(()=>{});},6500);
setInterval(()=>{if(state.user&&state.view==='text')refreshMessages().catch(()=>{});},10000);
setInterval(voiceTick,190);
setInterval(async()=>{if(!state.user||state.view!=='text'||!state.room)return;try{const r=await api('typing_status',null,{room:state.room});$('typingLine').textContent=r.names.length?r.names.join(', ')+(r.names.length===1?' is typing…':' are typing…'):'';}catch{}},2200);


// Voicey 12 privacy panel. The backend—not JavaScript—encrypts stored data.
(()=>{
 const modal=$('securityModal'),open=$('securityButton'),close=$('closeSecurity'),done=$('securityDone');
 if(!modal||!open||!close||!done)return;
 const update=async()=>{
  try{
   const data=await api('security_status');
   const admin=$('securityMigration');admin.classList.toggle('hidden',!data.migration_admin);
   if(data.migration_admin){
    const leftMsg=Number(data.pending_messages||0),leftFiles=Number(data.pending_files||0);
    $('securityMigrationText').textContent=leftMsg||leftFiles
      ?`${leftMsg.toLocaleString()} older chat messages and ${leftFiles.toLocaleString()} older attachments remain to encrypt. New content is encrypted immediately.`
      :'All tracked legacy messages and attachments have been encrypted at rest.';
    $('securityMigrateButton').disabled=!(leftMsg||leftFiles);
   }
  }catch(err){if($('securityMigrationText'))$('securityMigrationText').textContent='Unable to check migration status: '+err.message;}
 };
 const hide=()=>{modal.classList.add('hidden');open.focus();};
 open.onclick=()=>{modal.classList.remove('hidden');close.focus();update();};
 close.onclick=hide;done.onclick=hide;
 modal.addEventListener('click',ev=>{if(ev.target===modal)hide();});
 document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&!modal.classList.contains('hidden'))hide();});
 $('securityPasswordForm').onsubmit=async ev=>{
  ev.preventDefault();
  const current_password=$('securityCurrentPassword').value,new_password=$('securityNewPassword').value;
  const btn=$('securityPasswordForm').querySelector('button[type=submit]');
  btn.disabled=true;
  try { await api('security_password_change',{current_password,new_password});
    $('securityCurrentPassword').value='';$('securityNewPassword').value='';
    toast('Password updated. Use your new password at the next login.');
  } catch(err) {toast(err.message);} finally {btn.disabled=false;}
 };
 $('securityMigrateButton').onclick=async()=>{
  const btn=$('securityMigrateButton');btn.disabled=true;btn.textContent='Encrypting…';
  try{await api('security_migrate',{});await update();}
  catch(err){toast('Encryption migration: '+err.message);}
  finally{btn.textContent='Encrypt next batch';}
 };
})();

// Preserve the site's monogram when the optional external brand photo is unavailable.
document.querySelectorAll('.raza-brand-image').forEach(image=>{
  image.addEventListener('error',()=>{image.hidden=true;});
  if(image.complete && image.naturalWidth===0)image.hidden=true;
});

// Direct /admin requests redirect here until an admin is logged in.
if(new URLSearchParams(location.search).has('admin')){
  window.addEventListener('load',()=>{
    if(!document.querySelector('#adminLoginHint')){
      const note=document.createElement('div');
      note.id='adminLoginHint';
      note.textContent='Admin access: sign in with your Owner/Admin account, then open Admin Panel in the sidebar.';
      note.style.cssText='position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:99999;background:#202437;color:#fff;padding:12px 18px;border:1px solid #646c91;border-radius:12px;max-width:90vw;text-align:center;box-shadow:0 4px 20px #0007';
      document.body.append(note);
      setTimeout(()=>note.remove(),12000);
    }
  });
}
