'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
function validRepo(value){return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(value)&&!value.includes('..');}
function getEmbeddedConfig(){try{return JSON.parse(fs.readFileSync(path.join(__dirname,'update-config.json'),'utf8'));}catch{return {};}}
const VOICEY_RELEASE_REPO='sonliciouz-sys/voice-chat-app';
function createUpdater({app,onAvailable}){
 const built=getEmbeddedConfig();let release=null,lastError='',timer=null,checking=null;
 const currentBuild=Number(built.buildNumber||0);
 function repository(){return VOICEY_RELEASE_REPO;} // Fixed for every installed Voicey client, irrespective of older saved settings.
 function status(){return {repository:repository(),currentBuild,available:!!release,release,lastError,enabled:!!repository()};}

 async function fetchJSON(url){const res=await fetch(url,{headers:{'Accept':'application/vnd.github+json','User-Agent':'Voicey-Desktop-Updater'},signal:AbortSignal.timeout(15000),cache:'no-store'});if(!res.ok)throw Error('GitHub returned HTTP '+res.status);return res.json();}
 async function check(showError=false){
  if(checking)return checking;
  const repo=repository();
  checking=(async()=>{
   try{
    const data=await fetchJSON('https://api.github.com/repos/'+repo+'/releases/latest');
    const match=/^voicey-desktop-(\d+)$/.exec(String(data.tag_name||''));
    if(!match)throw Error('The latest GitHub release is not a Voicey Windows build.');
    const buildNumber=Number(match[1]);
    const exe=(data.assets||[]).find(a=>a.name==='Voicey-Setup-Windows-x64.exe');
    const sha=(data.assets||[]).find(a=>a.name==='Voicey-Setup-Windows-x64.exe.sha256');
    if(!exe||!sha)throw Error('The GitHub release does not include both the installer and its checksum.');
    // Only install builds newer than the one shipped in this application.
    if(buildNumber>currentBuild){const candidate={currentBuild,buildNumber,tag:data.tag_name,repository:repo,downloadUrl:exe.browser_download_url,checksumUrl:sha.browser_download_url};if(!release||release.buildNumber!==candidate.buildNumber){release=candidate;onAvailable(candidate);}}
    else release=null;
    lastError='';return status();
   }catch(e){lastError=e.message;if(showError)throw e;return status();}
   finally{checking=null;}
  })();return checking;
 }
 async function downloadWithLimit(url,limit){
   const start=new URL(url);if(start.protocol!=='https:'||!(['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com'].includes(start.hostname)||start.hostname.endsWith('.githubusercontent.com')))throw Error('Untrusted GitHub download location.');
   const response=await fetch(url,{headers:{'User-Agent':'Voicey-Desktop-Updater','Accept':'application/octet-stream'},signal:AbortSignal.timeout(180000),redirect:'follow'});
   const finalHost=new URL(response.url).hostname;
   if(!['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com'].includes(finalHost)&&!finalHost.endsWith('.githubusercontent.com'))throw Error('Untrusted download redirect.');
   if(!response.ok)throw Error('Download failed (HTTP '+response.status+')');
   if(Number(response.headers.get('content-length'))>limit)throw Error('Download exceeds safe limit.');
   const content=Buffer.from(await response.arrayBuffer());if(content.byteLength>limit)throw Error('Download is too large.');return content;
 }
 let installing=false;
 async function install(){
  if(installing)throw Error('An update is already being installed.');
  if(!release)throw Error('No newer Windows update available.');
  if(process.platform!=='win32'||!/^voicey\.exe$/i.test(path.basename(app.getPath('exe'))))throw Error('Windows updates require the installed Voicey app.');
  installing=true;
  try{
   const update=release;
   if(!validRepo(update.repository)||update.repository!==repository())throw Error('Update source changed. Check again.');
   const expectedPath='https://github.com/'+update.repository+'/releases/download/'+encodeURIComponent(update.tag)+'/';
   if(update.downloadUrl!==expectedPath+'Voicey-Setup-Windows-x64.exe'||update.checksumUrl!==expectedPath+'Voicey-Setup-Windows-x64.exe.sha256')throw Error('Unexpected GitHub release asset URL.');
   const [sha,data]=await Promise.all([downloadWithLimit(update.checksumUrl,1024),downloadWithLimit(update.downloadUrl,80*1024*1024)]);
   const expected=sha.toString('utf8').match(/^([a-f0-9]{64})\s+\*?Voicey-Setup-Windows-x64\.exe\s*$/i)?.[1]?.toLowerCase();
   if(!expected)throw Error('Invalid checksum published with the update.');
   const actual=crypto.createHash('sha256').update(data).digest('hex');if(actual!==expected)throw Error('Downloaded update failed SHA-256 integrity verification.');
   const folder=fs.mkdtempSync(path.join(os.tmpdir(),'voicey-verified-update-'));
   const file=path.join(folder,'Voicey-Setup-Windows-x64.exe');fs.writeFileSync(file,data);
   await new Promise((resolve,reject)=>{
     const child=spawn(file,['/autoupdate'],{detached:true,stdio:'ignore',windowsHide:true});
     child.once('error',reject);
     child.once('spawn',()=>{child.unref();resolve();});
   });
   setTimeout(()=>app.quit(),300);return {started:true};
  }finally{installing=false;}
 }
 return {start(){if(timer)return;setTimeout(()=>check().catch(()=>{}),5000);timer=setInterval(()=>check().catch(()=>{}),5*60*1000);},stop(){if(timer)clearInterval(timer);timer=null;},status,check,install};
}
module.exports={createUpdater,validRepo,VOICEY_RELEASE_REPO};
