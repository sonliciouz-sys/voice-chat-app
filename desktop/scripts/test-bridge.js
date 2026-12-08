'use strict';
// HTTP smoke test of the bundled UI and Render-compatible desktop bridge.
// For this test, the website's WebSocket signaling package is stubbed; media
// and native Electron controls require a real Windows desktop for verification.
const {spawn} = require('node:child_process');
const {mkdtempSync} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');
const {startBridge} = require('../bridge');
const backendPort = 39442;
const root = path.resolve(__dirname, '../..');
const data = mkdtempSync(path.join(os.tmpdir(),'voicey-desktop-test-'));
let backend, bridge;
const base = `http://127.0.0.1:${backendPort}`;
const setup = () => spawn(process.execPath, ['server.js'], {
  cwd:root, stdio:'pipe', env:{...process.env, PORT:String(backendPort),DATA_DIR:data,
    NODE_PATH:process.env.NODE_PATH || '/tmp/voicey-stub',NODE_ENV:'development'}
});
async function ready(){for(let k=0;k<100;k++) {try {const r=await fetch(base+'/healthz');if(r.ok)return;}catch{}await delay(75);}throw Error('Backend did not start');}
async function run(){
 backend=setup();backend.stdout.on('data',chunk=>console.log('Backend:',String(chunk)));backend.stderr.on('data',chunk=>console.log('Backend ERR:',String(chunk)));await ready();
 bridge=await startBridge({uiDir:path.resolve(root,'desktop','ui'),serverUrl:base});
 const initial=await fetch(bridge.origin+'/');
 assert.equal(initial.status,200);
 const html=await initial.text();
 assert.match(html,/Voicey/);
 assert.match(html,/desktop\.js/);
 assert.doesNotMatch(html,/__SESSION_CSRF__|__BUILD_ID__/);
 const csrf=JSON.parse(html.match(/window\.RAZA_CSRF\s*=\s*("[a-f0-9]+")/)[1]);
 const cookie=initial.headers.get('set-cookie').split(';')[0];
 assert.match(cookie,/razavoice_sid/);
 const session=await (await fetch(bridge.origin+'/api?api=session',{headers:{cookie}})).json();
 assert.equal(session.csrf,csrf);
 console.log('Bundled UI bootstrap, local cookie and CSRF verified');
 const reg=await fetch(bridge.origin+'/api?api=register',{
   method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf,cookie,origin:bridge.origin},
   body:JSON.stringify({username:'Son',password:'4582'})
 });
 const result=await reg.json();assert.equal(reg.status,200,JSON.stringify(result));
 const s=await (await fetch(bridge.origin+'/api?api=session',{headers:{cookie}})).json();
 assert.equal(s.user?.username,'Son');
 const staticFile=await fetch(bridge.origin+'/style.css');
 assert.equal(staticFile.status,200);assert.match(await staticFile.text(),/sidebar/);
 const version=await (await fetch(bridge.origin+'/version')).json();
 assert.equal(version.ok,true);
 const controller=new AbortController();const events=await fetch(bridge.origin+'/events/build',{signal:controller.signal});
 const read=await events.body.getReader().read();controller.abort();
 assert.match(new TextDecoder().decode(read.value),/event: build/);
 console.log('Account registration, server data, bundled CSS and deploy events verified');
 // Owner promotion takes effect on backend restart, matching the Render setup.
 backend.kill();await new Promise(resolve=>backend.once('exit',resolve));
 backend=setup();backend.stdout.on('data',chunk=>console.log('Backend:',String(chunk)));backend.stderr.on('data',chunk=>console.log('Backend ERR:',String(chunk)));await ready();
 const admin=await fetch(bridge.origin+'/admin',{headers:{cookie}});
 assert.equal(admin.status,200);const adminHtml=await admin.text();
 assert.match(adminHtml,/Wallet|Cash Manager|Manage/);
 assert.match(adminHtml,/desktop\.js/);
 const users=await (await fetch(bridge.origin+'/api?api=admin_users',{headers:{cookie}})).json();
 assert.equal(users.ok,true);assert.equal(users.users[0].username,'Son');
 console.log('Persistent login, desktop Admin window page and shared member database verified');
}
run().then(async()=>{console.log('PASS');if(bridge)await bridge.close();if(backend)backend.kill();}).catch(async e=>{console.error(e);if(bridge)await bridge.close();if(backend)backend.kill();process.exitCode=1;});
