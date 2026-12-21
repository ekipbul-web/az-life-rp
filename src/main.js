import './style.css';
import * as THREE from 'three';
import { loadModels } from './assets.js';
import { initInput } from './input.js';
import { initAudio } from './audio.js';
import { Game, defaultState } from './game.js';
import * as UI from './ui.js';
import { Multiplayer } from './multiplayer.js';

const $ = UI.$;
const canvas = $('gl');
const API_URL = (import.meta.env.VITE_RP_API_URL || 'https://az-life-rp-api.onrender.com').replace(/\/$/, '');
let selectedServer = localStorage.getItem('azrp_selected_server') || 'az1';
const tokenKey = () => 'azrp_account_token_' + selectedServer;
let accountToken = localStorage.getItem(tokenKey()) || localStorage.getItem('azrp_account_token_v1') || '';
let saveSyncTimer = 0;
let saveSyncQueue = Promise.resolve();
let saveSyncRevision = 0;
async function api(path, options = {}) {
  const response = await fetch(API_URL + path, { ...options, headers: { 'Content-Type': 'application/json', 'X-Game-Server': selectedServer, ...(accountToken ? { Authorization: 'Bearer ' + accountToken } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Server xətası: ' + response.status);
  return data;
}

async function refreshFactionUniform(game){
 if(!accountToken||!game?.player?.char)return;
 try{
  const d=await api('/api/factions');
  const faction=d.membership?.faction_key;
  const uniform=['police','ems','news'].includes(faction)?faction:null;
  game.player.char.applyUniform(uniform);
  if(game.S)game.S.look={...game.S.look,uniform};
  game.save();
 }catch(e){console.warn('Faction uniform sync failed',e.message);}
}

async function refreshAdminButton(){
 const button=$('btnAdmin');if(!button)return;
 if(!accountToken){button.classList.add('hidden');return;}
 try{const d=await api('/api/admin/me');button.classList.toggle('hidden',!d.isAdmin);button.textContent='🛡️ '+d.role;}
 catch{button.classList.add('hidden');}
}
function adminMenu(){
 UI.openModal('🛡️ AZ Life RP · Admin Control Center',async body=>{
  const status=UI.h('div','muted','Səlahiyyətlər serverdə yoxlanılır…');body.appendChild(status);
  try{
   const me=await api('/api/admin/me');if(!me.isAdmin){status.textContent='Bu hesabın admin səlahiyyəti yoxdur.';return;}
   status.textContent='Rütbə: '+me.role+' · Bütün əmrlər serverdə icazə ilə yoxlanılır.';body.appendChild(UI.h('div','muted','Komandalar: /mute ad dəqiqə · /kick ad · /freeze ad · /unfreeze ad · /ban ad gün səbəb · /unban ad · /announce mesaj · /help'));
   const tabs=UI.h('div','row');const usersBtn=UI.h('button','btn','Oyunçular / Rütbələr');const auditBtn=UI.h('button','btn','Audit jurnalı');tabs.append(usersBtn,auditBtn);body.appendChild(tabs);
   const content=UI.h('div','');body.appendChild(content);
   const loadUsers=async()=>{content.innerHTML='';const d=await api('/api/admin/users');for(const u of d.users){const card=UI.h('div','card');card.appendChild(UI.h('b','',u.username));card.appendChild(UI.h('div','muted','Admin rütbəsi: '+u.role));if(u.faction_key)card.appendChild(UI.h('div','muted','Təşkilat: '+u.faction_key+' · '+u.rank_key));const role=UI.h('select','field');for(const r of ['player',...me.ranks,...me.organizationRoles]){const opt=document.createElement('option');opt.value=r;opt.textContent=r;role.appendChild(opt);}role.value=u.role;const assign=UI.h('button','btn small','Rütbəni dəyiş');assign.onclick=async()=>{try{const org=me.organizationRoles.includes(role.value);await api(org?'/api/admin/org-roles/assign':'/api/admin/roles/assign',{method:'POST',body:JSON.stringify(org?{username:u.username,faction:role.value.startsWith('LSPD')?'police':role.value.startsWith('EMS')?'ems':'news',rank:role.value.includes('Deputy')?'deputy_leader':'leader'}:{username:u.username,role:role.value})});UI.toast('Rütbə yeniləndi.','ok');await loadUsers();}catch(e){UI.toast(e.message,'err');}};card.append(role,assign);content.appendChild(card);}};
   usersBtn.onclick=()=>loadUsers();auditBtn.onclick=async()=>{content.innerHTML='';const d=await api('/api/admin/audit');for(const log of d.logs)content.appendChild(UI.h('div','card',new Date(log.created_at).toLocaleString()+' · '+(log.actor||'System')+' → '+(log.target||'—')+' · '+log.action));};await loadUsers();
  }catch(e){status.textContent=e.message;}
 });
}

function serverMenu() { UI.openModal('🌐 Server seçimi', body => { body.appendChild(UI.h('div','muted','Hər serverin hesabları, pulu və oyun dünyası ayrıdır.')); for(const [id,label,desc] of [['az1','AZ#1','Azərbaycan · Bakı'],['tr1','TR#1','Türkiyə · ayrıca server']]){const b=UI.h('button','btn wide'+(selectedServer===id?' primary':''),label+' — '+desc);b.onclick=()=>{selectedServer=id;localStorage.setItem('azrp_selected_server',id);accountToken=localStorage.getItem(tokenKey())||'';UI.closeModal();const s=$('btnServer');if(s)s.textContent='🌐 '+(id==='az1'?'AZ#1':'TR#1');UI.toast('Server seçildi: '+label);};body.appendChild(b);} }); }
function accountMenu() {
  UI.openModal('AZ Life RP hesabı', (body) => {
    body.appendChild(UI.h('div', 'muted', 'Hesab yarat və ya mövcud hesabına daxil ol.'));
    const username=UI.h('input','field'); username.placeholder='İstifadəçi adı'; username.autocomplete='username';
    const password=UI.h('input','field'); password.placeholder='Şifrə (ən azı 8 simvol)'; password.type='password'; password.autocomplete='current-password';
    const status=UI.h('div','muted'); const row=UI.h('div','row');
    const run=async(mode)=>{try{const d=await api('/api/auth/'+mode,{method:'POST',body:JSON.stringify({username:username.value.trim(),password:password.value})});accountToken=d.token;localStorage.setItem(tokenKey(),accountToken);status.textContent='Hesaba qoşuldun: '+d.player.username;UI.closeModal();UI.toast('Hesaba uğurla daxil oldun.','ok');UI.show('btnContinue',true);UI.show('btnNew',true);refreshAdminButton();}catch(e){status.textContent=e.message;UI.toast(e.message,'err');}};
    const login=UI.h('button','btn primary','Daxil ol');login.onclick=()=>run('login');
    const register=UI.h('button','btn','Qeydiyyat');register.onclick=()=>run('register');row.append(login,register);body.append(username,password,row,status);
    if(accountToken){const logout=UI.h('button','btn small','Hesabdan çıx');logout.onclick=()=>{accountToken='';localStorage.removeItem(tokenKey());UI.closeModal();UI.toast('Hesabdan çıxıldı.');};body.appendChild(logout);}
  });
}

async function boot() {
  initInput();
  try {
    await loadModels((p) => { $('loadBar').style.width = Math.round(p * 90) + '%'; });
  } catch (e) {
    $('loadTxt').textContent = 'Model yüklənmədi: ' + e; return;
  }
  $('loadTxt').textContent = 'Şəhər qurulur…';
  await new Promise((r) => setTimeout(r, 30));
  let game;
  try { game = new Game(canvas); }
  catch (e) { $('loadTxt').textContent = 'Xəta: ' + (e && e.message || e); console.error(e); return; }
  window.__game = game;
  const multiplayer = new Multiplayer(game);
  window.__multiplayer = multiplayer;
  const originalSave = game.save.bind(game);
  game.save = () => {
    originalSave();
    if (!accountToken || !game.S || game.mode !== 'play') return;
    clearTimeout(saveSyncTimer);
    const revision = ++saveSyncRevision;
    saveSyncTimer = setTimeout(() => {
      const state = { ...game.S, pos: { x: game.player.char.root.position.x, z: game.player.char.root.position.z, h: game.player.heading }, cars: game.cars.filter(c => c.owned).map(c => ({ id: c.id, fuel: c.fuel, x: c.pos.x, z: c.pos.z, h: c.h })) };
      const tokenAtCapture = accountToken, serverAtCapture = selectedServer;
      saveSyncQueue = saveSyncQueue.catch(() => {}).then(async () => {
        if (revision !== saveSyncRevision || tokenAtCapture !== accountToken || serverAtCapture !== selectedServer) return;
        await api('/api/profile/game-state', { method: 'PATCH', body: JSON.stringify({ state }) });
      }).catch(e => console.warn('Server save failed', e.message));
    }, 900);
  };
  const originalSendChat = game.sendChat.bind(game);
  game.sendChat = (message) => { originalSendChat(message); multiplayer.sendChat(message); };
  $('loadBar').style.width = '100%';

  const goMenu = () => {
    UI.show('loading', false); game.setMode('menu');
    UI.show('btnContinue', game.hasSave());
  };
  setTimeout(goMenu, 250);

  $('btnAccount').onclick = accountMenu;
  $('btnAdmin').onclick = adminMenu;
  refreshAdminButton();
  $('btnServer').onclick = serverMenu;
  $('btnServer').textContent='🌐 '+(selectedServer==='az1'?'AZ#1':'TR#1');
  $('btnContinue').onclick = async () => { initAudio(); if(!accountToken){accountMenu();return;} try{const d=await api('/api/profile/game-state');if(d.state)game.beginGame({...defaultState(),...d.state},false);else if(game.hasSave())game.beginGame({...defaultState(),...game.loadJSON('azerplife_save_v1')},false);else{game.openCreator();return;}await refreshFactionUniform(game);multiplayer.start();}catch(e){UI.toast(e.message,'err');accountMenu();} };
  $('btnNew').onclick = () => { if(!accountToken){accountMenu();return;} initAudio(); game.openCreator(); };
  $('btnBackMenu').onclick = () => { game.setMode('menu'); UI.show('btnContinue', game.hasSave()); };
  $('btnStart').onclick = () => { if(!accountToken){accountMenu();return;} if(game.finishCreator()){game.save();refreshFactionUniform(game);multiplayer.start();} };
  $('inAge').oninput = (e) => { $('ageVal').textContent = e.target.value; };
  $('inJacket').onchange = (e) => { game.draft.look.jacket = e.target.checked; game.player.char.setLook(game.draft.look); };

  $('btnVoice').onclick = () => multiplayer.toggleVoice();
  $('chatSend').onclick = () => { const i = $('chatInput'); game.sendChat(i.value); i.value = ''; game.closeChat(); };
  $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('chatSend').click(); });
  $('chatClose').onclick = () => game.closeChat();
  document.querySelectorAll('#chatBox [data-q]').forEach((b) => { b.onclick = () => { const i = $('chatInput'); i.value = b.dataset.q; i.focus(); }; });

  // Tap the HUD minimap to open a larger map with zoom controls.
  $('minimap').addEventListener('click', () => {
    if (game.mode !== 'play' || UI.modalOpen()) return;
    let zoom = 1;
    UI.openModal('🗺️ Bakı xəritəsi', (body) => {
      const tools = UI.h('div', 'mapTools');
      const minus = UI.h('button', 'btn small', '−');
      const plus = UI.h('button', 'btn small', '+');
      const reset = UI.h('button', 'btn small', 'Sıfırla');
      tools.append(minus, plus, reset);
      const map = UI.h('canvas', 'largeMap');
      map.width = 900; map.height = 1100;
      const redraw = () => {
        const pos = game.player.car ? game.player.car.pos : game.player.char.root.position;
        UI.drawLargeMap(map, game.world, pos.x, pos.z, game.target, game.world.pois, zoom);
      };
      minus.onclick = () => { zoom = Math.max(0.65, zoom / 1.25); redraw(); };
      plus.onclick = () => { zoom = Math.min(4, zoom * 1.25); redraw(); };
      reset.onclick = () => { zoom = 1; redraw(); };
      body.append(tools, map);
      redraw();
    });
  });

  const clock = new THREE.Clock();
  renderLoop(game, clock);
}

function renderLoop(game, clock) {
  game.renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta());
    game.frame(dt);
    multiplayer.update(dt);
  });
}
boot();
