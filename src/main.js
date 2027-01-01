import { Capacitor } from '@capacitor/core';
import { initMenu } from './menu.js';
import './style.css';
import * as THREE from 'three';
import { loadModels } from './assets.js';
import { initInput } from './input.js';
import { initAudio } from './audio.js';
import { Game, defaultState } from './game.js';
import * as UI from './ui.js';
import { Multiplayer } from './multiplayer.js';
import { api, post, getServer, setServer, getToken, setToken, setUnauthorizedHandler, WS_URL } from './api.js';
import { applyProfile } from './rp.js';
import { setLocale, observeLocale } from './locale.js';
import { CAR_SPECS } from './vehicles.js';
import { adminPanel, bagPanel, policePanel } from './admin-client.js';

const $ = UI.$;
const canvas = $('gl');
const LEGACY_SAVE_KEY = 'azerplife_save_v1';
let game = null;
let multiplayer = null;
let saveSyncTimer = 0;
let saveSyncQueue = Promise.resolve();
let saveSyncRevision = 0;

/** Giriş edildikdən sonra server profili (pul, vəsiqə, avtomobil, üniforma) oyun vəziyyətinə tətbiq olunur. */
async function syncFromServer(g) {
  const data = await api('/api/profile');
  applyProfile(g, data.profile);
  if (data.profile.ownedVehicles.length && !g.cars.some((c) => c.owned)) {
    const id = data.profile.selectedVehicle, spec = CAR_SPECS[id], d = g.world.spawn.dealer;
    if (spec) g.spawnOwnedCar({ id, x: d.x, z: d.z, h: d.h, fuel: spec.tank * data.profile.fuel / 100 });
  }
  g.applyDuty(data.identity?.uniform || null);
  g.save();
}

async function refreshAdminButton() {
  const button = $('btnAdmin'); if (!button) return;
  if (!getToken()) { button.classList.add('hidden'); return; }
  try { const d = await api('/api/admin/me'); button.classList.toggle('hidden', !d.isAdmin); button.textContent = '🛡️ ' + d.role; }
  catch { button.classList.add('hidden'); }
}

function adminMenu(multiplayerClient) {
  UI.openModal('🛡️ AZ LIFE RP · CONTROL CENTER', async (body) => {
    const status = UI.txt('div', 'muted', 'Admin hesabı və icazələr yoxlanılır…');
    body.appendChild(status);
    const tabs = UI.h('div', 'tabs');
    const content = UI.h('div', 'admin-content');
    body.append(tabs, content);
    let me;
    const can = (permission) => Boolean(me && (me.permissions.includes('*') || me.permissions.includes(permission) || (permission.startsWith('admin.moderation.') && me.permissions.includes('admin.moderation.*'))));
    const button = (label, fn, cls = 'btn small') => {
      const b = UI.h('button', cls, label);
      b.type = 'button'; b.onclick = fn; return b;
    };
    const field = (placeholder, type = 'text') => {
      const el = UI.h('input', 'field'); el.placeholder = placeholder; el.type = type; el.autocomplete = 'off'; return el;
    };
    const section = (title, hint) => {
      content.innerHTML = '';
      content.append(UI.h('h3', '', title));
      if (hint) content.append(UI.txt('div', 'muted', hint));
    };
    const run = async (task) => {
      try { await task(); }
      catch (e) { UI.toast(e.message || 'Əməliyyat uğursuz oldu.', 'err'); }
    };
    const tab = (label, permission, render) => {
      if (permission && !can(permission)) return;
      const b = button(label, () => run(render), 'btn small');
      tabs.appendChild(b);
    };
    try {
      me = await api('/api/admin/me');
      if (!me.isAdmin) { status.textContent = 'Bu hesabın admin səlahiyyəti yoxdur.'; tabs.remove(); content.remove(); return; }
      status.textContent = me.role + ' · ' + (getServer() === 'az1' ? 'AZ#1' : 'TR#1') + ' · Server icazələri aktivdir.';
      const renderDashboard = async () => {
        section('İdarəetmə paneli', 'Serverin cari vəziyyəti və əsas göstəricilər.');
        const d = await api('/api/admin/dashboard');
        let online=d.online;
        try{const endpoint=new URL(WS_URL);endpoint.protocol='https:';endpoint.pathname='/stats';endpoint.search='?server='+getServer();const live=await fetch(endpoint);if(live.ok)online=(await live.json()).online;}catch{}
        const grid = UI.h('div', 'admin-stats');
        for (const [label, value] of [['Onlayn oyunçu', online ?? '—'], ['Ümumi hesab', d.totalUsers], ['Admin heyəti', d.admins], ['Açıq şikayət', d.openReports]]) {
          const card = UI.h('div', 'card'); card.append(UI.txt('div', 'muted', label), UI.txt('strong', 'admin-stat-value', String(value))); grid.appendChild(card);
        }
        content.appendChild(grid);
        content.append(UI.txt('div', 'muted', 'Aktiv server: ' + d.server.toUpperCase()));
      };
      const renderUsers = async () => {
        section('Oyunçular və admin rütbələri', 'Rütbə dəyişiklikləri server tərəfindən səlahiyyətə görə yoxlanılır.');
        const data = await api('/api/admin/users');
        content.append(UI.txt('div', 'muted', 'Son 100 hesab göstərilir.'));
        for (const u of data.users) {
          const card = UI.h('div', 'card admin-user-card');
          card.append(UI.txt('b', '', u.username), UI.txt('div', 'muted', 'Cari rütbə: ' + u.role + (u.faction_key ? ' · ' + u.faction_key + ' / ' + u.rank_key : '')));
          if (can('admin.roles.assign') || can('admin.roles.assign.lower')) {
            const select = UI.h('select', 'field');
            for (const role of ['player', ...me.ranks]) {
              const option = document.createElement('option'); option.value = role; option.textContent = role; select.appendChild(option);
            }
            select.value = u.role;
            card.append(select, button('Rütbəni yenilə', () => run(async () => {
              await post('/api/admin/roles/assign', { username: u.username, role: select.value });
              UI.toast(u.username + ' üçün rütbə yeniləndi.', 'ok'); await renderUsers();
            })));
          }
          content.appendChild(card);
        }
      };
      const renderModeration = async () => {
        section('Moderasiya mərkəzi', 'Yalnız serverin dəstəklədiyi və roluna icazə verilən əməliyyatlar aktivdir.');
        const action = UI.h('select', 'field');
        const options = [
          ['mute','Susdur'],['kick','Serverdən çıxar'],['freeze','Dondur'],['unfreeze','Dondurmanı aç'],
          ['ban','Müvəqqəti blokla'],['unban','Bloku ləğv et'],['announce','Ümumi elan']
        ];
        for (const [value,label] of options) {
          const permission = value === 'announce' ? 'admin.announce' : 'admin.moderation.' + (value === 'unfreeze' ? 'freeze' : value === 'unban' ? 'ban' : value);
          if (!can(permission)) continue;
          const o = document.createElement('option'); o.value=value; o.textContent=label; action.appendChild(o);
        }
        const username = field('Oyunçu adı');
        const minutes = field('Dəqiqə (1–1440)', 'number'); minutes.value='10';
        const days = field('Blok müddəti, gün (1–30)', 'number'); days.value='1';
        const reason = field('Səbəb / elan mətni');
        const submit = button('Əməliyyatı icra et', () => run(async () => {
          const selected = action.value;
          const payload = { action: selected };
          if (selected === 'announce') payload.message = reason.value.trim();
          else {
            payload.username = username.value.trim();
            if (selected === 'mute') payload.minutes = Number(minutes.value);
            if (selected === 'ban') { payload.days = Number(days.value); payload.reason = reason.value.trim(); }
          }
          let result;
          if(['kick','freeze','unfreeze','announce'].includes(selected)){result=await post('/api/admin/moderate',payload);if(!multiplayerClient?.sendAdminAction(payload))throw new Error('Əmr auditə yazıldı, amma multiplayer serverə qoşulu deyilsən.');UI.toast(result.message,'ok');}
          else{result=await post('/api/admin/moderate',payload);if(multiplayerClient?.connected)multiplayerClient.sendAdminAction({...payload,ban:result.ban||null});UI.toast(result.message,'ok');}
          await renderModeration();
        }), 'btn primary');
        action.onchange = () => {
          const needsTarget = action.value !== 'announce';
          username.classList.toggle('hidden', !needsTarget);
          minutes.classList.toggle('hidden', action.value !== 'mute');
          days.classList.toggle('hidden', action.value !== 'ban');
          reason.placeholder = action.value === 'announce' ? 'Elan mətni' : 'Səbəb (istəyə bağlı)';
        };
        content.append(action, username, minutes, days, reason, submit); action.onchange();
      };
      const renderFactions = async () => {
        section('Fraksiya idarəetməsi', 'LSPD, EMS və News təşkilatlarının lider və müavin təyinatı.');
        if (!can('admin.factions.manage')) { content.append(UI.txt('div','muted','Bu bölmə üçün icazən yoxdur.')); return; }
        const username = field('Oyunçu adı');
        const faction = UI.h('select','field');
        for (const [v,l] of [['police','LSPD'],['ems','EMS'],['news','News']]) { const o=document.createElement('option');o.value=v;o.textContent=l;faction.appendChild(o); }
        const rank = UI.h('select','field');
        for (const [v,l] of [['leader','Lider'],['deputy_leader','Müavin lider'],['member','Üzv']]) { const o=document.createElement('option');o.value=v;o.textContent=l;rank.appendChild(o); }
        content.append(username, faction, rank, button('Təyinatı yadda saxla', () => run(async () => {
          await post('/api/admin/org-roles/assign',{username:username.value.trim(),faction:faction.value,rank:rank.value});
          UI.toast('Təşkilat təyinatı yeniləndi.','ok');
        }), 'btn primary'));
        const applications=UI.h('div','admin-faction-applications');
        applications.append(UI.txt('h3','','Gözləyən fraksiya müraciətləri'));
        content.appendChild(applications);
        const loadApplications=async()=>{
          applications.innerHTML='';
          try{
            const data=await api('/api/factions/applications');
            if(!data.applications?.length){applications.append(UI.txt('div','muted','Gözləyən müraciət yoxdur.'));return;}
            for(const item of data.applications){
              const card=UI.h('div','card admin-user-card');
              card.append(UI.txt('b','',item.username+' · '+item.faction_key),UI.txt('div','muted',item.note||'Qeyd yoxdur.'));
              card.append(button('Təsdiqlə',()=>run(async()=>{
                await post('/api/factions/applications/'+item.id+'/review',{decision:'approve'});
                UI.toast('Fraksiya müraciəti təsdiqləndi.','ok');await loadApplications();
              }),'btn primary'));
              card.append(button('Rədd et',()=>run(async()=>{
                await post('/api/factions/applications/'+item.id+'/review',{decision:'reject'});
                UI.toast('Fraksiya müraciəti rədd edildi.','ok');await loadApplications();
              }),'btn'));
              applications.appendChild(card);
            }
          }catch(error){applications.append(UI.txt('div','muted',error.message||'Müraciətlər yüklənmədi.'));}
        };
        await loadApplications();
      };
      const renderReports = async () => {
        section('Şikayətlər', 'Oyunçuların göndərdiyi şikayətləri nəzərdən keçir.');
        if (!can('admin.reports.manage')) { content.append(UI.txt('div','muted','Bu bölmə üçün icazən yoxdur.')); return; }
        const data=await api('/api/admin/reports');
        if (!data.reports.length) { content.append(UI.txt('div','muted','Şikayət yoxdur.')); return; }
        for (const r of data.reports) {
          const card=UI.h('div','card');
          card.append(UI.txt('b','#'+r.id+' · '+(r.reported||'Silinmiş hesab')),UI.txt('div','muted','Göndərən: '+(r.reporter||'Naməlum')+' · '+new Date(r.created_at).toLocaleString()),UI.txt('div','',r.reason),UI.txt('div','muted','Status: '+r.status));
          const select=UI.h('select','field');
          for(const [v,l] of [['open','Açıq'],['reviewed','Baxılır'],['closed','Bağlandı']]){const o=document.createElement('option');o.value=v;o.textContent=l;select.appendChild(o);}
          select.value=r.status;
          card.append(select,button('Statusu yenilə',()=>run(async()=>{await api('/api/admin/reports/'+r.id,{method:'PATCH',body:JSON.stringify({status:select.value})});UI.toast('Şikayət statusu yeniləndi.','ok');await renderReports();})));
          content.appendChild(card);
        }
      };
      const renderAudit = async () => {
        section('Audit jurnalı', 'Admin əməliyyatlarının tarixçəsi.');
        const data=await api('/api/admin/audit');
        if (!data.logs.length) { content.append(UI.txt('div','muted','Hələ audit qeydi yoxdur.')); return; }
        for(const log of data.logs) content.append(UI.txt('div','card',new Date(log.created_at).toLocaleString()+' · '+(log.actor||'System')+' → '+(log.target||'—')+' · '+log.action+' · '+(log.server_id||'')));
      };
      tab('İcmal','admin.users.view',renderDashboard);
      tab('Oyunçular','admin.users.view',renderUsers);
      tab('Moderasiya',null,renderModeration);
      tab('Fraksiyalar','admin.factions.manage',renderFactions);
      tab('Şikayətlər','admin.reports.manage',renderReports);
      tab('Audit','admin.audit.view',renderAudit);
      await renderDashboard();
    } catch (e) {
      status.textContent = e.message || 'Admin paneli yüklənmədi.';
      UI.toast(status.textContent, 'err');
    }
  });
}

function serverMenu() {
  UI.openModal('🌐 Server seçimi', (body) => {
    body.appendChild(UI.h('div', 'muted', 'Hər serverin hesabları, pulu və oyun dünyası ayrıdır.'));
    for (const [id, label, desc] of [['az1', 'AZ#1', 'Azərbaycan · Bakı'], ['tr1', 'TR#1', 'Türkiyə · ayrıca server']]) {
      const b = UI.h('button', 'btn wide' + (getServer() === id ? ' primary' : ''), label + ' — ' + desc);
      b.onclick = () => {
        game?.save();
        setServer(id); setLocale(id); multiplayer?.stop();
        // Dünya yazıları və 3D lövhələr də server dilində yenidən qurulsun.
        location.reload();
      };
      body.appendChild(b);
    }
  });
}

function showBanScreen(ban = {}) {
  let screen=document.getElementById('banScreen');
  if(!screen){screen=document.createElement('section');screen.id='banScreen';screen.className='ban-screen';
    screen.innerHTML=`<div class="ban-shade"></div><div class="ban-content"><h1>Yasaklandınız</h1><div class="ban-grid">
    <div><strong id="banAdmin">Admin</strong><span id="banAdminRole">Yetkili</span></div><div><strong id="banPlayer">Oyuncu</strong><span>Oyuncu</span></div>
    <div><strong id="banRemaining">—</strong><span>cezanın bitmesine kalan süre</span></div><div><strong id="banStarted">—</strong><span>yürürlüğe girdi</span></div></div>
    <div class="ban-reason"><strong id="banReason">—</strong><span>sebep</span></div><div class="ban-actions"><button id="banAppeal">Nasıl itiraz edilir? ↗</button><button id="banExit">Oyunu kapat</button></div></div>`;
    document.body.appendChild(screen);
    screen.querySelector('#banAppeal').onclick=()=>window.open('https://forum.azerplife.cc.cd/','_blank','noopener');
    screen.querySelector('#banExit').onclick=()=>{try{window.Capacitor?.Plugins?.App?.exitApp?.()}catch{}window.close();setTimeout(()=>{location.href='about:blank'},250)};
  }
  const set=(id,value)=>{const el=screen.querySelector('#'+id);if(el)el.textContent=String(value??'—')};
  const date=v=>v?new Date(v).toLocaleString('tr-TR'):'—',ms=Number(ban.remainingMs);
  const remaining=ban.permanent?'Süresiz':!Number.isFinite(ms)?'—':[Math.floor(ms/86400000)+' gün',Math.floor(ms%86400000/3600000)+' saat',Math.floor(ms%3600000/60000)+' dakika'].join(' ');
  set('banAdmin',ban.adminName||'Admin heyəti');set('banAdminRole',ban.adminRole||'Yetkili');set('banPlayer',ban.username||'Oyuncu');set('banRemaining',remaining);set('banStarted',date(ban.startedAt));set('banReason',ban.reason||'Qayda pozuntusu');
  screen.classList.add('active');multiplayer?.stop();UI.show('menu',false);UI.show('hud',false);UI.show('controls',false);
}
function accountMenu() {
  UI.openModal('AZ Life RP hesabı', (body) => {
    body.appendChild(UI.h('div', 'muted', 'Hesabına daxil ol və ya e-poçtla yeni hesab yarat.'));
    const username = UI.h('input', 'field'); username.placeholder = 'İstifadəçi adı'; username.autocomplete = 'username'; username.maxLength = 24;
    const email = UI.h('input', 'field'); email.placeholder = 'E-poçt ünvanı'; email.type = 'email'; email.autocomplete = 'email'; email.maxLength = 254;
    const password = UI.h('input', 'field'); password.placeholder = 'Şifrə (8-72 simvol)'; password.type = 'password'; password.autocomplete = 'current-password'; password.maxLength = 72;
    const status = UI.h('div', 'muted'); const row = UI.h('div', 'row');
    const run = async (mode, button) => {
      button.disabled = true;
      try {
        const payload = { username: username.value.trim(), password: password.value };
        if (mode === 'register') payload.email = email.value.trim();
        const d = await post('/api/auth/' + mode, payload);
        if (mode === 'register') { status.textContent = d.message || 'Təsdiq linki e-poçtuna göndərildi. Gələnlər və Spam qovluğunu yoxla.'; UI.toast('E-poçt təsdiqi tələb olunur.', 'ok'); return; }
        setToken(d.token); UI.closeModal(); UI.toast('Hesaba uğurla daxil oldun: ' + d.player.username, 'ok');
        UI.show('btnContinue', true); UI.show('btnNew', true); refreshAdminButton();
      } catch (e) { if(e.data?.ban) showBanScreen(e.data.ban); else {status.textContent=e.message;UI.toast(e.message,'err');} } finally { button.disabled = false; }
    };
    const login = UI.h('button', 'btn primary', 'Daxil ol'); login.onclick = () => run('login', login);
    const register = UI.h('button', 'btn', 'Qeydiyyat'); register.onclick = () => run('register', register);
    const forgot = UI.h('button', 'btn small', 'Şifrəni unutdum');
    forgot.onclick = async () => {
      if (!email.value.trim()) { status.textContent = 'Şifrəni yeniləmək üçün e-poçt ünvanını daxil et.'; email.focus(); return; }
      forgot.disabled = true;
      try { const d = await post('/api/auth/forgot-password', { email: email.value.trim() }); status.textContent = d.message; }
      catch(e) { status.textContent = e.message; } finally { forgot.disabled = false; }
    };
    const resend = UI.h('button', 'btn small', 'Təsdiq məktubunu yenidən göndər');
    resend.onclick = async () => {
      if (!email.value.trim()) { status.textContent = 'E-poçt ünvanını daxil et.'; email.focus(); return; }
      resend.disabled = true;
      try { const d = await post('/api/auth/resend-verification', { email: email.value.trim() }); status.textContent = d.message; }
      catch(e) { status.textContent = e.message; } finally { resend.disabled = false; }
    };
    password.addEventListener('keydown', (e) => { if (e.key === 'Enter') login.click(); });
    row.append(login, register); body.append(username, email, password, row, forgot, resend, status);
    const params = new URLSearchParams(location.search), verifyToken = params.get('verifyEmail'), resetToken = params.get('resetPassword');
    if (verifyToken) {
      params.delete('verifyEmail'); history.replaceState({}, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
      post('/api/auth/verify-email', { token: verifyToken }).then(d => { status.textContent = d.message; UI.toast(d.message, 'ok'); })
        .catch(e => { status.textContent = e.message; UI.toast(e.message, 'err'); });
    }
    if (resetToken) {
      params.delete('resetPassword'); history.replaceState({}, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
      const newPassword = UI.h('input', 'field'); newPassword.placeholder = 'Yeni şifrə (8-72 simvol)'; newPassword.type = 'password'; newPassword.maxLength = 72;
      const reset = UI.h('button', 'btn primary', 'Yeni şifrəni yadda saxla');
      reset.onclick = async () => { reset.disabled = true; try { const d = await post('/api/auth/reset-password', { token: resetToken, password: newPassword.value }); status.textContent = d.message; UI.toast(d.message, 'ok'); }
        catch(e) { status.textContent = e.message; UI.toast(e.message, 'err'); } finally { reset.disabled = false; } };
      body.insertBefore(newPassword, status); body.insertBefore(reset, status);
    }
    if (getToken()) {
      const logout = UI.h('button', 'btn small', 'Hesabdan çıx');
      logout.onclick = () => { signOut(); UI.closeModal(); UI.toast('Hesabdan çıxıldı.'); };
      body.appendChild(logout);
    }
  });
}

function signOut() {
  multiplayer?.stop(); setToken(''); $('btnAdmin')?.classList.add('hidden');
  if (game?.mode === 'play') { game.cancelFactionMission(true); game.cancelMission(true); setTimeout(() => location.reload(), 400); }
}

async function boot() {
  // Brauzerdə oyun oynanmasın; native Android APK-də oyun normal açılsın.
  if (!Capacitor.isNativePlatform()) {
    location.replace('/website/index%20(4).html');
    return;
  }
  setLocale(getServer()); observeLocale();
  $('btnServer').textContent = 'Server: ' + (getServer() === 'az1' ? 'AZ#1' : 'TR#1');
  initInput();
  try { await loadModels((p) => { $('loadBar').style.width = Math.round(p * 90) + '%'; }); }
  catch (e) { $('loadTxt').textContent = 'Model yüklənmədi: ' + e; return; }
  $('loadTxt').textContent = 'Şəhər qurulur…';
  await new Promise((r) => setTimeout(r, 30));
  try { game = new Game(canvas); }
  catch (e) { $('loadTxt').textContent = 'Xəta: ' + (e && e.message || e); console.error(e); return; }
  window.__game = game;
  multiplayer = new Multiplayer(game);
    if (!window.__rpMenu) { window.__rpMenu = true; initMenu((text) => multiplayer.sendChat(text)); }
  window.__multiplayer = multiplayer;

  setUnauthorizedHandler(() => {
    if (!getToken()) return;
    multiplayer.stop(); setToken(''); UI.toast('Sessiya bitdi. Yenidən daxil ol.', 'err');
    if (game.mode === 'menu') accountMenu();
  });

  // Server saxlaması: yalnız oyunçunun öz vəziyyəti (mövqe, ehtiyaclar, geyim); pul/mülkiyyət serverin öz sahəsidir.
  const originalSave = game.save.bind(game);
  game.save = () => {
    originalSave();
    if (!getToken() || !game.S || game.mode !== 'play') return;
    clearTimeout(saveSyncTimer);
    const revision = ++saveSyncRevision;
    saveSyncTimer = setTimeout(() => {
      const own = game.cars.find((c) => c.owned);
      const state = { ...game.S, pos: { x: game.player.char.root.position.x, z: game.player.char.root.position.z, h: game.player.heading },
        cars: game.cars.filter((c) => c.owned).map((c) => ({ id: c.id, x: c.pos.x, z: c.pos.z, h: c.h })), fuelPct: own ? Math.round(own.fuel / own.spec.tank * 100) : undefined };
      const tokenAtCapture = getToken(), serverAtCapture = getServer();
      saveSyncQueue = saveSyncQueue.catch(() => {}).then(async () => {
        if (revision !== saveSyncRevision || tokenAtCapture !== getToken() || serverAtCapture !== getServer()) return;
        await api('/api/profile/game-state', { method: 'PATCH', body: JSON.stringify({ state }) });
      }).catch((e) => console.warn('Server save failed', e.message));
    }, 900);
  };
  const originalSendChat = game.sendChat.bind(game);
  game.sendChat = (message) => {
    // `/komanda`lar yalnız serverə gedir (öz çatında "admin əmri" kimi görünməsin); me/do/try/b lokal RP əmrləridir.
    if (/^\/(?!(me|do|try|b)\b)/i.test(message.trim())) { multiplayer.sendChat(message.trim()); return; }
    // Qoşulu olduqda RP əmrini server geri göndərir (ikiqat görünməsin); oflayn olduqda lokal işləyir.
    if (multiplayer.connected && /^\/(me|do|try|b)\s/i.test(message.trim())) { multiplayer.sendChat(message.trim()); return; }
    originalSendChat(message); multiplayer.sendChat(message.trim());
  };
  $('loadBar').style.width = '100%';

  const goMenu = () => { UI.show('loading', false); game.setMode('menu'); UI.show('btnContinue', Boolean(getToken())); };
  if(getToken())api('/api/profile').then(()=>setTimeout(goMenu,250)).catch(e=>{if(e.data?.ban)showBanScreen(e.data.ban);else setTimeout(goMenu,250)});else setTimeout(goMenu,250);
  window.addEventListener('rp:ban',e=>showBanScreen(e.detail||{}));

  $('btnAccount').onclick = accountMenu;
  $('btnAdmin').onclick = () => adminMenu(multiplayer);
  refreshAdminButton();
  $('btnServer').onclick = serverMenu;
  $('btnServer').textContent = 'Server: ' + (getServer() === 'az1' ? 'AZ#1' : 'TR#1');

  $('btnContinue').onclick = async () => {
    initAudio();
    if (!getToken()) { accountMenu(); return; }
    const button = $('btnContinue'); button.disabled = true;
    try {
      const d = await api('/api/profile/game-state');
      if (d.state) game.beginGame({ ...defaultState(), ...d.state }, false);
      else if (game.hasSave()) game.beginGame({ ...defaultState(), ...game.loadJSON(LEGACY_SAVE_KEY) }, false);
      else { game.openCreator(); return; }
      await syncFromServer(game).catch((e) => UI.toast(e.message, 'err'));
      multiplayer.start();
    } catch (e) { if(e.data?.ban)showBanScreen(e.data.ban);else UI.toast(e.message,'err'); } finally { button.disabled = false; }
  };
  $('btnNew').onclick = () => { if (!getToken()) { accountMenu(); return; } initAudio(); game.openCreator(); };
  $('btnBackMenu').onclick = () => { game.setMode('menu'); UI.show('btnContinue', Boolean(getToken())); };
  $('btnStart').onclick = async () => {
    if (!getToken()) { accountMenu(); return; }
    if (game.finishCreator()) { try { await syncFromServer(game); game.save(); multiplayer.start(); } catch(e) { if(e.data?.ban)showBanScreen(e.data.ban); else UI.toast(e.message,'err'); } }
  };
  $('inAge').oninput = (e) => { $('ageVal').textContent = e.target.value; };
  $('inJacket').onchange = (e) => { game.draft.look.jacket = e.target.checked; game.player.char.setLook(game.draft.look); };

  $('btnAdmTool').onclick = () => adminPanel(game, multiplayer);
  $('btnBag').onclick = () => bagPanel(multiplayer);
  $('btnPolice').onclick = () => policePanel(multiplayer);
  $('btnVoice').onclick = () => multiplayer.toggleVoice();
  $('chatSend').onclick = () => { const i = $('chatInput'); if (i.value.trim()) game.sendChat(i.value); i.value = ''; game.closeChat(); };
  $('chatInput').addEventListener('keydown', (e) => {
    // stopPropagation: əks halda eyni Enter pəncərəyə çatıb çatı dərhal yenidən açırdı.
    if (e.key === 'Enter') { e.stopPropagation(); $('chatSend').click(); }
    else if (e.key === 'Escape') { e.stopPropagation(); game.closeChat(); }
  });
  $('chatClose').onclick = () => game.closeChat();
  document.querySelectorAll('#chatBox [data-q]').forEach((b) => { b.onclick = () => { const i = $('chatInput'); i.value = b.dataset.q; i.focus(); }; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && game.mode === 'play') game.save(); });

  // Mini xəritəyə toxunanda böyük xəritə açılır.
  $('minimap').addEventListener('click', () => {
    if (game.mode !== 'play' || UI.modalOpen()) return;
    let zoom = 1;
    UI.openModal('🗺️ Bakı xəritəsi', (body) => {
      const tools = UI.h('div', 'mapTools');
      const minus = UI.h('button', 'btn small', '−'), plus = UI.h('button', 'btn small', '+'), reset = UI.h('button', 'btn small', 'Sıfırla');
      tools.append(minus, plus, reset);
      const map = UI.h('canvas', 'largeMap'); map.width = 900; map.height = 1100;
      const redraw = () => {
        const pos = game.player.car ? game.player.car.pos : game.player.char.root.position;
        UI.drawLargeMap(map, game.world, pos.x, pos.z, game.target, game.world.pois, zoom);
      };
      minus.onclick = () => { zoom = Math.max(0.65, zoom / 1.25); redraw(); };
      plus.onclick = () => { zoom = Math.min(4, zoom * 1.25); redraw(); };
      reset.onclick = () => { zoom = 1; redraw(); };
      body.append(tools, map); redraw();
    });
  });

  const clock = new THREE.Clock();
  // Əvvəl `multiplayer` bu funksiyada təyin olunmamışdı (ReferenceError) və oyunçu mövqeyi heç vaxt göndərilmirdi.
  game.renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta());
    game.frame(dt);
    multiplayer.update(dt);
  });
}
if (new URLSearchParams(location.search).has('verifyEmail') || new URLSearchParams(location.search).has('resetPassword')) accountMenu();
boot();
