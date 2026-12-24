// ⭐ menyu: əmrləri yazmadan toxunaraq işlətmək.
import { getLocale } from './locale.js';

const TR = { 'İş': 'İş', 'Pul/Çanta': 'Para/Çanta', 'Sosial': 'Sosyal', 'Xidmət': 'Hizmet' };
const HINTS = { 'məbləğ': 'miktar', 'əşya': 'eşya', 'say': 'adet', 'mətn': 'metin', 'hadisə': 'olay', 'yer': 'yer', 'ad': 'ad' };
const G = {
  'İş': 'fish mine wood farm courier taxi bus truck news clean skills achievements quest workers',
  'Pul/Çanta': 'bal dep:məbləğ wd:məbləğ transfer:ad_məbləğ shop buy:əşya_say sell:əşya_say bag consume:əşya give:ad_əşya_say rich',
  'Sosial': 'bio:mətn whois:ad contact:ad contacts block:ad unblock:ad w:ad_mətn note:mətn notes greet:ad showid:ad uncontact:ad blocklist clearnotes online near coin',
  'Xidmət': '911:hadisə 103:hadisə r:mətn ad:mətn taxicall mechcall gps:yer loc',
};
export function mountFeatureMenu(send) {
  if (document.getElementById('fx-btn')) return;
  const el = (tag, css, text, parent) => { const e = document.createElement(tag); e.style.cssText = css; e.textContent = text; parent.append(e); return e; };
  const btn = el('button', 'position:fixed;right:8px;top:35%;z-index:50;width:44px;height:44px;border-radius:50%;border:0;background:#222c;font-size:22px', '⭐', document.body);
  btn.id = 'fx-btn';
  const box = el('div', 'position:fixed;inset:8% 6%;z-index:51;overflow:auto;background:#111e;color:#fff;border-radius:12px;padding:12px;display:none', '', document.body);
  btn.onclick = () => { box.style.display = box.style.display === 'none' ? 'block' : 'none'; };
  const tr = getLocale() === 'tr';
  for (const [title, list] of Object.entries(G)) {
    el('h4', 'margin:8px 0', tr ? TR[title] : title, box);
    for (const entry of list.split(' ')) {
      const [cmd, hint] = entry.split(':');
      el('button', 'margin:3px;padding:8px 10px;border:0;border-radius:8px;background:#2d3b55;color:#fff', `/${cmd}`, box).onclick = () => {
        const arg = hint ? window.prompt(`/${cmd} — ${hint.split('_').map((w) => (tr ? HINTS[w] || w : w)).join(' ')}`) : '';
        if (arg === null) return;
        box.style.display = 'none'; send(`/${cmd} ${arg}`.trim());
      };
    }
  }
}
