// Fiziki qarşılıqlı əlaqə: oyunçuya və obyektə yaxınlaş, düymə ilə seç.
import * as UI from './ui.js';

const send = (text) => window.__multiplayer?.sendChat(text);
function panel(title, groups, inputHint) {
  UI.openModal(title, (body) => {
    let input;
    if (inputHint) { input = document.createElement('input'); input.placeholder = inputHint; input.style.cssText = 'width:100%;padding:10px;margin-bottom:8px'; body.append(input); }
    for (const [label, run] of groups) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.style.margin = '4px';
      b.onclick = () => { if (run(input?.value.trim()) !== false) UI.closeModal(); };
      body.append(b);
    }
  });
}
export function playerMenu(g, r) {
  const u = r.user, cmd = (c) => () => send(c);
  const rows = [['🪪 Vəsiqə göstər', cmd('/show id')], ['🚗 Sürücülük vəsiqəsi', cmd('/show license')]];
  for (const n of [10, 100, 1000]) rows.push([`💵 ${n} ₼ ver`, cmd(`/pay ${u} ${n}`)]);
  rows.push(['💍 Evlilik təklifi', cmd(`/marry ${u}`)], ['🗳 Merə səs ver', cmd(`/vote ${u}`)],
    ['🧾 50 ₼ faktura', cmd(`/bill ${u} 50`)], ['📱 SMS göndər (yuxarıda yaz)', (t) => (t ? send(`/sms ${u} ${t}`) : (UI.toast('Mətn yaz.', 'err'), false))],
    ['🔑 Ev açarı ver', () => { setTimeout(() => panel('Hansı ev?', [1, 2, 3, 4, 5, 6].map((n) => [`Ev #${n}`, cmd(`/house key ${n} ${u}`)]))); }]);
  if (r.character.pose === 'lie') rows.unshift(['🚑 Ayılt (EMS)', cmd(`/aid ${u}`)]);
  if (g.isPolice) rows.push(['🔗 Qandalla', cmd(`/cuff ${u}`)], ['🔓 Qandalı aç', cmd(`/uncuff ${u}`)], ['✋ Apar', cmd(`/drag ${u}`)], ['🔍 Axtar', cmd(`/frisk ${u}`)]);
  panel(`👤 ${r.name}`, rows, 'SMS mətni');
}
export function houseMenu(n) {
  const c = (x) => () => send(`/house ${x}`);
  panel(`🏠 Ev #${n}`, [['Satın al', c(`buy ${n}`)], ['Sat (60%)', c(`sell ${n}`)], ['Depoya 100 ₼', c(`put ${n} 100`)], ['Depoya 1000 ₼', c(`put ${n} 1000`)], ['Depodan 100 ₼', c(`take ${n} 100`)], ['Depodan 1000 ₼', c(`take ${n} 1000`)], ['Qiymətlər', c('list')]]);
}
export function deskMenu(id) {
  const c = (x) => () => send(x);
  if (id === 'bail') return panel('⚖ Girov masası', [['Girov ödə', c('/bail')]]);
  panel('💼 Kredit və maaş', [['1000 ₼ kredit', c('/loan take 1000')], ['5000 ₼ kredit', c('/loan take 5000')], ['100 ₼ ödə', c('/loan pay 100')], ['1100 ₼ ödə', c('/loan pay 1100')], ['Maaş al', c('/salary')], ['Zənginlər', c('/top')]]);
}
export function offerMenu(text) { panel(text, [['✅ Qəbul et', () => send('/ok')], ['❌ İmtina', () => true]]); }

/** İş: bir neçə saniyə yerində qalıb animasiya ilə işləyirsən. */
export function labor(g, poseName, done) {
  if (g.working || g.downed) return;
  g.working = true;
  const start = g.player.char.root.position.clone();
  window.__multiplayer?.setPose(poseName);
  const bar = document.createElement('progress');
  bar.max = 40; bar.value = 0; bar.style.cssText = 'position:fixed;left:25%;width:50%;bottom:30%;z-index:40';
  document.body.append(bar);
  const timer = setInterval(() => {
    const moved = g.player.char.root.position.distanceTo(start) > 1 || g.player.car || g.downed;
    if (!moved && ++bar.value < 40) return;
    clearInterval(timer); bar.remove(); g.working = false;
    if (!g.downed) window.__multiplayer?.setPose('stop');
    if (!moved) done();
  }, 100);
}
