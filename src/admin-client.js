import * as UI from './ui.js';
import { api } from './api.js';
import { Car, CAR_SPECS } from './vehicles.js';
import { loadPoliceModels } from './assets.js';
import { applyProfile } from './rp.js';
import { offerMenu } from './physical.js';
import { revive } from './ems.js';

export async function handleAdmin(g, m) {
  const a = g.adm;
  if (!g.S) return;
  if (m.action === 'revived') { revive(g, 40); return UI.toast('🚑 EMS səni ayıltdı.', 'ok'); }
  if (m.action === 'offer') return offerMenu(m.text);
  if (m.action === 'heal') revive(g, 100);
  if (m.action === 'effects' && m.effects.health > 0) revive(g, m.effects.health);
  if (['god', 'noclip', 'inv'].includes(m.action)) a[m.action] = m.on;
  else if (m.action === 'speed') a.speed = m.value;
  else if (m.action === 'spec') a.spec = m.id;
  else if (m.action === 'heal') { Object.assign(g.S, { health: 100, hunger: 100, thirst: 100, energy: 100 }); UI.toast('Admin səni sağaltdı.', 'ok'); }
  else if (m.action === 'fix' || m.action === 'repair') { const c = g.player.car || g.findNearCar(); if (c) { c.hp = 100; if (m.action === 'fix') c.fuel = c.spec.tank; } }
  else if (m.action === 'effects') { for (const [k, v] of Object.entries(m.effects)) if (k in g.S) g.S[k] = Math.min(100, g.S[k] + v); g.save(); }
  else if (m.action === 'wanted') { g.S.wanted = m.level; if (m.level) UI.toast('🚨 Axtarışdasan ' + '★'.repeat(m.level), 'err'); }
  else if (m.action === 'cuffed') { a.cuffed = m.on; if (m.on && g.player.car) g.exitCar(true); UI.toast(m.on ? '🔗 Qandallandın.' : 'Qandal açıldı.', m.on ? 'err' : 'ok'); }
  else if (m.action === 'profile') { applyProfile(g, (await api('/api/profile')).profile); g.save(); }
  else if (m.action === 'veh') {
    if (g.player.car) return UI.toast('Əvvəlcə maşından düş.', 'err');
    if (CAR_SPECS[m.model].policeOnly) await loadPoliceModels();
    const p = g.player.char.root.position, h = g.player.heading, c = new Car(m.model, g.scene);
    c.admin = true; c.place(p.x + Math.sin(h) * 5, p.z + Math.cos(h) * 5, h); g.cars.push(c);
  } else if (m.action === 'dv') {
    const c = g.findNearCar();
    if (c?.admin) { g.scene.remove(c.obj); g.cars = g.cars.filter((x) => x !== c); }
  }
}

export function adminPanel(g, mp) {
  UI.openModal('🛡️ Admin paneli', (body) => {
    const target = UI.h('input', 'field'); target.placeholder = 'İstifadəçi adı'; target.value = g.adm.target || '';
    const value = UI.h('input', 'field'); value.placeholder = 'Dəyər (dəqiqə, məbləğ, səbəb, mətn)';
    target.oninput = () => { g.adm.target = target.value.trim(); };
    body.append(target, value);
    const group = (title, list) => {
      body.appendChild(UI.h('div', 'lbl', title));
      const row = UI.h('div', 'tabs');
      for (const [label, cmd, ...use] of list) {
        const b = UI.h('button', 'btn small', label);
        b.onclick = () => {
          const parts = use.map((u) => (u === 't' ? target.value.trim() : u === 'v' ? value.value.trim() : u));
          if (parts.some((x) => !x)) return UI.toast('Lazımi sahəni doldur.', 'err');
          mp.sendChat(['/' + cmd, ...parts].join(' ')); UI.closeModal();
        };
        row.appendChild(b);
      }
      body.appendChild(row);
    };
    group('Özüm', [['🛡 God', 'god'], ['👻 Görünməz', 'inv'], ['🧱 Noclip', 'noclip'], ['⚡ x1', 'speed', '1'], ['⚡ x3', 'speed', '3'], ['⚡ x6', 'speed', '6']]);
    group('Oyunçu', [['Siyahı', 'players'], ['TP ona', 'tp', 't'], ['Gətir', 'bring', 't'], ['Qaytar', 'return', 't'], ['İzlə', 'spec', 't'], ['İzləmə bitsin', 'spec'], ['Sağalt', 'heal', 't'], ['Hamını sağalt', 'healall']]);
    group('Cəza', [['Xəbərdarlıq', 'warn', 't', 'v'], ['Sustur', 'mute', 't', 'v'], ['Həbs', 'jail', 't', 'v'], ['Azad et', 'unjail', 't'], ['Kick', 'kick', 't'], ['Freeze', 'freeze', 't'], ['Unfreeze', 'unfreeze', 't'], ['Ban 1 gün', 'ban', 't', '1', 'v'], ['Unban', 'unban', 't']]);
    group('Teleport', [['Polis', 'tp', 'police'], ['Xəstəxana', 'tp', 'hospital'], ['Bank', 'tp', 'bank'], ['Avtosalon', 'tp', 'dealer'], ['Meydan', 'tp', '0', '-49']]);
    group('Nəqliyyat', [['Sedan', 'veh', 'modern'], ['Coupe', 'veh', 'wedge'], ['Lambo', 'veh', 'police_lambo'], ['GT-R', 'veh', 'police_gtr'], ['Təmir', 'fix'], ['Sil', 'dv']]);
    group('Dünya və iqtisadiyyat', [['☀️', 'weather', 'clear'], ['☁️', 'weather', 'cloudy'], ['🌧', 'weather', 'rain'], ['Gündüz', 'time', '12'], ['Gecə', 'time', '23'], ['Pul ver', 'givemoney', 't', 'v'], ['Pul al', 'takemoney', 't', 'v'], ['Elan', 'announce', 'v'], ['A-chat', 'a', 'v'], ['Şikayətlər', 'reports'], ['Şikayəti bağla', 'closereport', 'v']]);
  });
}

export function bagPanel(mp) {
  UI.openModal('🎒 Çanta', (body) => {
    const name = UI.h('input', 'field'); name.placeholder = 'Yaxındakı oyunçu';
    const price = UI.h('input', 'field'); price.type = 'number'; price.placeholder = 'Xidmət qiyməti';
    const run = (text) => { mp.sendChat(text); UI.closeModal(); };
    const button = (label, fn) => { const b = UI.h('button', 'btn small', label); b.onclick = fn; return b; };
    body.append(button('Çantaya bax', () => run('/bag')));
    for (const [key, label] of [['water', '💧 Su'], ['bread', '🍞 Çörək'], ['sandwich', '🥪 Sendviç'], ['energy_drink', '🔋 Enerji'], ['medkit', '🩹 Aptek'], ['repair_kit', '🧰 Təmir dəsti']]) {
      const row = UI.h('div', 'tabs');
      row.append(UI.h('b', '', label), button('Al', () => run('/buy ' + key)));
      if (key !== 'repair_kit') row.append(button('İstifadə et', () => run('/use ' + key)));
      row.append(button('Ver', () => (name.value.trim() ? run(`/give ${name.value.trim()} ${key} 1`) : UI.toast('Oyunçu adını yaz.', 'err'))));
      body.appendChild(row);
    }
    const offer = (kind) => (name.value.trim() && price.value ? run(`/offer ${kind} ${name.value.trim()} ${price.value}`) : UI.toast('Ad və qiymət yaz.', 'err'));
    body.append(name, price, button('🔧 Təmir təklif et', () => offer('repair')), button('🚑 Müalicə təklif et', () => offer('heal')), button('✅ Qəbul et', () => run('/accept')), button('✖ Rədd et', () => run('/decline')));
  });
}

export function policePanel(mp) {
  UI.openModal('👮 Polis planşeti', (body) => {
    const name = UI.h('input', 'field'); name.placeholder = 'Şübhəlinin istifadəçi adı';
    const num = UI.h('input', 'field'); num.placeholder = 'Ulduz (1-5) və ya cərimə məbləği';
    const why = UI.h('input', 'field'); why.placeholder = 'Səbəb';
    const row = UI.h('div', 'tabs');
    for (const [label, cmd, ...need] of [['Qandalla', 'cuff', name], ['Aç', 'uncuff', name], ['Apar', 'drag', name], ['Axtar', 'frisk', name], ['Axtarışa ver', 'wanted', name, num, why], ['Axtarışı sil', 'clear', name], ['Cərimə', 'fine', name, num, why], ['Həbs et', 'arrest', name], ['Qeydlər', 'record', name], ['Axtarışdakılar', 'mdc']]) {
      const b = UI.h('button', 'btn small', label);
      b.onclick = () => {
        const parts = need.map((i) => i.value.trim());
        if (parts.some((x) => !x)) return UI.toast('Lazımi sahəni doldur.', 'err');
        mp.sendChat(['/' + cmd, ...parts].join(' ')); UI.closeModal();
      };
      row.appendChild(b);
    }
    body.append(name, num, why, row);
  });
}
