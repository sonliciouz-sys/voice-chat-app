(()=>{
 'use strict';
 // The build embedded in the HTML is the version running in THIS tab,
 // not the latest value returned by the server. Never overwrite it.
 const loadedBuild=String(window.RAZA_BUILD||'').trim();
 if(!loadedBuild){console.warn('[Voicey] No page build marker; update detection unavailable.');return;}
 const shorten=s=>'v'+String(s||'unknown').slice(0,8);
 let latest='',dismissed='',popup=null;
 const comparison=(candidate,source)=>{
  const build=String(candidate||'').trim();
  if(!build||build===loadedBuild)return;
  if(build!==latest){latest=build;dismissed='';}
  // Inform same-origin tabs, without creating a storage-event loop.
  if(source!=='storage'){
   try{localStorage.setItem('voicey_deployed_build',JSON.stringify({build,time:Date.now()}));}catch{}
  }
  if(build===dismissed)return;
  showPopup();
 };
 function showPopup(){
  if(!popup){
   popup=document.createElement('div');
   popup.id='rv-update-backdrop';
   popup.innerHTML=`<section class="rv-update-card" role="dialog" aria-modal="true" aria-labelledby="rv-update-title">
     <div class="rv-update-icon">✦</div>
     <div class="rv-update-eyebrow">VOICEY · NEW BUILD DEPLOYED</div>
     <h2 id="rv-update-title">An update is ready</h2>
     <p>A new Voicey version is now live. Update to get the latest games, fixes and improvements.</p>
     <div class="rv-update-builds"><div><small>YOUR CURRENT BUILD</small><strong id="rv-old-build"></strong></div>
       <span class="rv-update-arrow" aria-hidden="true">→</span>
       <div><small>NEW LIVE BUILD</small><strong id="rv-new-build"></strong></div></div>
     <div class="rv-update-actions"><button id="rv-update-later" type="button">Later</button><button id="rv-update-now" type="button">↻ Update now</button></div>
     <div class="rv-update-note">Voice calls stay connected until you choose to update. Updating reloads the page and will disconnect the current call.</div>
   </section>`;
   document.body.appendChild(popup);
   popup.querySelector('#rv-update-later').addEventListener('click',()=>{
    dismissed=latest;popup.remove();popup=null;
   });
   popup.querySelector('#rv-update-now').addEventListener('click',()=>{
    // HTML isn't cached and assets use a per-build query string.
    // Reload only on request; don't terminate someone's active voice call.
    location.reload();
   });
  }
  popup.querySelector('#rv-old-build').textContent=shorten(loadedBuild);
  popup.querySelector('#rv-new-build').textContent=shorten(latest);
 }
 async function poll(){
  try{
   const response=await fetch('/version?nocache='+Date.now(),{
    cache:'no-store',credentials:'same-origin',headers:{'Accept':'application/json'}
   });
   if(!response.ok)return;
   const data=await response.json();
   if(data.ok&&data.build)comparison(data.build,'poll');
  }catch{/* An in-progress Render deployment is expected to disconnect temporarily. */}
 }
 // SSE provides push-style detection when the replacement Render instance starts.
 // Native EventSource reconnects after the old service is terminated.
 if(typeof EventSource==='function'){
  try{
   const stream=new EventSource('/events/build');
   stream.addEventListener('build',event=>{
    try{const data=JSON.parse(event.data);if(data.ok&&data.build)comparison(data.build,'sse');}catch{}
   });
   // When SSE is blocked by a network/proxy, periodic fetch still works.
   stream.addEventListener('error',()=>{poll();});
   window.addEventListener('pagehide',()=>stream.close(),{once:true});
  }catch{/* polling below remains available */}
 }
 // Poll even when hidden or AFK; never gate checks on document.visibilityState.
 // Background tabs can throttle timers, which SSE mitigates while running.
 setInterval(poll,20000);
 window.addEventListener('focus',poll);
 window.addEventListener('online',poll);
 window.addEventListener('pageshow',poll);
 document.addEventListener('visibilitychange',poll);
 window.addEventListener('storage',e=>{
  if(e.key!=='voicey_deployed_build'||!e.newValue)return;
  try{
   const payload=JSON.parse(e.newValue);
   if(Date.now()-Number(payload.time)<5*60*1000)comparison(payload.build,'storage');
  }catch{}
 });
 // The SSE connection sends the live build immediately. This extra poll
 // catches SSE-restricted setups without waiting for the first interval.
 poll();
})();
