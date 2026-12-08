'use strict';
const path=require('node:path');
const {startBridge}=require('../bridge');
startBridge({serverUrl:process.env.VOICEY_SERVER_URL||'https://my-voice-chat-r8ag.onrender.com',
 uiDir:path.resolve(__dirname,'../ui')}).then(({origin})=>{
 console.log('VOICEY_BRIDGE_URL='+origin);
}).catch(e=>{console.error(e);process.exitCode=1});
