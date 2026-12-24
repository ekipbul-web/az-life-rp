import { houseMenu, deskMenu, labor } from './physical.js';
import * as UI from './ui.js';
import { h, itemRow, fmt, txt } from './ui.js';
import { api, post, esc } from './api.js';
import { CAR_SPECS } from './vehicles.js';
import { HAIRS, SHIRTS, PANTS, HAIR_STYLES } from './character.js';
import { sfx, setVolume } from './audio.js';

const MARKET = [
  { icon: '💧', name: 'Su (0.5 L)', key: 'water', price: 1, fx: { thirst: 35 } },
  { icon: '🍞', name: 'Çörək', key: 'bread', price: 2, fx: { hunger: 25 } },
  { icon: '🥪', name: 'Sendviç', key: 'sandwich', price: 4, fx: { hunger: 45 } },
  { icon: '🥤', name: 'Kola', key: 'cola', price: 2, fx: { thirst: 25, energy: 6 } },
  { icon: '🍫', name: 'Şokolad', key: 'chocolate', price: 2, fx: { hunger: 10, energy: 10 } },
  { icon: '🔋', name: 'Enerji içkisi', key: 'energy_drink', price: 3, fx: { energy: 35, thirst: 10 } },
  { icon: '🍎', name: 'Quba alması', key: 'apple', price: 1, fx: { hunger: 12, thirst: 8 } },
  { icon: '🥛', name: 'Ayran', key: 'ayran', price: 2, fx: { thirst: 40 } },
];
const CAYXANA = [
  { icon: '🫓', name: 'Qutab', key: 'qutab', price: 4, fx: { hunger: 40 } },
  { icon: '🍵', name: 'Armudu çay', key: 'tea', price: 2, fx: { thirst: 25, energy: 12 } },
  { icon: '🍬', name: 'Şəkərbura', key: 'shekerbura', price: 3, fx: { hunger: 20, energy: 8 } },
  { icon: '🥟', name: 'Düşbərə', key: 'dushbara', price: 8, fx: { hunger: 60 } },
  { icon: '🍲', name: 'Plov', key: 'plov', price: 9, fx: { hunger: 75 } },
  { icon: '🍢', name: 'Lülə kabab', key: 'kebab', price: 11, fx: { hunger: 80, energy: 5 } },
];
const NAMES = { hunger: 'Aclıq', thirst: 'Susuzluq', energy: 'Enerji' };
const cl = (v) => Math.max(0, Math.min(100, v));
const FACTION_LABEL = { police: 'Polis', ems: 'EMS', news: 'News' };
const FACTION_BASE_LABEL = { police: 'Polis Bölməsi', ems: 'Xəstəxana (EMS postu)', news: 'News Studiya' };

/** Server profilini oyun vəziyyətinə tətbiq edir (pul, vəsiqə, ev, avtomobillər). */
export function applyProfile(g, p) {
  if (!p) return;
  const S = g.S;
  S.cash = Number(p.cash); S.bank = Number(p.bank); S.license = !!p.license; S.home = p.home || null;
  S.serverJob = p.job; S.ownedVehicles = p.ownedVehicles || []; S.selectedVehicle = p.selectedVehicle || 'modern';
}
async function work(g, poi) {
  try {
    const r = await post('/api/work', { job: poi.id });
    applyProfile(g, r.profile); g.S.energy = Math.max(0, g.S.energy - 3); g.save(); sfx.buy();
    UI.toast(`${poi.label || 'İş'}: +${r.pay} ₼ · səviyyə ${r.level}${r.next ? ` · növbəti: dayanacaq ${r.next}` : ''}`, 'ok');
  } catch (error) { UI.toast(error.message, 'err'); }
}
async function guarded(button, fn) {
  if (button) button.disabled = true;
  try { return await fn(); } catch (error) { UI.toast(error.message, 'err'); } finally { if (button) button.disabled = false; }
}

function foodShop(g, title, list) {
  UI.openModal(title, (b) => {
    const money = h('div', 'muted', ''); b.appendChild(money);
    b.appendChild(h('div', 'muted', 'Alışlar serverdə təsdiqlənir.'));
    const upd = () => { money.textContent = `Nağd: ₼ ${fmt(g.S.cash)}`; }; upd();
    for (const it of list) {
      b.appendChild(itemRow(it.icon, it.name, Object.entries(it.fx).map(([k, v]) => `${NAMES[k]} +${v}`).join(' · '), it.price, 'Al', (button) => guarded(button, async () => {
        const data = await post('/api/profile/purchase', { item: it.key });
        g.S.cash = Number(data.profile.cash);
        for (const [k, v] of Object.entries(data.effects || {})) if (k in g.S) g.S[k] = cl(g.S[k] + Number(v));
        g.save(); sfx.buy(); UI.toast(`${it.icon} ${it.name} — afiyət olsun!`, 'ok'); upd();
      })));
    }
  });
}

function bankMenu(g) {
  UI.openModal('🏦 Aze Bank — ATM', (b) => {
    const info = h('div', 'kv'); b.appendChild(info);
    const status = h('div', 'muted', 'Server balansı yüklənir…'); b.appendChild(status);
    let busy = false;
    const upd = () => { info.innerHTML = `<span>Nağd</span><b>₼ ${fmt(g.S.cash)}</b><span>Bank hesabı</span><b>₼ ${fmt(g.S.bank)}</b>`; };
    const sync = async () => { applyProfile(g, (await api('/api/profile')).profile); upd(); };
    const row = (label, action) => {
      const r = h('div', 'row'); r.style.margin = '1vmin 0'; r.style.flexWrap = 'wrap'; r.style.gap = '1vmin'; r.appendChild(h('div', '', label));
      [50, 200, 1000, 'Hamısı'].forEach((choice) => {
        const button = h('button', 'btn small', choice === 'Hamısı' ? choice : '₼ ' + choice);
        button.onclick = async () => {
          if (busy) return;
          const amount = choice === 'Hamısı' ? Math.min(1_000_000, Math.floor(action === 'deposit' ? g.S.cash : g.S.bank)) : choice;
          if (amount < 1) return UI.toast('Köçürmək üçün kifayət qədər balans yoxdur.', 'err');
          busy = true; button.disabled = true; status.textContent = 'Əməliyyat serverdə yoxlanılır…';
          try {
            const data = await post('/api/profile/bank', { action, amount });
            applyProfile(g, data.profile); upd(); g.save(); sfx.money();
            status.textContent = 'Əməliyyat uğurla tamamlandı və serverdə qeydə alındı.';
          } catch (error) { status.textContent = error.message; UI.toast(error.message, 'err'); await sync().catch(() => {}); }
          finally { busy = false; button.disabled = false; }
        };
        r.appendChild(button);
      });
      const input = h('input', 'field'); input.type = 'number'; input.min = 1; input.placeholder = 'Məbləğ'; input.style.width = '30vmin';
      const send = h('button', 'btn small primary', 'Təsdiq et');
      send.onclick = async () => {
        const amount = Number(input.value);
        if (!Number.isInteger(amount) || amount < 1) return UI.toast('Tam məbləğ yaz.', 'err');
        if (busy) return;
        busy = true; send.disabled = true;
        try { applyProfile(g, (await post('/api/profile/bank', { action, amount })).profile); upd(); g.save(); sfx.money(); input.value = ''; status.textContent = 'Əməliyyat tamamlandı.'; }
        catch (error) { status.textContent = error.message; }
        finally { busy = false; send.disabled = false; }
      };
      r.append(input, send);
      b.appendChild(r);
    };
    row('Nağddan banka yatır:', 'deposit'); row('Bankdan nağd çıxar:', 'withdraw');
    upd();
    sync().then(() => { status.textContent = 'Balans serverlə sinxronlaşdırıldı.'; }).catch((error) => { status.textContent = error.message; });
  });
}

function spawnPurchased(g, model, profile) {
  if (g.cars.some((c) => c.owned)) return;
  const d = g.world.spawn.dealer;
  g.spawnOwnedCar({ id: model, fuel: CAR_SPECS[model].tank * (Number(profile.fuel) / 100), x: d.x, z: d.z, h: d.h });
}

function dealer(g) {
  UI.openModal('🚗 Avtosalon', (b) => {
    const status = h('div', 'muted', 'Server qarajı yüklənir…');
    const render = (profile) => {
      b.innerHTML = ''; b.appendChild(status);
      b.appendChild(h('div', 'muted', `Nağd: ₼ ${fmt(Number(profile.cash))} · Bank: ₼ ${fmt(Number(profile.bank))}`));
      for (const spec of Object.values(CAR_SPECS)) {
        if (spec.policeOnly) continue;
        const owned = (profile.ownedVehicles || []).includes(spec.id);
        b.appendChild(itemRow(spec.id === 'modern' ? '🚘' : '🏎️', spec.name, spec.desc, spec.price, owned ? 'Sahibsən' : 'Al', (button) => guarded(button, async () => {
          status.textContent = 'Alış serverdə yoxlanılır…';
          const data = await post('/api/profile/vehicle/buy', { model: spec.id });
          applyProfile(g, data.profile); spawnPurchased(g, data.profile.selectedVehicle, data.profile); g.save();
          sfx.buy(); UI.toast(`🚘 ${spec.name} qarajına əlavə edildi!`, 'ok'); render(data.profile);
        }), owned));
      }
      if ((profile.ownedVehicles || []).length) b.appendChild(h('div', 'muted', 'Avtomobillər server hesabında saxlanılır. Aktiv modeli Telefon → Maşınlar bölməsindən dəyişə bilərsən.'));
    };
    b.appendChild(status);
    api('/api/profile').then((data) => { applyProfile(g, data.profile); render(data.profile); status.textContent = 'Qaraj serverlə sinxronlaşdırıldı.'; })
      .catch((error) => { status.textContent = error.message; });
  });
}

function civic(g) {
  UI.openModal('🏛 Vətəndaş Xidməti', (b) => {
    const S = g.S;
    b.appendChild(itemRow('🪪', 'Şəxsiyyət vəsiqəsi', 'Vəsiqəni göstər', null, 'Bax', () => idCard(g)));
    b.appendChild(itemRow('🚘', 'Sürücülük vəsiqəsi', S.license ? 'Artıq var' : 'Maşın sürmək və taksi üçün lazımdır', 60, S.license ? 'Var ✔' : 'Al', (button) => guarded(button, async () => {
      const data = await post('/api/profile/purchase', { item: 'license' });
      applyProfile(g, data.profile); g.save(); sfx.buy(); UI.toast('✅ Sürücülük vəsiqən hazırdır!', 'ok'); UI.closeModal();
    }), S.license));
    b.appendChild(h('div', 'muted', 'İş axtarırsan? Telefon → Fraksiyalar bölməsindən Polis, EMS, News müraciəti et. Taksi Parkı (🚕) və Kuryer Anbarı (📦) xəritədə qeyd olunub.'));
  });
}
function idCard(g) {
  const S = g.S;
  UI.openModal('🪪 Şəxsiyyət vəsiqəsi', (b) => {
    const c = h('div', 'idcard');
    c.innerHTML = `<div class="ph">${S.look?.gender === 'female' ? '👩' : '🧑'}</div><table>
      <tr><td>Ad</td><td><b>${esc(S.name)}</b></td></tr><tr><td>Soyad</td><td><b>${esc(S.surname)}</b></td></tr>
      <tr><td>Cins</td><td>${S.look?.gender === 'female' ? 'Qadın' : 'Kişi'}</td></tr>
      <tr><td>Yaş</td><td>${esc(S.age)}</td></tr><tr><td>FİN</td><td>${esc(S.fin)}</td></tr>
      <tr><td>Vətəndaşlıq</td><td>Azərbaycan</td></tr><tr><td>Sürücülük</td><td>${S.license ? 'Var ✔' : 'Yoxdur'}</td></tr></table>`;
    b.appendChild(c);
  });
}

// ---------- fraksiya bazaları (Polis / EMS / News) ----------
async function factionBasePanel(g, key, body) {
  const status = h('div', 'muted', 'Fraksiya məlumatı yüklənir…'); body.appendChild(status);
  let data;
  try { data = await api('/api/factions'); } catch (error) { status.textContent = error.message; return; }
  status.remove();
  const m = data.membership;
  if (!m || m.faction_key !== key) {
    body.appendChild(h('div', 'muted', `Sən ${FACTION_LABEL[key]} üzvü deyilsən. Telefon → 🏢 Fraksiyalar bölməsindən müraciət göndər; rəhbərlik təsdiq etdikdən sonra bura qayıt.`));
    return;
  }
  const render = (onDuty) => {
    body.innerHTML = '';
    const card = h('div', 'idcard'); const inner = h('div');
    inner.appendChild(txt('b', '', FACTION_LABEL[key])); inner.appendChild(txt('div', 'muted', `Rütbə: ${m.rank_key} · ${onDuty ? '🟢 Növbədə' : '⚪ Növbədən kənarda'}`));
    card.appendChild(inner); body.appendChild(card);
    body.appendChild(itemRow(onDuty ? '🛑' : '🧥', onDuty ? 'Növbəni bitir' : 'Növbəyə başla', onDuty ? 'Mülki geyimə qayıt' : 'Soyunma otağı: uniforma geyinilir (hamı görür)', null, onDuty ? 'Bitir' : 'Başla', (button) => guarded(button, async () => {
      const out = await post('/api/factions/duty', { on: !onDuty });
      g.applyDuty(out.uniform);
      if (!out.uniform) g.cancelFactionMission(true);
      UI.toast(out.uniform ? '🧥 Növbə başladı. Uniforma geyinildi.' : 'Növbə bitdi.', 'ok'); render(out.onDuty);
    })));
    if (onDuty && key === 'police') {
      body.appendChild(h('div', 'lbl', '🚔 LSPD patrul qarajı'));
      body.appendChild(h('div', 'muted', 'Bu xüsusi avtomobillər yalnız növbədə olan polis əməkdaşları üçündür.'));
      const policeCars = [
        ['police_lambo', 'Lamborghini Sesto Elemento Patrol'],
        ['police_shelby', 'Ford Shelby GT500 Patrol'],
        ['police_gtr', 'Nissan GT-R Black Edition Patrol'],
      ];
      for (const [model, label] of policeCars) body.appendChild(itemRow('🚓', label, 'Xidməti patrul avtomobilini çağır', null, 'Çağır', (button) => guarded(button, async () => {
        if (g.player.car) throw new Error('Əvvəlcə hazırkı avtomobildən düş.');
        const [{ loadPoliceModels }, { Car }] = await Promise.all([import('./assets.js'), import('./vehicles.js')]);
        await loadPoliceModels();
        await post('/api/factions/vehicle', { model });
        const old = g.cars.find((car) => !car.owned && car.spec.policeOnly);
        if (old) { g.scene.remove(old.obj); g.cars = g.cars.filter((car) => car !== old); }
        const p = g.player.char.root.position, heading = g.player.heading;
        const car = new Car(model, g.scene); car.owned = false; car.place(p.x + Math.sin(heading) * 5, p.z + Math.cos(heading) * 5, heading); g.cars.push(car);
        UI.toast(label + ' çağırıldı.', 'ok'); UI.closeModal();
      })));
    }
    if (onDuty) {
      const active = g.factionMission?.active;
      body.appendChild(itemRow('🎯', active ? 'Missiyanı dayandır' : 'Missiyalara başla', active ? 'Cari tapşırıq ləğv olunur' : 'Serverdə yoxlanılan növbəti tapşırıq (hədəf xəritədə)', null, active ? 'Dayan' : 'Başla', () => {
        if (active) g.cancelFactionMission(); else g.startFactionMission();
        UI.closeModal();
      }));
    } else body.appendChild(h('div', 'muted', 'Missiyalar yalnız növbədə (uniformada) olduqda işləyir.'));
  };
  render(!!m.on_duty);
}
function factionBase(g, key) {
  UI.openModal(`🏢 ${FACTION_BASE_LABEL[key]}`, (b) => { factionBasePanel(g, key, b); });
}

function hospital(g) {
  UI.openModal('🏥 Xəstəxana', (b) => {
    const status = h('div', 'muted', `Can: ${Math.round(g.S.health)}% · Müalicə 25 ₼`); b.appendChild(status);
    b.appendChild(itemRow('💊', 'Müalicə', 'Serverdə təsdiqlənən tam bərpa', 25, 'Müalicə ol', (button) => {
      if (g.S.health >= 99) return UI.toast('Tam sağlamsan.');
      return guarded(button, async () => {
        const d = await post('/api/profile/purchase', { item: 'treatment' });
        applyProfile(g, d.profile); g.S.health = 100; g.save(); sfx.buy(); UI.toast('Tam sağaldın ❤️', 'ok'); status.textContent = 'Can: 100%';
      });
    }));
    b.appendChild(h('div', 'lbl', 'EMS postu'));
    const emsBox = h('div'); b.appendChild(emsBox);
    factionBasePanel(g, 'ems', emsBox);
  });
}

function gas(g) {
  const car = g.player.car || g.findNearCar();
  if (!car) return UI.toast('Əvvəlcə maşınla yanacaq məntəqəsinə gəl.', 'err');
  UI.openModal('⛽ Yanacaq (AI-95) · ₼ 3 / 1%', (b) => {
    const render = () => {
      const pct = car.fuel / car.spec.tank * 100, cost = Math.ceil((100 - pct) * 3);
      b.innerHTML = `<div class="muted">Bak: ${car.fuel.toFixed(1)} / ${car.spec.tank} L (${Math.round(pct)}%) · Nağd ₼ ${fmt(g.S.cash)}</div>`;
      if (car.company || car.spec.policeOnly) {
        b.appendChild(itemRow('⛽', 'Tam doldur', 'Şirkət hesabına', 0, 'Doldur', () => { car.fuel = car.spec.tank; render(); }));
      } else b.appendChild(itemRow('⛽', 'Tam doldur', `Serverdə ödənilir · çatışmayan ${Math.round(100 - pct)}%`, cost, 'Doldur', (button) => {
        if (pct >= 99) return UI.toast('Bak artıq doludur.');
        return guarded(button, async () => {
          const data = await post('/api/profile/fuel/refill');
          applyProfile(g, data.profile); car.fuel = car.spec.tank; g.fuelWarned = false; g.save(); sfx.buy(); render(); UI.toast('Yanacaq dolduruldu.', 'ok');
        });
      }));
    };
    render();
  });
}

function taxi(g) {
  UI.openModal('🚕 Taksi Parkı', (b) => {
    if (g.S.job === 'taxi') b.appendChild(itemRow('🛑', 'Növbəni bitir', `Qazanc: ₼ ${fmt(g.S.stats.earned)} (ümumi)`, null, 'Bitir', () => { g.cancelMission(true); UI.toast('Növbə bitdi.'); UI.closeModal(); }));
    else b.appendChild(itemRow('🚕', 'Taksi növbəsinə başla', 'Pulsuz şirkət avtomobili · sürücülük vəsiqəsi lazımdır', null, 'Başla', () => { UI.closeModal(); g.startTaxi(); }));
    b.appendChild(itemRow('🚐', 'Marşrut taksisi', '5 dayanacaq · hər dayanacaq üçün ödəniş', null, 'Başla', () => { UI.closeModal(); g.startRoute(); }));
    b.appendChild(h('div', 'muted', 'Sərnişini götür, hədəfə apar, məsafəyə görə qazan. Gəlir serverdə təsdiqlənir.'));
  });
}
function courier(g) {
  UI.openModal('📦 Kuryer Anbarı', (b) => {
    if (g.S.job === 'courier') b.appendChild(itemRow('🛑', 'İşi dayandır', 'Qalan bağlamalar geri qaytarılır', null, 'Dayan', () => { g.cancelMission(); UI.closeModal(); }));
    else b.appendChild(itemRow('📦', '3 bağlama götür', 'Piyada və ya maşınla çatdır · məsafəyə görə qazan', null, 'Götür', () => { UI.closeModal(); g.startCourier(); }));
  });
}

function home(g) {
  UI.openModal('🏠 Ev', (b) => {
    const rent = h('div', 'muted', g.S.home ? `🏠 ${g.S.home} — aktiv` : 'Ev kirayəsi: 1,200 ₼ · server hesabında saxlanılır.'); b.appendChild(rent);
    b.appendChild(itemRow('🏠', 'Mərkəz mənzili', 'Daimi oyun profili üçün ev kirayələ', 1200, g.S.home ? 'Aktiv' : 'Kirayələ', (button) => guarded(button, async () => {
      const data = await post('/api/profile/home/rent');
      applyProfile(g, data.profile); g.save(); sfx.buy(); UI.toast('🏠 Mənzil kirayələndi!', 'ok'); rent.textContent = '🏠 ' + data.profile.home + ' — aktiv';
    }), !!g.S.home));
    b.appendChild(itemRow('🛏', 'Yat', 'Səhər 07:00-a qədər, enerji dolur', null, 'Yat', () => {
      if (g.S.energy > 70 && g.hour > 6 && g.hour < 21) return UI.toast('Hələ yuxun gəlmir.');
      UI.closeModal(); g.cancelMission(true);
      g.fadeThen(async () => { const S = g.S; try { const { vitals } = await api('/api/profile/sleep', { method: 'POST' }); for (const k of ['health', 'hunger', 'thirst', 'energy']) S[k] = vitals[k]; } catch (error) { UI.toast(error.message, 'err'); return; } g.hour = 7; g.save(); UI.toast('☀️ Sabahın xeyir! Oyun yadda saxlanıldı.', 'ok'); }, '😴 Yatırsan…');
    }));
    b.appendChild(itemRow('👕', 'Qarderob', 'Geyimini və saçını dəyiş', null, 'Aç', () => openWardrobe(g)));
    b.appendChild(itemRow('💾', 'Yadda saxla', '', null, 'Saxla', () => { g.save(); UI.toast('💾 Yadda saxlanıldı.', 'ok'); }));
  });
}

export function openWardrobe(g) {
  UI.openModal('👕 Qarderob', (b) => {
    const L = { ...g.S.look }, ch = g.player.char;
    const apply = () => { ch.setLook(L); g.S.look = { ...ch.look, uniform: g.S.look.uniform }; g.announceLook(); };
    if (L.uniform) b.appendChild(h('div', 'muted', '🧥 Növbədə uniforma geyinirsən. Seçdiyin mülki geyim növbədən sonra görünəcək.'));
    const sec = (t, id) => { b.appendChild(h('div', 'lbl', t)); const d = h('div', 'sw'); d.id = id; b.appendChild(d); return d; };
    UI.swatches(sec('Üst geyim', 'wS'), SHIRTS, L.shirt, (v) => { L.shirt = v; apply(); });
    UI.swatches(sec('Şalvar', 'wP'), PANTS, L.pants, (v) => { L.pants = v; apply(); });
    const hairBox = sec('Saç rəngi', 'wH');
    UI.swatches(hairBox, HAIRS, L.hair, (v) => { L.hair = v; apply(); paintHair(); }, false);
    function paintHair() { hairBox.querySelectorAll('i').forEach((el, i) => { el.style.background = `rgb(${HAIRS[i].map((c) => Math.round(Math.pow(Math.min(1, c * 3), 1 / 2.2) * 255)).join(',')})`; }); }
    paintHair();
    if (L.gender === 'female') {
      b.appendChild(h('div', 'lbl', 'Saç stili'));
      const row = h('div', 'tabs');
      for (const [key, label] of HAIR_STYLES) {
        const bt = h('button', 'btn small' + (L.hairStyle === key ? ' on' : ''), label);
        bt.onclick = () => { L.hairStyle = key; apply(); [...row.children].forEach((x) => x.classList.toggle('on', x === bt)); };
        row.appendChild(bt);
      }
      b.appendChild(row);
    }
    const pick = (title, key, options) => {
      b.appendChild(h('div', 'lbl', title));
      const row = h('div', 'tabs');
      for (const [value, label] of options) {
        const bt = h('button', 'btn small' + (L[key] === value ? ' on' : ''), label);
        bt.onclick = () => { L[key] = value; apply(); [...row.children].forEach((x) => x.classList.toggle('on', x === bt)); };
        row.appendChild(bt);
      }
      b.appendChild(row);
    };
    pick('Papaq', 'hat', [['none', 'Yoxdur'], ['cap', 'Kepka'], ['beanie', 'Bere'], ['fedora', 'Fötr']]);
    pick('Eynək', 'glasses', [['none', 'Yoxdur'], ['sun', 'Qara eynək'], ['clear', 'Şəffaf eynək']]);
    if (L.gender !== 'female') pick('Saqqal', 'beard', [[false, 'Yoxdur'], [true, 'Saqqal']]);
    pick('Ayaqqabı', 'shoes', [['#15151a', '⚫'], ['#f4f4f5', '⚪'], ['#7c2d12', '🟤'], ['#b91c1c', '🔴']]);
    b.appendChild(h('div', 'lbl', 'Hazır dəstlər'));
    const sets = h('div', 'tabs');
    for (const [label, set] of [['İşgüzar', { shirt: '#111827', pants: '#111111', jacket: true, hat: 'none', glasses: 'clear', shoes: '#15151a' }], ['Küçə', { shirt: '#b91c1c', pants: '#1e3a8a', jacket: false, hat: 'cap', glasses: 'none', shoes: '#f4f4f5' }], ['İdman', { shirt: '#0e7490', pants: '#374151', jacket: false, hat: 'beanie', glasses: 'none', shoes: '#f4f4f5' }], ['Gecə', { shirt: '#7c3aed', pants: '#111111', jacket: true, hat: 'fedora', glasses: 'sun', shoes: '#7c2d12' }]]) {
      const bt = h('button', 'btn small', label);
      bt.onclick = () => { Object.assign(L, set); apply(); openWardrobe(g); };
      sets.appendChild(bt);
    }
    b.appendChild(sets);
    const r = h('label', 'row', `<input type="checkbox" ${L.jacket ? 'checked' : ''}/> Uzunqol gödəkçə`);
    r.querySelector('input').onchange = (e) => { L.jacket = e.target.checked; apply(); };
    b.appendChild(r);
  });
}

export function handlePOI(g, poi) {
  const [kind, arg] = poi.id.split(':');
  if (kind === 'house') return houseMenu(Number(arg));
  if (kind === 'desk') return deskMenu(arg);
  if (kind === 'work') return labor(g, 'hands', () => work(g, { id: arg }));
  switch (poi.id) {
    case 'market': return foodShop(g, '🛒 Bakı Market', MARKET);
    case 'cayxana': return foodShop(g, '🍵 Çayxana', CAYXANA);
    case 'fishing': case 'mining': case 'lumber': case 'farming': return labor(g, ['fishing', 'farming'].includes(poi.id) ? 'sit' : 'hands', () => work(g, poi));
    case 'bank': return bankMenu(g);
    case 'dealer': return dealer(g);
    case 'civic': return civic(g);
    case 'hospital': return hospital(g);
    case 'police': return factionBase(g, 'police');
    case 'news': return factionBase(g, 'news');
    case 'gas': return gas(g);
    case 'taxi': return taxi(g);
    case 'courier': return courier(g);
    case 'home': return home(g);
    case 'tower': return UI.toast('🏰 Qız Qalası — Bakının simvolu, XII əsr abidəsi. İçəri girmək hələlik bağlıdır.');
  }
}

export function openPhone(g) {
  const tabs = ['👤 Profil', '💰 Maliyyə', '🚗 Maşınlar', '⚙ Ayarlar', '🏢 Fraksiyalar', '🎁 Hədiyyə', '🏆 Nailiyyətlər'];
  UI.openModal('📱 Telefon', (b) => {
    const bar = h('div', 'tabs'); const body = h('div'); b.appendChild(bar); b.appendChild(body);
    const S = g.S;
    const render = (i) => {
      [...bar.children].forEach((c, k) => c.classList.toggle('on', k === i)); body.innerHTML = '';
      if (i === 0) {
        const job = S.job === 'taxi' ? 'Taksi (növbədə)' : S.job === 'courier' ? 'Kuryer (növbədə)' : S.job === 'route' ? 'Marşrut (növbədə)' : (S.serverJob && S.serverJob !== 'İşsiz' ? S.serverJob : 'İşsiz');
        const c = h('div', 'idcard'); c.innerHTML = `<div class="ph">${S.look?.gender === 'female' ? '👩' : '🧑'}</div><table><tr><td>Ad Soyad</td><td><b>${esc(S.name)} ${esc(S.surname)}</b></td></tr><tr><td>Yaş</td><td>${esc(S.age)}</td></tr><tr><td>FİN</td><td>${esc(S.fin)}</td></tr><tr><td>Vəsiqə</td><td>${S.license ? 'Var ✔' : 'Yoxdur'}</td></tr><tr><td>İş</td><td>${esc(job)}${S.look?.uniform ? ' 🟢' : ''}</td></tr></table>`;
        body.appendChild(c);
        const k = h('div', 'kv'); k.style.marginTop = '1.4vmin'; k.innerHTML = `<span>Gediş sayı</span><b>${S.stats.rides}</b><span>Çatdırılan bağlama</span><b>${S.stats.parcels}</b><span>Ümumi qazanc</span><b>₼ ${fmt(S.stats.earned)}</b>`; body.appendChild(k);
        if (g.mission || g.factionMission?.active) body.appendChild(itemRow('🛑', 'İşi dayandır', 'Cari tapşırıq', null, 'Dayan', () => { g.cancelMission(); g.cancelFactionMission(true); UI.closeModal(); }));
      } else if (i === 1) {
        const k = h('div', 'kv'); k.innerHTML = `<span>Nağd</span><b>₼ ${fmt(S.cash)}</b><span>Bank hesabı</span><b>₼ ${fmt(S.bank)}</b>`; body.appendChild(k);
        body.appendChild(h('div', 'muted', 'Pul yatırmaq/çıxarmaq üçün Aze Bank ATM-ə get.'));
        const hist = h('div'); body.appendChild(hist);
        api('/api/profile/transactions?limit=8').then((d) => {
          if (!d.transactions.length) return;
          hist.appendChild(h('div', 'lbl', 'Son əməliyyatlar'));
          for (const t of d.transactions) hist.appendChild(txt('div', 'muted', `${new Date(t.createdAt).toLocaleString('az')} · nağd ${t.cashDelta >= 0 ? '+' : ''}${t.cashDelta} · bank ${t.bankDelta >= 0 ? '+' : ''}${t.bankDelta}`));
        }).catch(() => {});
      } else if (i === 2) {
        const status = h('div', 'muted', 'Server qarajı yüklənir…'); body.appendChild(status);
        const loadGarage = async () => {
          try {
            const { profile } = await api('/api/profile'); applyProfile(g, profile); body.innerHTML = '';
            const car = g.cars.find((x) => x.owned);
            if (!profile.ownedVehicles.length) { body.appendChild(h('div', 'muted', 'Hələ şəxsi avtomobilin yoxdur. Avtosalondan al.')); return; }
            if (car) body.appendChild(txt('div', 'idcard', `🚘 ${car.spec.name} · ${car.fuel.toFixed(0)} / ${car.spec.tank} L`));
            body.appendChild(h('div', 'lbl', 'Qaraj'));
            for (const model of profile.ownedVehicles) {
              const spec = CAR_SPECS[model]; if (!spec) continue;
              const selected = profile.selectedVehicle === model;
              body.appendChild(itemRow(model === 'modern' ? '🚘' : '🏎️', spec.name, selected ? 'Aktiv model' : 'Bu modeli çıxar', null, selected ? 'Aktiv' : 'Seç', (button) => guarded(button, async () => {
                if (car?.driven) return UI.toast('Modeli dəyişmək üçün avtomobildən düş.', 'err');
                await api('/api/profile/vehicle/select', { method: 'PATCH', body: JSON.stringify({ selectedVehicle: model }) });
                if (car) { const pos = { x: car.pos.x, z: car.pos.z, h: car.h, fuel: car.fuel / car.spec.tank * CAR_SPECS[model].tank }; g.scene.remove(car.obj); g.cars = g.cars.filter((x) => x !== car); g.spawnOwnedCar({ id: model, ...pos }); }
                g.save(); UI.toast('Qaraj modeli dəyişdirildi.', 'ok'); await loadGarage();
              }), selected));
            }
            if (car) body.appendChild(itemRow('📍', 'Avtomobili çağır', 'Maşını yanına gətir', null, 'Çağır', () => callCar(g, car)));
          } catch (error) { status.textContent = error.message; }
        };
        loadGarage();
      } else if (i === 3) {
        const q = h('div', 'tabs'); ['low', 'med', 'high'].forEach((k) => { const bt = h('button', 'btn small' + (g.settings.quality === k ? ' on' : ''), { low: 'Aşağı', med: 'Orta', high: 'Yüksək' }[k]); bt.onclick = () => { g.applyQuality(k); render(3); }; q.appendChild(bt); });
        body.appendChild(h('div', 'lbl', 'Qrafika')); body.appendChild(q);
        const slider = (label, val, min, max, step, fn) => { const l = h('label', '', `${esc(label)}<input type="range" min="${min}" max="${max}" step="${step}" value="${val}" style="width:100%"/>`); l.querySelector('input').oninput = (e) => fn(+e.target.value); body.appendChild(l); };
        slider('Səs', g.settings.volume, 0, 1, 0.05, (v) => { g.settings.volume = v; setVolume(v); g.saveSettings(); });
        slider('Kamera həssaslığı', g.settings.sens, 0.4, 2.2, 0.1, (v) => { g.settings.sens = v; g.saveSettings(); });
        const row = h('div', 'row'); row.style.marginTop = '1.4vmin';
        const sv = h('button', 'btn small', '💾 Saxla'); sv.onclick = () => { g.save(); UI.toast('Yadda saxlanıldı.', 'ok'); };
        const mn = h('button', 'btn small', '🏠 Ana menyu'); mn.onclick = () => { g.save(); UI.closeModal(); setTimeout(() => location.reload(), 350); };
        row.append(sv, mn); body.appendChild(row);
      } else if (i === 4) {
        body.appendChild(h('div', 'muted', 'Fraksiya məlumatları yüklənir…'));
        const load = async () => {
          try {
            const data = await api('/api/factions'); body.innerHTML = '';
            const current = data.membership, application = data.application;
            if (current) {
              const f = data.factions.find((x) => x.key === current.faction_key);
              const card = h('div', 'idcard'); card.appendChild(txt('h3', '', `${f?.icon || ''} ${f?.name || current.faction_key}`));
              card.appendChild(txt('div', 'muted', `Rütbə: ${current.rank_key} · ${f?.uniform ? (current.on_duty ? '🟢 Növbədə' : '⚪ Növbədən kənarda') : 'aktiv üzv'}`)); body.appendChild(card);
              if (f?.uniform) body.appendChild(txt('div', 'muted', `Növbəyə başlamaq və uniforma geyinmək üçün: ${FACTION_BASE_LABEL[current.faction_key]}.`));
              const leave = h('button', 'btn', 'Fraksiyadan çıx');
              leave.onclick = () => { if (!confirm('Fraksiyadan çıxmaq istəyirsən?')) return; guarded(leave, async () => { await post('/api/factions/leave'); g.applyDuty(null); g.cancelFactionMission(true); g.save(); UI.toast('Fraksiyadan çıxdın.', 'ok'); load(); }); };
              body.appendChild(leave);
            } else {
              if (application?.status === 'pending') body.appendChild(h('div', 'muted', '⏳ Müraciətin rəhbərlik tərəfindən yoxlanılır.'));
              else if (application?.status === 'rejected') body.appendChild(h('div', 'muted', 'Son müraciətin rədd edilib. Yenidən müraciət edə bilərsən.'));
              else if (application?.status === 'approved') body.appendChild(h('div', 'muted', 'Müraciətin təsdiqlənib. Fraksiya aktivləşir, səhifəni yenilə.'));
              data.factions.forEach((f) => {
                const card = h('div', 'item'); card.appendChild(txt('div', 'ic', f.icon));
                const info = h('div', 'tx'); info.appendChild(txt('b', '', f.name)); info.appendChild(txt('span', '', f.description)); card.appendChild(info);
                const button = h('button', 'btn small', ['taxi', 'courier', 'mechanic'].includes(f.key) ? 'Qoşul' : 'Müraciət'); button.disabled = application?.status === 'pending';
                button.onclick = () => guarded(button, async () => { const out = await post('/api/factions/apply', { faction: f.key }); UI.toast(out.message, 'ok'); load(); });
                card.appendChild(button); body.appendChild(card);
              });
            }
          } catch (e) { body.innerHTML = ''; body.appendChild(txt('div', 'muted', e.message)); }
        };
        load();
      } else if (i === 5) {
        const status = h('div', 'muted', 'Gündəlik mükafat məlumatı yüklənir…'); body.appendChild(status);
        const panel = h('div', 'idcard'); body.appendChild(panel);
        const claim = h('button', 'btn primary wide', '🎁 250 ₼ mükafatı götür'); body.appendChild(claim);
        const loadReward = async () => {
          try {
            const data = await api('/api/profile/daily-reward');
            panel.innerHTML = '';
            panel.appendChild(h('h3', '', '🎁 Gündəlik mükafat'));
            panel.appendChild(txt('div', 'muted', `Ardıcıl giriş seriyası: ${data.streak}/7 gün`));
            panel.appendChild(h('div', 'muted', 'Hər gün 250 ₼ · 7-ci ardıcıl gündə əlavə 1,000 ₼'));
            const track = h('div', 'row'); track.style.justifyContent = 'space-between'; track.style.marginTop = '12px';
            for (let day = 1; day <= 7; day++) { const cell = h('div', 'card', day === 7 ? '⭐' : '🎁'); cell.style.padding = '8px'; cell.style.opacity = day <= data.streak ? '1' : '0.45'; track.appendChild(cell); }
            panel.appendChild(track);
            claim.disabled = data.claimedToday;
            claim.textContent = data.claimedToday ? '✅ Bugünkü mükafat götürülüb' : '🎁 250 ₼ mükafatı götür';
            status.textContent = data.claimedToday ? 'Sabah yenidən gəl!' : 'Bugünkü mükafat səni gözləyir.';
          } catch (error) { status.textContent = error.message; claim.disabled = true; }
        };
        claim.onclick = async () => {
          claim.disabled = true; status.textContent = 'Mükafat serverdə yoxlanılır…';
          try {
            const result = await post('/api/profile/daily-reward/claim');
            S.cash = Number(result.profile.cash); S.bank = Number(result.profile.bank); g.save();
            sfx.money(); UI.toast(`🎉 ${result.reward} ₼ mükafat qazandın!`, 'ok'); await loadReward();
          } catch (error) { status.textContent = error.message; UI.toast(error.message, 'err'); await loadReward(); }
        };
        loadReward();
      } else if (i === 6) {
        const status = h('div', 'muted', 'Statistika və nailiyyətlər yüklənir…'); body.appendChild(status);
        (async () => {
          try {
            const d = await api('/api/profile/progress'); const st = d.stats; body.innerHTML = '';
            const grid = h('div', 'kv'); grid.innerHTML = `<span>Missiyalar</span><b>${st.missions}</b><span>Gündəlik seriya</span><b>${st.dailyStreak}/7</b><span>Can</span><b>${st.health}%</b><span>Aclıq</span><b>${st.hunger}%</b><span>Susuzluq</span><b>${st.thirst}%</b><span>Enerji</span><b>${st.energy}%</b>`; body.appendChild(grid);
            body.appendChild(h('h3', '', '🏆 Açılmış nailiyyətlər'));
            if (!d.achievements.length) body.appendChild(h('div', 'muted', 'Hələ nailiyyət açılmayıb. Missiyaları tamamla və gündəlik daxil ol.'));
            const labels = { first_10_missions: '🎯 İlk 10 missiya' };
            for (const a of d.achievements) body.appendChild(txt('div', 'item', labels[a.key] || a.key));
          } catch (e) { status.textContent = e.message; }
        })();
      }
    };
    tabs.forEach((t, i) => { const bt = h('button', 'btn small', t); bt.onclick = () => render(i); bar.appendChild(bt); });
    render(0);
  });
}

function callCar(g, c) {
  if (c.driven) return UI.toast('Maşın artıq səndədir.');
  const pp = g.player.char.root.position, yaw = g.cam.yaw;
  for (const [dist, off] of [[7, 0], [7, 4], [7, -4], [10, 0], [4, 5], [4, -5]]) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const x = pp.x + fx * dist + rx * off, z = pp.z + fz * dist + rz * off;
    if (!g.world.pointBlocked(x, z, 2.4) && Math.abs(x) < 128 && z > -142 && z < 128) { c.place(x, z, Math.atan2(-fx, -fz)); UI.toast('🚗 Maşın yanına gətirildi.', 'ok'); UI.closeModal(); return; }
  }
  UI.toast('Burada maşını çağırmaq mümkün deyil, yola yaxınlaş.', 'err');
}
