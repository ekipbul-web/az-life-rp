import './style.css';
import * as THREE from 'three';
import { loadModels } from './assets.js';
import { initInput } from './input.js';
import { initAudio } from './audio.js';
import { Game, defaultState } from './game.js';
import * as UI from './ui.js';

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
  $('loadBar').style.width = '100%';

  const goMenu = () => {
    UI.show('loading', false); game.setMode('menu');
    UI.show('btnContinue', game.hasSave());
  };
  setTimeout(goMenu, 250);

  $('btnContinue').onclick = () => { initAudio(); game.beginGame({ ...defaultState(), ...game.loadJSON('azerplife_save_v1') }, false); };
  $('btnNew').onclick = () => { initAudio(); game.openCreator(); };
  $('btnBackMenu').onclick = () => { game.setMode('menu'); UI.show('btnContinue', game.hasSave()); };
  $('btnStart').onclick = () => game.finishCreator();
  $('inAge').oninput = (e) => { $('ageVal').textContent = e.target.value; };
  $('inJacket').onchange = (e) => { game.draft.look.jacket = e.target.checked; game.player.char.setLook(game.draft.look); };

  $('chatSend').onclick = () => { const i = $('chatInput'); game.sendChat(i.value); i.value = ''; game.closeChat(); };
  $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('chatSend').click(); });
  $('chatClose').onclick = () => game.closeChat();
  document.querySelectorAll('#chatBox [data-q]').forEach((b) => { b.onclick = () => { const i = $('chatInput'); i.value = b.dataset.q; i.focus(); }; });

  const clock = new THREE.Clock();
  renderLoop(game, clock);
}

function renderLoop(game, clock) {
  game.renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta());
    game.frame(dt);
  });
}
boot();
