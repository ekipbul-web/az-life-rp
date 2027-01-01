// Əmrləri yazmadan istifadə etmək üçün RP menyusu.
const ACTIONS = [['Otur', '/anim sit'], ['Uzan', '/anim lie'], ['Əllər yuxarı', '/anim hands'], ['Rəqs', '/anim dance'], ['Siqaret', '/anim smoke'], ['Dayan', '/anim stop'], ['📩 Gələn SMS', '/inbox']];

export function initMenu(send) {
  const el = (tag, css, text = '') => { const n = document.createElement(tag); n.style.cssText = css; n.textContent = text; return n; };
  const btn = 'margin:3px;padding:8px 10px;border-radius:8px;border:0;background:#26344d;color:#fff';
  const open = el('button', btn + ';position:fixed;left:8px;top:45%;z-index:40', '🕺');
  const panel = el('div', 'position:fixed;left:56px;top:25%;width:min(260px,70vw);z-index:40;background:#0d1320ee;padding:8px;border-radius:12px;display:none');
  for (const [label, command] of ACTIONS) { const b = el('button', btn, label); b.onclick = () => { send(command); panel.style.display = 'none'; }; panel.append(b); }
  open.onclick = () => { panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; };
  document.body.append(open, panel);
  // Yeni oyunçu üçün bir dəfəlik rəhbər.
  let seen = false;
  try { seen = localStorage.getItem('rpGuide') === '1'; } catch {}
  if (seen) return;
  const guide = el('div', 'position:fixed;left:50%;top:20%;transform:translateX(-50%);width:min(320px,85vw);z-index:60;background:#0d1320f5;color:#fff;padding:16px;border-radius:12px;white-space:pre-line');
  guide.textContent = 'AZ Life RP-yə xoş gəldin\n\nQapıya və ya adama yaxınlaşıb əlaqə düyməsini bas.\nBalıq tut, mədəndə, meşədə və ya tarlada işləyib pul qazan.\nMarketdən yemək və su al.\nHuşunu itirsən, EMS-i gözlə.\n';
  const ok = el('button', btn, 'Oyuna başla');
  ok.onclick = () => { guide.remove(); try { localStorage.setItem('rpGuide', '1'); } catch {} };
  guide.append(ok); document.body.append(guide);
}
