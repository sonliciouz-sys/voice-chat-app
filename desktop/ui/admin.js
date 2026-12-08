'use strict';
const $=id=>document.getElementById(id);
const state={csrf:window.RAZA_CSRF,me:null,users:[],page:1,pages:1,q:'',deleting:null,pending:false};
function node(tag,className,text){const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=String(text);return e;}
function date(epoch){return epoch?new Date(epoch*1000).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'—';}
function message(text,error=false){const n=$('status');n.textContent=text;n.classList.toggle('error',error);n.style.display='block';clearTimeout(message.timer);message.timer=setTimeout(()=>n.style.display='none',6500);}
async function api(action,body=null,params={}){
 const options={credentials:'same-origin',cache:'no-store'};
 if(body!==null){options.method='POST';options.headers={'Content-Type':'application/json','X-CSRF-Token':state.csrf};options.body=JSON.stringify(body);}
 const res=await fetch('/api?'+new URLSearchParams({api:action,...params}),options);
 let data;try{data=await res.json();}catch{throw Error('Render returned an invalid response.');}
 if(!res.ok||!data.ok)throw Error(data.error||'Request failed');return data;
}
function allowed(actor,target){if(actor.id===target.id||target.role==='owner')return false;return {member:0,moderator:1,admin:2,owner:3}[actor.role]>{member:0,moderator:1,admin:2,owner:3}[target.role];}
function rolesFor(actor,target){if(!allowed(actor,target))return [];return actor.role==='owner'?['member','moderator','admin']:['member','moderator'];}
function renderUsers(){
 const root=$('usersBody');root.replaceChildren();
 if(!state.users.length){const row=node('tr');const td=node('td','empty','No matching accounts.');td.colSpan=5;row.append(td);root.append(row);return;}
 for(const user of state.users){
  const tr=node('tr');
  const tName=node('td');const person=node('div','member-cell');const avatar=node('span','avatar',user.username[0]?.toUpperCase()||'?');const details=node('div');details.append(node('b','',user.display_name),node('small','',`@${user.username} · ID ${user.id}`));person.append(avatar,details);tName.append(person);tr.append(tName);
  const roleTd=node('td');roleTd.append(node('span','role-badge '+user.role,user.role));tr.append(roleTd);
  const statusTd=node('td');const voice=user.voice_room!==null,online=user.last_seen&&user.last_seen>Date.now()/1000-120;statusTd.append(node('span','state-badge '+(voice||online?'online':''),voice?'● In voice':online?'● Online':'Offline'));tr.append(statusTd);
  tr.append(node('td','',date(user.created_at)));
  const actionsTd=node('td'),wrap=node('div','role-actions');
  if(allowed(state.me,user)){
   const select=node('select');select.setAttribute('aria-label','Change role for '+user.username);
   for(const r of rolesFor(state.me,user)){const opt=node('option','',r[0].toUpperCase()+r.slice(1));opt.value=r;if(user.role===r)opt.selected=true;select.append(opt);}
   const save=node('button','solid-button','Save role');save.type='button';save.disabled=true;select.onchange=()=>{save.disabled=select.value===user.role};
   save.onclick=async()=>{
    if(!confirm('Change '+user.username+' from '+user.role+' to '+select.value+'?'))return;
    save.disabled=true;try{await api('admin_set_role',{user_id:user.id,role:select.value});message('Role changed for '+user.username+'.');await reload();}catch(e){message(e.message,true);save.disabled=false;}
   };
   const remove=node('button','delete-trigger','Delete');remove.type='button';remove.onclick=()=>showDelete(user);
   wrap.append(select,save,remove);
  }else{wrap.append(node('span','hint',user.id===state.me.id?'Your account':'Protected role'));}
  actionsTd.append(wrap);tr.append(actionsTd);root.append(tr);
 }
}
async function loadUsers(){
 const data=await api('admin_users',null,{page:String(state.page),q:state.q});state.me=data.me;state.users=data.users;state.pages=data.pages;
 $('registered').textContent=data.stats.registered.toLocaleString();$('online').textContent=data.stats.online.toLocaleString();$('inVoice').textContent=data.stats.voice.toLocaleString();
 $('myRole').textContent=data.me.username+' · '+data.me.role;$('resultCount').textContent=data.total;
 $('pageLabel').textContent=`Page ${data.page} of ${data.pages}`;$('prevPage').disabled=data.page<=1;$('nextPage').disabled=data.page>=data.pages;
 renderUsers();

}
async function loadAudit(){const data=await api('admin_audit');const root=$('auditList');root.replaceChildren();if(!data.events.length){root.append(node('p','hint','No role changes or deleted accounts yet.'));return;}
 for(const event of data.events){const item=node('div','audit-row'),info=node('div');info.append(node('b','',`${event.actor_name} ${event.action==='delete'?'deleted':event.action==='wallet'?'adjusted credits for':'changed role for'} ${event.target_name}`),node('span','',event.detail));item.append(info,node('small','',new Date(event.created_at*1000).toLocaleString()));root.append(item);}
}
async function reload(){await Promise.all([loadUsers(),loadAudit()]);}
function showDelete(user){state.deleting=user;$('deleteName').textContent=user.username;$('confirmName').value='';$('confirmPassword').value='';$('deleteError').textContent='';$('deleteDialog').showModal();$('confirmName').focus();}
$('deleteForm').addEventListener('submit',async event=>{
 event.preventDefault();if(state.pending||!state.deleting)return;
 const user=state.deleting,username=$('confirmName').value,password=$('confirmPassword').value;
 if(username!==user.username){$('deleteError').textContent='Username must match exactly.';return;}
 state.pending=true;$('confirmDelete').disabled=true;$('deleteError').textContent='';
 try{await api('admin_delete_user',{user_id:user.id,confirm_username:username,admin_password:password});$('deleteDialog').close();state.deleting=null;message('Deleted '+user.username+' and revoked their sessions.');await reload();}
 catch(e){$('deleteError').textContent=e.message;}
 finally{state.pending=false;$('confirmDelete').disabled=false;}
});
$('cancelDelete').onclick=()=>{$('deleteDialog').close();state.deleting=null;};
$('deleteDialog').addEventListener('close',()=>{$('confirmPassword').value='';state.deleting=null;});
$('refresh').onclick=()=>reload().catch(e=>message(e.message,true));
let searchTimer;$('userSearch').addEventListener('input',e=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{state.q=e.target.value.trim();state.page=1;loadUsers().catch(err=>message(err.message,true));},300);});
$('prevPage').onclick=()=>{if(state.page>1){state.page--;loadUsers().catch(e=>message(e.message,true));}};
$('nextPage').onclick=()=>{if(state.page<state.pages){state.page++;loadUsers().catch(e=>message(e.message,true));}};
reload().catch(e=>{message(e.message,true);$('usersBody').replaceChildren(node('tr'));$('usersBody').firstChild.append(node('td','empty','Could not load account list. Return to the website and sign in again.'));$('usersBody').firstChild.firstChild.colSpan=5;});

let walletTimer;
async function loadWalletMembers(){
 const select=$('walletUser'),previous=select.value,term=$('walletSearch').value.trim();
 $('walletMemberHint').textContent='Searching members…';
 const data=await api('admin_users',null,{q:term,page:'1'});
 select.replaceChildren();
 const placeholder=node('option','',data.users.length?'Choose a member…':'No matching members');
 placeholder.value='';select.append(placeholder);
 for(const u of data.users){
  const opt=node('option','',`${u.username} (${u.role})`);opt.value=String(u.id);select.append(opt);
 }
 if(data.users.some(u=>String(u.id)===previous))select.value=previous;else if(data.users.length===1)select.value=String(data.users[0].id);
 updateWalletRecipient();
 $('walletMemberHint').textContent=data.users.length?`${data.total} member(s) found${data.pages>1?' — search by name for more':''}`:'No members found. Try another username.';
}
let walletBalanceRequest=0;
const money=cents=>'$'+(cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
async function refreshWalletBalance(){
 const id=$('walletUser').value,request=++walletBalanceRequest;
 $('walletBalance').textContent=id?'Loading…':'—';
 if(!id)return;
 try{const data=await api('admin_wallet_balance',null,{user_id:id});if(request===walletBalanceRequest&&String(data.user_id)===$('walletUser').value)$('walletBalance').textContent=money(data.balance_cents);}
 catch(e){if(request===walletBalanceRequest)$('walletBalance').textContent='Unavailable';}
}
function updateWalletRecipient(){
 const select=$('walletUser');const chosen=select.selectedOptions[0];const valid=Boolean(select.value&&chosen);
 const name=valid?chosen.textContent.replace(/ \([^)]*\)$/,''):'Select a member';
 $('walletSelectedName').textContent=name;
 $('walletAvatar').textContent=valid?(name[0]||'?').toUpperCase():'?';
 refreshWalletBalance();
}
$('walletUser').addEventListener('change',updateWalletRecipient);
$('walletSearch').addEventListener('input',()=>{clearTimeout(walletTimer);walletTimer=setTimeout(()=>loadWalletMembers().catch(e=>$('walletMemberHint').textContent=e.message),250);});
$('walletSearch').addEventListener('focus',()=>{if(!$('walletUser').options.length)loadWalletMembers().catch(e=>$('walletMemberHint').textContent=e.message);});
document.querySelectorAll('.wallet-mode-btn').forEach(btn=>btn.addEventListener('click',()=>{
 document.querySelectorAll('.wallet-mode-btn').forEach(b=>b.classList.toggle('selected',b===btn));
 $('walletMode').value=btn.dataset.mode;
 $('walletSubmit').textContent=btn.dataset.mode==='add'?'＋ Add cash':'− Remove cash'; 
}));
document.querySelectorAll('.wallet-presets button').forEach(btn=>btn.addEventListener('click',()=>{$('walletAmount').value=btn.dataset.amount;document.querySelectorAll('.wallet-presets button').forEach(b=>b.classList.toggle('active',b===btn));}));
$('walletForm').addEventListener('submit',async e=>{
 e.preventDefault();
 const userId=Number($('walletUser').value),amount=Number($('walletAmount').value),mode=$('walletMode').value;
 const cents=Math.round(amount*100);
 if(!userId){$('walletStatus').textContent='Please select a member first.';$('walletUser').focus();return;}
 if(!Number.isSafeInteger(cents)||cents<1||cents>1000000000){$('walletStatus').textContent='Enter $0.01–$10,000,000.00';return;}
 const username=$('walletUser').selectedOptions[0].textContent;
 if(!confirm(`${mode==='add'?'Add':'Remove'} $${amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} ${mode==='add'?'to':'from'} ${username}?`))return;
 const button=$('walletSubmit');button.disabled=true;$('walletStatus').textContent='Applying transaction…';
 try{
  const r=await api('admin_wallet_adjust',{user_id:userId,amount_cents:cents,mode});
  $('walletStatus').textContent=`Updated ${r.username}. New balance: ${money(r.balance_cents)}`;
  $('walletBalance').textContent=money(r.balance_cents);
  await loadAudit();
 }catch(err){$('walletStatus').textContent=err.message;}
 finally{button.disabled=false;}
});
loadWalletMembers().catch(err=>{ $('walletMemberHint').textContent='Could not load members: '+err.message; $('walletUser').innerHTML='<option value="">Could not load members</option>'; });

// Return control to the already-connected voice tab rather than navigating
// this admin tab and inadvertently creating a second disconnected voice page.
document.querySelectorAll('[data-voicey-return]').forEach(link=>link.addEventListener('click',event=>{
 try{
  if(window.opener&&!window.opener.closed&&window.opener.location.origin===location.origin){
   event.preventDefault();window.opener.focus();window.close();
  }
 }catch{/* Open / normally when there is no same-origin voice tab. */}
}));
