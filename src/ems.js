// Huşsuzluq: ölmək əvəzinə EMS gözləmək.
import { post } from './api.js';
import * as UI from './ui.js';
import { applyProfile } from './rp.js';

export async function goDown(g) {
  if (g.downed) return;
  g.downed = true;
  g.cancelMission(true); g.cancelFactionMission(true);
  if (g.player.car) g.exitCar(true);
  window.__multiplayer?.setPose('lie');
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:50;background:#000c;color:#fff;padding:16px;border-radius:12px;text-align:center';
  const label = document.createElement('p'), btn = document.createElement('button');
  label.textContent = '🚑 Huşunu itirdin. EMS çağırılır…';
  btn.textContent = 'Xəstəxanaya apar (40 ₼)'; btn.disabled = true;
  box.append(label, btn); document.body.append(box); g.downedBox = box;
  let wait = 20;
  const down = () => post('/api/profile/down').then((r) => { wait = r.wait; return true; }).catch(() => false);
  let known = await down();
  g.downedTimer = setInterval(async () => {
    if (!known) known = await down();
    wait = Math.max(0, wait - 1); btn.disabled = wait > 0;
    label.textContent = wait ? `🚑 EMS gözlənilir… ${wait} san.` : '🚑 İstəsən xəstəxanaya gedə bilərsən.';
  }, 1000);
  btn.onclick = async () => {
    try {
      const o = await post('/api/profile/respawn');
      applyProfile(g, o.profile);
      const poi = g.world.pois.find((q) => q.id === 'hospital');
      g.player.char.root.position.set(poi.x, 0.15, poi.z + 2);
      revive(g, 55);
    } catch (error) { UI.toast(error.message, 'err'); }
  };
}

export function revive(g, health) {
  if (!g.downed) return;
  window.__multiplayer?.setPose('stop');
  clearInterval(g.downedTimer); g.downedBox?.remove(); g.downed = false;
  const S = g.S;
  S.health = Math.max(S.health, health);
  for (const k of ['hunger', 'thirst', 'energy']) S[k] = Math.max(S[k], health === 55 ? 40 : S[k]);
  g.save();
}
