(async()=>{
  const $=id=>document.getElementById(id),api=window.voiceyDesktop;
  try{
    const status=await api.getUpdateStatus();
    $('build').textContent='Installed Windows build: '+status.currentBuild;
    $('status').textContent=status.available?'New build '+status.release.buildNumber+' available in Voicey.':'Voicey checks for updates automatically while running.';
  }catch(e){$('status').textContent=e.message;}
  $('check').onclick=async()=>{
    $('check').disabled=true;$('status').textContent='Checking official GitHub Releases…';
    try{const s=await api.checkForDesktopUpdate();$('status').textContent=s.available?'New desktop build '+s.release.buildNumber+' is available. Return to Voicey to install.':'You are on the latest published desktop build.';}
    catch(e){$('status').textContent=e.message;}
    finally{$('check').disabled=false;}
  };
})();
