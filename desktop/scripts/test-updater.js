'use strict';
const assert=require('node:assert/strict');
const {createUpdater,validRepo,VOICEY_RELEASE_REPO}=require('../updater');
assert.equal(VOICEY_RELEASE_REPO,'sonliciouz-sys/voice-chat-app');
assert(validRepo('example/Voicey'));
assert(!validRepo('example/Voicey/evil'));
assert(!validRepo('https://github.com/example/Voicey'));
const old=global.fetch;
let calls=0, notified=null;
global.fetch=async (url)=>{
 calls++;
 assert(String(url).includes('/repos/sonliciouz-sys/voice-chat-app/releases/latest'));
 return {ok:true,json:async()=>({tag_name:'voicey-desktop-123',assets:[
   {name:'Voicey-Setup-Windows-x64.exe',browser_download_url:'https://github.com/sonliciouz-sys/voice-chat-app/releases/download/voicey-desktop-123/Voicey-Setup-Windows-x64.exe'},
   {name:'Voicey-Setup-Windows-x64.exe.sha256',browser_download_url:'https://github.com/sonliciouz-sys/voice-chat-app/releases/download/voicey-desktop-123/Voicey-Setup-Windows-x64.exe.sha256'}
 ]})};
};
const updater=createUpdater({app:{},onAvailable:r=>notified=r});
(async()=>{
 const status=updater.status();
 assert.equal(status.repository,'sonliciouz-sys/voice-chat-app');
 assert.equal(status.enabled,true);
 const result=await updater.check();
 assert(result.available);assert.equal(result.release.buildNumber,123);
 assert.equal(notified.buildNumber,123);assert.equal(calls,1);
 assert.equal(typeof updater.configure,'undefined'); // No configuration step for end users.
 console.log('Desktop updater: preconfigured repository, GitHub release parsing, build comparison and popup event PASS');
 global.fetch=old;
})().catch(e=>{console.error(e);global.fetch=old;process.exit(1);});
