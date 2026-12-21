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
  const originalSendChat = game.sendChat.bind(game);
  game.sendChat = (message) => { originalSendChat(message); multiplayer.sendChat(message); };
  $('loadBar').style.width = '100%';

  const goMenu = () => {
    UI.show('loading', false); game.setMode('menu');
    UI.show('btnContinue', game.hasSave());
  };
  setTimeout(goMenu, 250);

  $('btnContinue').onclick = () => { initAudio(); game.beginGame({ ...defaultState(), ...game.loadJSON('azerplife_save_v1') }, false); multiplayer.start(); };
  $('btnNew').onclick = () => { initAudio(); game.openCreator(); };
  $('btnBackMenu').onclick = () => { game.setMode('menu'); UI.show('btnContinue', game.hasSave()); };
  $('btnStart').onclick = () => { if (game.finishCreator()) multiplayer.start(); };
  $('inAge').oninput = (e) => { $('ageVal').textContent = e.target.value; };
  $('inJacket').onchange = (e) => { game.draft.look.jacket = e.target.checked; game.player.char.setLook(game.draft.look); };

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
