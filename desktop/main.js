'use strict';
const {app, BrowserWindow, Tray, Menu, shell, nativeTheme, globalShortcut,
  session, desktopCapturer, dialog, ipcMain, nativeImage, safeStorage, Notification} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const updater = require('./updater');
const {startBridge, DEFAULT_SERVER} = require('./bridge');

const iconFile = path.join(__dirname, 'assets', 'voicey.ico');
const preloadFile = path.join(__dirname, 'preload.js');
let mainWindow, tray, bridge, exiting = false;
let loopbackOrigin = '';
let desktopUpdater;
const credentialFile = () => path.join(app.getPath('userData'), 'remembered-login.dpapi');

async function getRememberedLogin() {
  try {
    if (process.platform !== 'win32' || !await safeStorage.isAsyncEncryptionAvailable()) return null;
    const item = JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(credentialFile()))).result);
    if (typeof item.username==='string' && typeof item.password==='string') return item;
  } catch (e) {if (e.code !== 'ENOENT') console.warn('Remembered login unavailable:', e.message);}
  return null;
}
async function saveRememberedLogin(item){
  if (!item?.remember){try{fs.unlinkSync(credentialFile());}catch(e){if(e.code!=='ENOENT')throw e;}return {saved:false};}
  if (process.platform!=='win32'||!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows encrypted credential storage is unavailable.');
  if (typeof item.username!=='string'||!/^.{3,24}$/.test(item.username)||typeof item.password!=='string'||item.password.length<4||item.password.length>128)throw new Error('Invalid login details.');
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify({username:item.username,password:item.password}));
  const file=credentialFile();fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.tmp';fs.writeFileSync(temp,encrypted,{mode:0o600});fs.renameSync(temp,file);
  return {saved:true};
}
function ipcFromLocal(event){
  try{return new URL(event.senderFrame.url).origin===loopbackOrigin;}catch{return false;}
}


// One Voicey process, even if the user double-clicks the desktop icon twice.
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
else app.on('second-instance', () => showMainWindow());

if (process.platform === 'win32') app.setAppUserModelId('com.voicey.desktop');
nativeTheme.themeSource = 'dark';

const configPath = () => path.join(app.getPath('userData'), 'desktop-settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); }
  catch { return {launchOnLogin:false}; }
}
function writeSettings(settings) {
  fs.mkdirSync(app.getPath('userData'), {recursive:true});
  fs.writeFileSync(configPath(), JSON.stringify(settings, null, 2));
}
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}
function toggleMic() {
  if (!mainWindow?.isDestroyed()) mainWindow.webContents.send('voicey:toggle-mic');
}
function openAdmin() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.executeJavaScript("window.open('/admin','voicey_admin');void 0", true).catch(() => {});
}
function makeTrayMenu() {
  const settings = readSettings();
  return Menu.buildFromTemplate([
    {label:'Open Voicey', click:showMainWindow},
    {label:'Admin Panel', click:openAdmin},
    {type:'separator'},
    {label:'Toggle microphone    Ctrl+Shift+M', click:toggleMic},
    {type:'separator'},
    {label:'Launch Voicey when Windows starts', type:'checkbox', checked:!!settings.launchOnLogin,
      click(item) {
        const next = {...readSettings(), launchOnLogin:item.checked};
        writeSettings(next);
        if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings({openAtLogin:item.checked});
        tray?.setContextMenu(makeTrayMenu());
      }},
    {label:'Check for desktop updates', click(){desktopUpdater?.check(true).catch(e=>dialog.showErrorBox('Voicey update',e.message));}},
    {label:'Desktop update status', click:()=>openUpdateSettings()},
    {label:`Voicey Desktop v${app.getVersion()}`, enabled:false},
    {type:'separator'},
    {label:'Quit Voicey completely', click(){exiting=true;app.quit();}}
  ]);
}
function allowedLocalUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.origin === loopbackOrigin;
  } catch {return false;}
}
function secureNavigation(win) {
  win.webContents.on('will-navigate', (event, url) => {
    if (allowedLocalUrl(url)) return;
    event.preventDefault();
    if (/^https:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
  });
  win.webContents.setWindowOpenHandler(({url}) => {
    try {
      const target = new URL(url);
      if (target.origin === loopbackOrigin && ['/admin','/admin/'].includes(target.pathname)) {
        return {action:'allow', overrideBrowserWindowOptions:{
          title:'Voicey — Administration', width:1260, height:810, minWidth:850, minHeight:600,
          autoHideMenuBar:true, backgroundColor:'#0d1020', icon:iconFile,
          webPreferences:{preload:preloadFile, nodeIntegration:false, contextIsolation:true,
            sandbox:true, backgroundThrottling:false, webviewTag:false}
        }};
      }
      if (target.protocol === 'https:') shell.openExternal(url).catch(() => {});
    } catch { /* Block javascript:, data:, file:, and malformed URLs. */ }
    return {action:'deny'};
  });
  win.webContents.on('did-create-window', child => secureNavigation(child));
}
let settingsWindow;
function openUpdateSettings(){
 if (settingsWindow&&!settingsWindow.isDestroyed()){settingsWindow.focus();return;}
 settingsWindow=new BrowserWindow({title:'Voicey · Desktop Updates',width:530,height:470,resizable:false,autoHideMenuBar:true,
  backgroundColor:'#101427',icon:iconFile,webPreferences:{preload:preloadFile,nodeIntegration:false,contextIsolation:true,sandbox:true}});
 secureNavigation(settingsWindow);
 settingsWindow.on('closed',()=>settingsWindow=null);
 settingsWindow.loadURL(loopbackOrigin+'/desktop-updates.html');
}
function createMainWindow() {
  mainWindow = new BrowserWindow({
    title:'Voicey', width:1400, height:890, minWidth:940, minHeight:630,
    show:false, autoHideMenuBar:true, backgroundColor:'#0d1020', icon:iconFile,
    webPreferences:{preload:preloadFile, nodeIntegration:false, contextIsolation:true,
      sandbox:true, backgroundThrottling:false, webviewTag:false}
  });
  secureNavigation(mainWindow);
  mainWindow.once('ready-to-show', () => {mainWindow.show();mainWindow.focus();});
  // Clicking the title bar X really exits Voicey. It must NOT silently
  // hide Electron and keep microphone/voice sockets active in the tray.
  mainWindow.on('close', () => { exiting = true; });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Also closes the secondary Admin window, tray, and Electron process.
    app.quit();
  });
  mainWindow.loadURL(loopbackOrigin + '/');
  // Avoid the OS suspending timers/voice when a user leaves the app in the tray.
  mainWindow.webContents.setBackgroundThrottling?.(false);
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(iconFile));
  tray.setToolTip('Voicey · Voice, games and community');
  tray.setContextMenu(makeTrayMenu());
  tray.on('double-click', showMainWindow);
  tray.on('click', showMainWindow);
}
function installPermissions() {
  const trusted = (details, webContents) => {
    try {return new URL(details.requestingUrl || details.securityOrigin || webContents?.getURL() || '').origin === loopbackOrigin;}
    catch {return false;}
  };
  // Explicitly allow only mic/camera, notifications and screen sharing for our
  // bundled local interface. All untrusted origins are denied.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const permitted = trusted(details, wc) && ['media','notifications','display-capture','audioCapture'].includes(permission);
    callback(permitted);
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    try {return new URL(requestingOrigin || wc?.getURL() || '').origin === loopbackOrigin &&
      ['media','notifications','display-capture','audioCapture'].includes(permission);}
    catch {return false;}
  });
  // Native Windows screen/window capture picker with explicit consent.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      if (request.securityOrigin !== loopbackOrigin) return callback(null);
      const sources = (await desktopCapturer.getSources({types:['screen','window']})).slice(0,8);
      if (!sources.length) return callback(null);
      const buttons = [...sources.map((s,i) => `${i+1}. ${s.name.slice(0,42)}`), 'Cancel'];
      const result = await dialog.showMessageBox(mainWindow, {
        title:'Voicey — Share your screen', type:'question', buttons,
        cancelId:buttons.length-1, defaultId:buttons.length-1,
        message:'Select a screen or window to share',
        detail:'Voicey will share only the source you select.'
      });
      if (result.response >= 0 && result.response < sources.length)
        callback({video:sources[result.response]});
      else callback(null);
    } catch (err) {console.warn('Screen sharing request failed:',err.message);callback(null);}
  }, {useSystemPicker:true});
}

if (singleInstance) {
  app.whenReady().then(async () => {
    try {
      bridge = await startBridge({serverUrl:process.env.VOICEY_SERVER_URL || DEFAULT_SERVER,
        uiDir:path.join(__dirname,'ui'), desktopVersion:app.getVersion()});
      loopbackOrigin = bridge.origin;
      installPermissions();
      createMainWindow(); createTray();
      globalShortcut.register('Control+Shift+M', toggleMic);
      ipcMain.handle('voicey:get-info', () => ({version:app.getVersion(), server:DEFAULT_SERVER, platform:'win32'}));
      ipcMain.handle('voicey:remembered-get', e => ipcFromLocal(e)?getRememberedLogin():null);
      ipcMain.handle('voicey:remembered-save', (e, value) => {if(!ipcFromLocal(e))throw Error('Untrusted window.');return saveRememberedLogin(value);});
      ipcMain.handle('voicey:updater-status', e => ipcFromLocal(e)?desktopUpdater.status():null);
      ipcMain.handle('voicey:updater-check', (e) => {if(!ipcFromLocal(e))throw Error('Untrusted window.');return desktopUpdater.check(true);});
      ipcMain.handle('voicey:updater-install', (e) => {if(!ipcFromLocal(e))throw Error('Untrusted window.');return desktopUpdater.install();});
      desktopUpdater = updater.createUpdater({
        app, onAvailable:release=>{
          for (const win of BrowserWindow.getAllWindows()) if(!win.isDestroyed())win.webContents.send('voicey:update-available',release);
          if(Notification.isSupported())new Notification({title:'Voicey update ready',body:`Build ${release.currentBuild} → ${release.buildNumber}. Open Voicey to install.`}).show();
        }
      });
      desktopUpdater.start();
      const settings = readSettings();
      if (process.platform === 'win32' && app.isPackaged && settings.launchOnLogin)
        app.setLoginItemSettings({openAtLogin:true});
    } catch (err) {
      dialog.showErrorBox('Voicey cannot start', err.message);
      exiting = true; app.quit();
    }
  });
}
app.on('activate', showMainWindow);
app.on('before-quit', () => {
  exiting = true;
  globalShortcut.unregisterAll();
  desktopUpdater?.stop();
  // Destroy the tray entry before Electron closes so nothing is left behind.
  if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
});
app.on('window-all-closed', () => {app.quit();});
app.on('quit', () => {
  bridge?.server?.closeAllConnections?.();
  bridge?.server?.close();
});
