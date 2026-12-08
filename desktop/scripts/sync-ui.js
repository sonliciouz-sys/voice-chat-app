'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const source = path.join(root,'public');
const dest = path.join(root,'desktop','ui');
if (!fs.existsSync(path.join(source,'index.html'))) throw new Error('Missing Voicey web UI in /public.');
fs.rmSync(dest, {recursive:true,force:true});
fs.cpSync(source, dest, {recursive:true});
for (const name of ['index.html','admin.html']) {
  const file = path.join(dest, name);
  let html = fs.readFileSync(file,'utf8');
  // Bundle all app HTML, styles and logic. No BrowserWindow loads the website.
  html = html.replace('</head>', '<link rel="stylesheet" href="/desktop.css?v=__ASSET_VERSION__"></head>');
  // Render's web-only refresh modal is not a desktop binary updater.
  html = html.replace(/<script src="update\.js\?v=__ASSET_VERSION__" defer><\/script>/g, '');
  html = html.replace('</body>', '<script src="/desktop.js?v=__ASSET_VERSION__" defer></script></body>');
  // The Windows app has its own first-party icon, not a third-party URL.
  html = html.replace(/<link rel="apple-touch-icon"[^>]*>/gi,
    '<link rel="apple-touch-icon" href="/favicon.png">');
  html = html.replace(/<link rel="icon"[^>]*>/gi,
    '<link rel="icon" type="image/png" href="/favicon.png">');
  fs.writeFileSync(file,html);
}
// Desktop login control and boot logic; web login is unchanged.
let htmlFile=path.join(dest,'index.html');
let loginHTML=fs.readFileSync(htmlFile,'utf8');
const button='<button class="primary full" id="authButton">';
if(!loginHTML.includes(button))throw new Error('Login UI has changed: update the desktop remember-me hook.');
loginHTML=loginHTML.replace(button, `<label class="desktop-remember"><input id="desktopRemember" type="checkbox"> <span>Remember me on this PC</span></label>${button}`);
fs.writeFileSync(htmlFile,loginHTML);
let appFile=path.join(dest,'app.js');
let appCode=fs.readFileSync(appFile,'utf8');
const oldBoot="  const r=await api('session');state.csrf=r.csrf;state.user=r.user;";
if(!appCode.includes(oldBoot))throw new Error('Session bootstrap has changed: update desktop remember-me hook.');
appCode=appCode.replace(oldBoot, `  let r=await api('session');state.csrf=r.csrf;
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
  state.csrf=r.csrf;state.user=r.user;`);
const oldSubmit="$'UNUSED'"; // replaced by a precise match to avoid altering the web project
const oldForm="$('authForm').onsubmit=async e=>{e.preventDefault();$('authError').textContent='';try{const r=await api(register?'register':'login',{username:$('username').value.trim(),password:$('password').value});state.csrf=r.csrf;await boot();}catch(e){$('authError').textContent=e.message;}};";
if(!appCode.includes(oldForm))throw new Error('Login submit handler changed: update desktop integration.');
appCode=appCode.replace(oldForm, `$('authForm').onsubmit=async e=>{
  e.preventDefault();$('authError').textContent='';
  const username=$('username').value.trim(),password=$('password').value;
  try{
    const r=await api(register?'register':'login',{username,password});state.csrf=r.csrf;
    try{await window.voiceyDesktop.setRememberedLogin({username,password,remember:$('desktopRemember').checked});}
    catch(err){toast('Signed in, but saving Remember me failed: '+err.message);}
    await boot();
  }catch(e){$('authError').textContent=e.message;}
};`);
const oldLogout="$('logout').onclick=async()=>{await leaveVoice();try{await api('logout',{});}catch{}location.reload();};";
if(!appCode.includes(oldLogout))throw new Error('Logout handler changed: update desktop integration.');
appCode=appCode.replace(oldLogout, `$('logout').onclick=async()=>{
  await leaveVoice();
  try{await window.voiceyDesktop.setRememberedLogin({remember:false});}catch(e){console.warn('Could not forget credential:',e);}
  try{await api('logout',{});}catch{}location.reload();
};`);
fs.writeFileSync(appFile,appCode);

fs.copyFileSync(path.join(root,'desktop','desktop.css'),path.join(dest,'desktop.css'));
fs.copyFileSync(path.join(root,'desktop','desktop.js'),path.join(dest,'desktop.js'));
fs.copyFileSync(path.join(root,'desktop','assets','voicey.png'),path.join(dest,'favicon.png'));
console.log('Bundled current Voicey web interface locally into the Windows app:',dest);

fs.copyFileSync(path.join(root,'desktop','desktop-updates.html'),path.join(dest,'desktop-updates.html'));
fs.copyFileSync(path.join(root,'desktop','desktop-updates.js'),path.join(dest,'desktop-updates.js'));
