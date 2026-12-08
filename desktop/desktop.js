(()=>{
 'use strict';
 if(!window.voiceyDesktop?.enabled)return;
 const api=window.voiceyDesktop;let current=null,dismissed=null;
 function promptUpdate(release){
  if(!release?.buildNumber||Number(release.buildNumber)===Number(dismissed))return;
  current=release;let box=document.getElementById('voicey-desktop-update');
  if(!box){box=document.createElement('div');box.id='voicey-desktop-update';document.body.appendChild(box);}
  box.innerHTML=`<section class="panel" role="dialog" aria-modal="true"><small>VOICEY · WINDOWS UPDATE</small><h2>New desktop build available</h2><p>Install the latest Windows app update. Your account and settings are preserved. Updating disconnects an active voice call.</p><div class="versions"><div><small>CURRENT BUILD</small><div id="currentBuild"></div></div><div>→</div><div><small>NEW BUILD</small><div id="newBuild"></div></div></div><p id="updateProgress" role="status"></p><div class="buttons"><button id="updateLater">Later</button><button class="install" id="updateInstall">Install and restart</button></div></section>`;
  box.querySelector('#currentBuild').textContent=String(release.currentBuild);
  box.querySelector('#newBuild').textContent=String(release.buildNumber);
  box.querySelector('#updateLater').onclick=()=>{dismissed=release.buildNumber;box.remove();};
  box.querySelector('#updateInstall').onclick=async()=>{const button=box.querySelector('#updateInstall');button.disabled=true;button.textContent='Downloading…';box.querySelector('#updateProgress').textContent='Downloading and verifying Voicey setup…';try{await api.installDesktopUpdate();}catch(e){box.querySelector('#updateProgress').textContent=e.message;button.disabled=false;button.textContent='Try again';}};
 }
 api.onDesktopUpdate(promptUpdate);
 api.getUpdateStatus().then(s=>{if(s?.available)promptUpdate(s.release);}).catch(()=>{});
 api.getAppInfo().then(info=>{if(!document.querySelector('.sidebar'))return;const mark=document.createElement('small');mark.className='desktop-version';mark.textContent=`VOICEY DESKTOP · ${info.version}`;document.body.appendChild(mark);}).catch(()=>{});
 api.onToggleMicrophone?.(()=>document.getElementById('myMicIndicator')?.click());
})();