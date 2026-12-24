import { initMenu } from './menu.js';
import './style.css';
import * as THREE from 'three';
import { loadModels } from './assets.js';
import { initInput } from './input.js';
import { initAudio } from './audio.js';
import { Game, defaultState } from './game.js';
import * as UI from './ui.js';
import { Multiplayer } from './multiplayer.js';
import { api, post, getServer, setServer, getToken, setToken, setUnauthorizedHandler } from './api.js';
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

function adminMenu() {
  UI.openModal('🛡️ AZ Life RP · Admin Control Center', async (body) => {
    const status = UI.h('div', 'muted', 'Səlahiyyətlər serverdə yoxlanılır…'); body.appendChild(status);
    try {
      const me = await api('/api/admin/me');
      if (!me.isAdmin) { status.textContent = 'Bu hesabın admin səlahiyyəti yoxdur.'; return; }
      status.textContent = 'Rütbə: ' + me.role + ' · Bütün əmrlər serverdə icazə ilə yoxlanılır.';
      body.appendChild(UI.h('div', 'muted', 'Çat əmrləri: /mute ad dəqiqə · /kick ad · /freeze ad · /unfreeze ad · /ban ad gün səbəb · /unban ad · /announce mesaj · /help'));
      const tabs = UI.h('div', 'row'); const usersBtn = UI.h('button', 'btn', 'Oyunçular / Rütbələr'); const auditBtn = UI.h('button', 'btn', 'Audit jurnalı');
      tabs.append(usersBtn, auditBtn); body.appendChild(tabs);
      const content = UI.h('div', ''); body.appendChild(content);
      const orgFaction = (r) => (r.startsWith('LSPD') ? 'police' : r.startsWith('EMS') ? 'ems' : 'news');
      const loadUsers = async () => {
        content.innerHTML = ''; const d = await api('/api/admin/users');
        for (const u of d.users) {
          const card = UI.h('div', 'card');
          card.appendChild(UI.txt('b', '', u.username)); card.appendChild(UI.txt('div', 'muted', 'Admin rütbəsi: ' + u.role));
          if (u.faction_key) card.appendChild(UI.txt('div', 'muted', 'Təşkilat: ' + u.faction_key + ' · ' + u.rank_key));
          const role = UI.h('select', 'field');
          for (const r of ['player', ...me.ranks, ...me.organizationRoles]) { const opt = document.createElement('option'); opt.value = r; opt.textContent = r; role.appendChild(opt); }
          role.value = u.role;
          const assign = UI.h('button', 'btn small', 'Rütbəni dəyiş');
          assign.onclick = async () => {
            try {
              const org = me.organizationRoles.includes(role.value);
              await post(org ? '/api/admin/org-roles/assign' : '/api/admin/roles/assign', org
                ? { username: u.username, faction: orgFaction(role.value), rank: role.value.includes('Deputy') ? 'deputy_leader' : 'leader' }
                : { username: u.username, role: role.value });
              UI.toast('Rütbə yeniləndi.', 'ok'); await loadUsers();
            } catch (e) { UI.toast(e.message, 'err'); }
          };
          card.append(role, assign); content.appendChild(card);
        }
      };
      usersBtn.onclick = () => loadUsers().catch((e) => UI.toast(e.message, 'err'));
      auditBtn.onclick = async () => {
        try { content.innerHTML = ''; const d = await api('/api/admin/audit'); for (const log of d.logs) content.appendChild(UI.txt('div', 'card', new Date(log.created_at).toLocaleString() + ' · ' + (log.actor || 'System') + ' → ' + (log.target || '—') + ' · ' + log.action)); }
        catch (e) { UI.toast(e.message, 'err'); }
      };
      await loadUsers();
    } catch (e) { status.textContent = e.message; }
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

function accountMenu() {
  UI.openModal('AZ Life RP hesabı', (body) => {
    body.appendChild(UI.h('div', 'muted', 'Hesab yarat və ya mövcud hesabına daxil ol.'));
    const username = UI.h('input', 'field'); username.placeholder = 'İstifadəçi adı'; username.autocomplete = 'username'; username.maxLength = 24;
    const password = UI.h('input', 'field'); password.placeholder = 'Şifrə (8-72 simvol)'; password.type = 'password'; password.autocomplete = 'current-password'; password.maxLength = 72;
    const status = UI.h('div', 'muted'); const row = UI.h('div', 'row');
    const run = async (mode, button) => {
      button.disabled = true;
      try {
        const d = await post('/api/auth/' + mode, { username: username.value.trim(), password: password.value });
        setToken(d.token); UI.closeModal(); UI.toast('Hesaba uğurla daxil oldun: ' + d.player.username, 'ok');
        UI.show('btnContinue', true); UI.show('btnNew', true); refreshAdminButton();
      } catch (e) { status.textContent = e.message; UI.toast(e.message, 'err'); } finally { button.disabled = false; }
    };
    const login = UI.h('button', 'btn primary', 'Daxil ol'); login.onclick = () => run('login', login);
    const register = UI.h('button', 'btn', 'Qeydiyyat'); register.onclick = () => run('register', register);
    password.addEventListener('keydown', (e) => { if (e.key === 'Enter') login.click(); });
    row.append(login, register); body.append(username, password, row, status);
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
  setLocale(getServer()); observeLocale();
  $('btnServer').textContent = '🌐 ' + (getServer() === 'az1' ? 'AZ#1' : 'TR#1');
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
  setTimeout(goMenu, 250);

  $('btnAccount').onclick = accountMenu;
  $('btnAdmin').onclick = adminMenu;
  refreshAdminButton();
  $('btnServer').onclick = serverMenu;
  $('btnServer').textContent = '🌐 ' + (getServer() === 'az1' ? 'AZ#1' : 'TR#1');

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
    } catch (e) { UI.toast(e.message, 'err'); } finally { button.disabled = false; }
  };
  $('btnNew').onclick = () => { if (!getToken()) { accountMenu(); return; } initAudio(); game.openCreator(); };
  $('btnBackMenu').onclick = () => { game.setMode('menu'); UI.show('btnContinue', Boolean(getToken())); };
  $('btnStart').onclick = async () => {
    if (!getToken()) { accountMenu(); return; }
    if (game.finishCreator()) { await syncFromServer(game).catch((e) => UI.toast(e.message, 'err')); game.save(); multiplayer.start(); }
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
boot();
