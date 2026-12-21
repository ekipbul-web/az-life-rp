import * as UI from './ui.js';
import { h, itemRow, fmt } from './ui.js';
import { CAR_SPECS } from './vehicles.js';
import { SKINS, HAIRS, SHIRTS, PANTS } from './character.js';
import { sfx, setVolume } from './audio.js';

const MARKET = [
  { icon: '💧', name: 'Su (0.5 L)', key: 'water', price: 1, fx: { thirst: 35 } },
  { icon: '🍞', name: 'Çörək', key: 'bread', price: 2, fx: { hunger: 25 } },
  { icon: '🥪', name: 'Sendviç', key: 'sandwich', price: 4, fx: { hunger: 45 } },
  { icon: '🥤', name: 'Kola', key: 'cola', price: 2, fx: { thirst: 25, energy: 6 } },
  { icon: '🍫', name: 'Şokolad', key: 'chocolate', price: 2, fx: { hunger: 10, energy: 10 } },
  { icon: '🔋', name: 'Enerji içkisi', key: 'energy_drink', price: 3, fx: { energy: 35, thirst: 10 } },
];
const CAYXANA = [
  { icon: '🍵', name: 'Armudu çay', key: 'tea', price: 2, fx: { thirst: 25, energy: 12 } },
  { icon: '🍬', name: 'Şəkərbura', key: 'shekerbura', price: 3, fx: { hunger: 20, energy: 8 } },
  { icon: '🥟', name: 'Düşbərə', key: 'dushbara', price: 8, fx: { hunger: 60 } },
  { icon: '🍲', name: 'Plov', key: 'plov', price: 9, fx: { hunger: 75 } },
  { icon: '🍢', name: 'Lülə kabab', key: 'kebab', price: 11, fx: { hunger: 80, energy: 5 } },
];
const NAMES = { hunger: 'Aclıq', thirst: 'Susuzluq', energy: 'Enerji' };
const cl = (v) => Math.max(0, Math.min(100, v));

async function accountApi(path, options = {}) {
  const server = localStorage.getItem('azrp_selected_server') || 'az1';
  const token = localStorage.getItem('azrp_account_token_' + server) || localStorage.getItem('azrp_account_token_v1') || '';
  if (!token) throw new Error('Əvvəlcə hesaba daxil ol.');
  const response = await fetch('https://az-life-rp-api.onrender.com' + path, { ...options, headers: { 'Content-Type': 'application/json', 'X-Game-Server': server, Authorization: 'Bearer ' + token, ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Server xətası: ' + response.status);
  return data;
}


function foodShop(g, title, list) {
  UI.openModal(title, (b) => {
    const money=h('div','muted','');b.appendChild(money);
    const status=h('div','muted','Alışlar serverdə təsdiqlənir.');b.appendChild(status);
    const upd=()=>{money.textContent=`Nağd: ₼ ${fmt(g.S.cash)}`;};upd();
    for(const it of list){
      b.appendChild(itemRow(it.icon,it.name,Object.entries(it.fx).map(([k,v])=>`${NAMES[k]} +${v}`).join(' · '),it.price,'Al',async(button)=>{
        if(button)button.disabled=true;
        try{
          const data=await accountApi('/api/profile/purchase',{method:'POST',body:JSON.stringify({item:it.key})});
          g.S.cash=Number(data.profile.cash);
          for(const [k,v] of Object.entries(data.effects||{}))if(k in g.S)g.S[k]=k==='health'?Number(v):cl(g.S[k]+Number(v));
          g.save();sfx.buy();UI.toast(`${it.icon} ${it.name} — afiyət olsun!`,'ok');upd();
        }catch(error){UI.toast(error.message,'err');}
        finally{if(button)button.disabled=false;}
      }));
    }
  });
}

function bankMenu(g) {
  UI.openModal('🏦 Aze Bank — ATM', (b) => {
    const info = h('div', 'kv'); b.appendChild(info);
    const status = h('div', 'muted', 'Server balansı yüklənir…'); b.appendChild(status);
    let busy = false;
    const upd = () => { info.innerHTML = `<span>Nağd</span><b>₼ ${fmt(g.S.cash)}</b><span>Bank hesabı</span><b>₼ ${fmt(g.S.bank)}</b>`; };
    const sync = async () => { const data = await accountApi('/api/profile'); g.S.cash = Number(data.profile.cash); g.S.bank = Number(data.profile.bank); upd(); };
    const row = (label, action) => {
      const r = h('div', 'row'); r.style.margin = '1vmin 0'; r.style.flexWrap = 'wrap'; r.appendChild(h('div', '', label)); r.style.gap = '1vmin';
      [50, 200, 1000, 'Hamısı'].forEach((choice) => {
        const button = h('button', 'btn small', choice === 'Hamısı' ? choice : '₼ ' + choice);
        button.onclick = async () => {
          if (busy) return;
          const amount = choice === 'Hamısı' ? Math.floor(action === 'deposit' ? g.S.cash : g.S.bank) : choice;
          if (amount < 1) return UI.toast('Köçürmək üçün kifayət qədər balans yoxdur.', 'err');
          busy = true; button.disabled = true; status.textContent = 'Əməliyyat serverdə yoxlanılır…';
          try {
            const data = await accountApi('/api/profile/bank', { method: 'POST', body: JSON.stringify({ action, amount }) });
            g.S.cash = Number(data.profile.cash); g.S.bank = Number(data.profile.bank); upd(); g.save(); sfx.money();
            status.textContent = 'Əməliyyat uğurla tamamlandı və serverdə qeydə alındı.';
          } catch (error) { status.textContent = error.message; UI.toast(error.message, 'err'); await sync().catch(() => {}); }
          finally { busy = false; button.disabled = false; }
        };
        r.appendChild(button);
      });
      b.appendChild(r);
    };
    row('Nağddan banka yatır:', 'deposit'); row('Bankdan nağd çıxar:', 'withdraw');
    sync().then(() => { status.textContent = 'Balans serverlə sinxronlaşdırıldı.'; }).catch(error => { status.textContent = error.message; });
  });
}

function dealer(g) {
  UI.openModal('🚗 Avtosalon', (b) => {
    const status = h('div', 'muted', 'Server qarajı yüklənir…'); b.appendChild(status);
    const render = (profile) => {
      b.innerHTML = '';
      const balance = h('div', 'muted', `Nağd: ₼ ${fmt(Number(profile.cash))} · Bank: ₼ ${fmt(Number(profile.bank))}`); b.appendChild(balance);
      const owned = Boolean(profile.vehicle);
      b.appendChild(itemRow('🚘', 'Bakı Sedan', 'Standart server avtomobili · qarajda daimi saxlanılır', 3500, owned ? 'Sahibsən' : 'Al', async () => {
        if (owned) return;
        const button = b.querySelector('button');
        if (button) button.disabled = true;
        status.textContent = 'Alış serverdə yoxlanılır…';
        try {
          const data = await accountApi('/api/profile/vehicle/buy', { method: 'POST', body: '{}' });
          g.S.cash = Number(data.profile.cash); g.S.bank = Number(data.profile.bank);
          const d = g.world.spawn.dealer;
          if (!g.cars.some(c => c.owned)) g.spawnOwnedCar({ id: 'modern', fuel: Number(data.profile.fuel) || 50, x: d.x, z: d.z, h: d.h });
          g.save();
          sfx.buy(); UI.toast('🚘 Bakı Sedan qarajına əlavə edildi!', 'ok');
          render(data.profile);
        } catch (error) {
          status.textContent = error.message; UI.toast(error.message, 'err');
          if (button) button.disabled = false;
        }
      }, owned));
      if (owned) {
        const note = h('div', 'muted', 'Avtomobilin server hesabında saxlanılır. Digər cihazda eyni hesabla daxil olduqda qaraj məlumatı bərpa ediləcək.');
        b.appendChild(note);
      }
    };
    accountApi('/api/profile').then(data => {
      g.S.cash = Number(data.profile.cash); g.S.bank = Number(data.profile.bank);
      render(data.profile); status.textContent = 'Qaraj serverlə sinxronlaşdırıldı.';
    }).catch(error => { status.textContent = error.message; });
  });
}

function civic(g) {
  UI.openModal('🏛 Vətəndaş Xidməti', (b) => {
    const S = g.S;
    b.appendChild(itemRow('🪪', 'Şəxsiyyət vəsiqəsi', 'Vəsiqəni göstər', null, 'Bax', () => idCard(g)));
    b.appendChild(itemRow('🚘', 'Sürücülük vəsiqəsi', S.license ? 'Artıq var' : 'Maşın sürmək və taksi üçün lazımdır', 60, S.license ? 'Var ✔' : 'Al', async(button) => {
      if(button)button.disabled=true;
      try{const data=await accountApi('/api/profile/purchase',{method:'POST',body:JSON.stringify({item:'license'})});S.cash=Number(data.profile.cash);S.license=true;g.save();sfx.buy();UI.toast('✅ Sürücülük vəsiqən hazırdır!','ok');UI.closeModal();}
      catch(error){UI.toast(error.message,'err');}
      finally{if(button)button.disabled=false;}
    }, S.license));
    b.appendChild(h('div', 'muted', 'İş axtarırsan? Taksi Parkı (🚕) və Kuryer Anbarı (📦) xəritədə qeyd olunub.'));
  });
}
function idCard(g) {
  const S = g.S;
  UI.openModal('🪪 Şəxsiyyət vəsiqəsi', (b) => {
    const c = h('div', 'idcard');
    c.innerHTML = `<div class="ph">🧑</div><table>
      <tr><td>Ad</td><td><b>${S.name}</b></td></tr><tr><td>Soyad</td><td><b>${S.surname}</b></td></tr>
      <tr><td>Yaş</td><td>${S.age}</td></tr><tr><td>FİN</td><td>${S.fin}</td></tr>
      <tr><td>Vətəndaşlıq</td><td>Azərbaycan</td></tr><tr><td>Sürücülük</td><td>${S.license ? 'Var ✔' : 'Yoxdur'}</td></tr></table>`;
    b.appendChild(c);
  });
}

function hospital(g) {
  UI.openModal('🏥 Xəstəxana', (b) => {
    const status=h('div','muted',`Can: ${Math.round(g.S.health)}% · Müalicə 25 ₼`);b.appendChild(status);
    b.appendChild(itemRow('💊','Müalicə','Serverdə təsdiqlənən tam bərpa',25,'Müalicə ol',async(button)=>{if(g.S.health>=99)return UI.toast('Tam sağlamsan.');if(button)button.disabled=true;try{const d=await accountApi('/api/profile/purchase',{method:'POST',body:JSON.stringify({item:'treatment'})});g.S.cash=Number(d.profile.cash);g.S.health=100;g.save();sfx.buy();UI.toast('Tam sağaldın ❤️','ok');status.textContent='Can: 100%';}catch(e){UI.toast(e.message,'err');}finally{if(button)button.disabled=false;}}));
  });
}

function gas(g) {
  const car = g.player.car || g.findNearCar();
  if (!car) return UI.toast('Əvvəlcə maşınla yanacaq məntəqəsinə gəl.', 'err');
  const price = 1.2;
  UI.openModal('⛽ Yanacaq (AI-95) · ₼ 1.20 / L', (b) => {
    const render = () => {
      b.innerHTML = `<div class="muted">Bak: ${car.fuel.toFixed(1)} / ${car.spec.tank} L · Nağd ₼ ${fmt(g.S.cash)}</div>`;
      const free = car.company;
      for (const L of [10, 25, 'Tam']) {
        const need = car.spec.tank - car.fuel, liters = L === 'Tam' ? need : Math.min(L, need), cost = free ? 0 : liters * price;
        b.appendChild(itemRow('⛽', L === 'Tam' ? 'Tam doldur' : `${L} litr`, free ? `${liters.toFixed(1)} L · şirkət hesabına` : 'Serverdə tam doldurma · 300 ₼', free ? 0 : 300, 'Doldur', async(button) => {
          if (liters < 0.1) return UI.toast('Bak artıq doludur.');
          if(free){car.fuel=Math.min(car.spec.tank,car.fuel+liters);render();return;}
          if(button)button.disabled=true;
          try{const data=await accountApi('/api/profile/fuel/refill',{method:'POST',body:'{}'});g.S.cash=Number(data.profile.cash);car.fuel=Math.min(car.spec.tank,Number(data.profile.fuel)||100);g.save();sfx.buy();render();g.fuelWarnedReset&&g.fuelWarnedReset();UI.toast('Yanacaq serverdə tam dolduruldu.','ok');}
          catch(error){UI.toast(error.message,'err');}
          finally{if(button)button.disabled=false;}
        }));
      }
    };
    render();
  });
}

function taxi(g) {
  UI.openModal('🚕 Taksi Parkı', (b) => {
    if (g.S.job === 'taxi') b.appendChild(itemRow('🛑', 'Növbəni bitir', `Qazanc: ₼ ${fmt(g.S.stats.earned)} (ümumi)`, null, 'Bitir', () => { g.cancelMission(true); UI.toast('Növbə bitdi.'); UI.closeModal(); }));
    else b.appendChild(itemRow('🚕', 'Taksi növbəsinə başla', 'Pulsuz şirkət avtomobili · sürücülük vəsiqəsi lazımdır', null, 'Başla', () => { UI.closeModal(); g.startTaxi(); }));
    b.appendChild(h('div', 'muted', 'Sərnişini götür, hədəfə apar, məsafəyə görə qazan.'));
  });
}
function courier(g) {
  UI.openModal('📦 Kuryer Anbarı', (b) => {
    if (g.S.job === 'courier') b.appendChild(itemRow('🛑', 'İşi dayandır', 'Qalan bağlamalar geri qaytarılır', null, 'Dayan', () => { g.cancelMission(); UI.closeModal(); }));
    else b.appendChild(itemRow('📦', '3 bağlama götür', 'Piyada və ya maşınla çatdır · hər biri ~₼15-30', null, 'Götür', () => { UI.closeModal(); g.startCourier(); }));
  });
}

function home(g) {
  UI.openModal('🏠 Ev', (b) => {
    const rent=h('div','muted','Ev kirayəsi: 1,200 ₼ · server hesabında saxlanılır.');b.appendChild(rent);
    b.appendChild(itemRow('🏠','Mərkəz mənzili','Daimi oyun profili üçün ev kirayələ',1200,'Kirayələ',async(button)=>{
      if(button)button.disabled=true;
      try{const data=await accountApi('/api/profile/home/rent',{method:'POST',body:'{}'});g.S.cash=Number(data.profile.cash);g.S.home=data.profile.home;g.save();sfx.buy();UI.toast('🏠 Mənzil kirayələndi!','ok');rent.textContent='🏠 '+data.profile.home+' — aktiv';}
      catch(error){UI.toast(error.message,'err');}
      finally{if(button)button.disabled=false;}
    }));
    b.appendChild(itemRow('🛏', 'Yat', 'Səhər 07:00-a qədər, enerji dolur', null, 'Yat', () => {
      if (g.S.energy > 70 && g.hour > 6 && g.hour < 21) return UI.toast('Hələ yuxun gəlmir.');
      UI.closeModal(); g.cancelMission(true);
      g.fadeThen(() => { const S = g.S; g.hour = 7; S.energy = 100; S.hunger = Math.max(25, S.hunger - 15); S.thirst = Math.max(25, S.thirst - 15); g.save(); UI.toast('☀️ Sabahın xeyir! Oyun yadda saxlanıldı.', 'ok'); }, '😴 Yatırsan…');
    }));
    b.appendChild(itemRow('👕', 'Qarderob', 'Geyimini dəyiş', null, 'Aç', () => openWardrobe(g)));
    b.appendChild(itemRow('💾', 'Yadda saxla', '', null, 'Saxla', () => { g.save(); UI.toast('💾 Yadda saxlanıldı.', 'ok'); }));
  });
}

export function openWardrobe(g) {
  UI.openModal('👕 Qarderob', (b) => {
    const L = g.S.look, ch = g.player.char;
    const sec = (t, id) => { b.appendChild(h('div', 'lbl', t)); const d = h('div', 'sw'); d.id = id; b.appendChild(d); return d; };
    UI.swatches(sec('Üst geyim', 'wS'), SHIRTS, L.shirt, (v) => { L.shirt = v; ch.setLook(L); });
    UI.swatches(sec('Şalvar', 'wP'), PANTS, L.pants, (v) => { L.pants = v; ch.setLook(L); });
    const r = h('label', 'row', `<input type="checkbox" ${L.jacket ? 'checked' : ''}/> Uzunqol gödəkçə`); r.querySelector('input').onchange = (e) => { L.jacket = e.target.checked; ch.setLook(L); };
    b.appendChild(r);
  });
}

export function handlePOI(g, poi) {
  switch (poi.id) {
    case 'market': return foodShop(g, '🛒 Bakı Market', MARKET);
    case 'cayxana': return foodShop(g, '🍵 Çayxana', CAYXANA);
    case 'bank': return bankMenu(g);
    case 'dealer': return dealer(g);
    case 'civic': return civic(g);
    case 'hospital': return hospital(g);
    case 'gas': return gas(g);
    case 'taxi': return taxi(g);
    case 'courier': return courier(g);
    case 'home': return home(g);
    case 'tower': return UI.toast('🏰 Qız Qalası — Bakının simvolu, XII əsr abidəsi. İçeri girmək hələlik bağlıdır.');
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
        const c = h('div', 'idcard'); c.innerHTML = `<div class="ph">🧑</div><table><tr><td>Ad Soyad</td><td><b>${S.name} ${S.surname}</b></td></tr><tr><td>Yaş</td><td>${S.age}</td></tr><tr><td>FİN</td><td>${S.fin}</td></tr><tr><td>Vəsiqə</td><td>${S.license ? 'Var ✔' : 'Yoxdur'}</td></tr><tr><td>İş</td><td>${S.job === 'taxi' ? 'Taksi' : S.job === 'courier' ? 'Kuryer' : 'İşsiz'}</td></tr></table>`;
        body.appendChild(c);
        const k = h('div', 'kv'); k.style.marginTop = '1.4vmin'; k.innerHTML = `<span>Gediş sayı</span><b>${S.stats.rides}</b><span>Çatdırılan bağlama</span><b>${S.stats.parcels}</b><span>Ümumi qazanc</span><b>₼ ${fmt(S.stats.earned)}</b>`; body.appendChild(k);
        if (g.mission) body.appendChild(itemRow('🛑', 'İşi dayandır', 'Cari tapşırıq', null, 'Dayan', () => { g.cancelMission(); UI.closeModal(); }));
      } else if (i === 1) {
        const k = h('div', 'kv'); k.innerHTML = `<span>Nağd</span><b>₼ ${fmt(S.cash)}</b><span>Bank hesabı</span><b>₼ ${fmt(S.bank)}</b>`; body.appendChild(k);
        body.appendChild(h('div', 'muted', 'Pul yatırmaq/çıxarmaq üçün Aze Bank ATM-ə get.'));
      } else if (i === 2) {
        const status=h('div','muted','Server qarajı yüklənir…');body.appendChild(status);
        const loadGarage=async()=>{
          try{
            const data=await accountApi('/api/profile');const profile=data.profile;body.innerHTML='';
            const owned=g.cars.filter(x=>x.owned);
            if(!profile.vehicle||!owned.length){body.appendChild(h('div','muted','Hələ şəxsi avtomobilin yoxdur. Avtosalondan Bakı Sedan al.'));return;}
            const car=owned[0];
            body.appendChild(h('div','idcard',`🚘 ${car.spec.name} · ${car.fuel.toFixed(0)} / ${car.spec.tank} L`));
            body.appendChild(h('div','lbl','Qaraj modeli'));
            for(const model of [{id:'modern',name:'Modern Sedan',icon:'🚘'},{id:'wedge',name:'Klassik Coupe',icon:'🏎️'}]){
              const selected=(profile.selectedVehicle||'modern')===model.id;
              body.appendChild(itemRow(model.icon,model.name,selected?'Aktiv model':'Görünüşü dəyiş',null,selected?'Aktiv':'Seç',async(button)=>{
                if(selected)return;
                if(car.driven)return UI.toast('Modeli dəyişmək üçün avtomobildən düş.','err');
                if(button)button.disabled=true;
                try{
                  const out=await accountApi('/api/profile/vehicle/select',{method:'PATCH',body:JSON.stringify({selectedVehicle:model.id})});
                  const pos={x:car.pos.x,z:car.pos.z,h:car.h,fuel:car.fuel};
                  g.scene.remove(car.obj);g.cars=g.cars.filter(x=>x!==car);
                  g.spawnOwnedCar({id:model.id,...pos});
                  g.save();UI.toast('Qaraj modeli dəyişdirildi.','ok');await loadGarage();
                }catch(error){UI.toast(error.message,'err');}
                finally{if(button)button.disabled=false;}
              },selected));
            }
            body.appendChild(itemRow('📍','Avtomobili çağır', 'Maşını yanına gətir',null,'Çağır',()=>callCar(g,car)));
          }catch(error){status.textContent=error.message;}
        };
        loadGarage();
      } else if (i === 3) {
        const q = h('div', 'tabs'); ['low', 'med', 'high'].forEach((k) => { const bt = h('button', 'btn small' + (g.settings.quality === k ? ' on' : ''), { low: 'Aşağı', med: 'Orta', high: 'Yüksək' }[k]); bt.onclick = () => { g.applyQuality(k); render(3); }; q.appendChild(bt); });
        body.appendChild(h('div', 'lbl', 'Qrafika')); body.appendChild(q);
        const slider = (label, val, min, max, step, fn) => { const l = h('label', '', `${label}<input type="range" min="${min}" max="${max}" step="${step}" value="${val}" style="width:100%"/>`); l.querySelector('input').oninput = (e) => fn(+e.target.value); body.appendChild(l); };
        slider('Səs', g.settings.volume, 0, 1, 0.05, (v) => { g.settings.volume = v; setVolume(v); g.saveSettings(); });
        slider('Kamera həssaslığı', g.settings.sens, 0.4, 2.2, 0.1, (v) => { g.settings.sens = v; g.saveSettings(); });
        const row = h('div', 'row'); row.style.marginTop = '1.4vmin';
        const sv = h('button', 'btn small', '💾 Saxla'); sv.onclick = () => { g.save(); UI.toast('Yadda saxlanıldı.', 'ok'); };
        const mn = h('button', 'btn small', '🏠 Ana menyu'); mn.onclick = () => { g.save(); UI.closeModal(); location.reload(); };
        row.append(sv, mn); body.appendChild(row);
      } else if (i === 4) {
        const selectedServer = localStorage.getItem('azrp_selected_server') || 'az1';
        const token = localStorage.getItem('azrp_account_token_' + selectedServer) || localStorage.getItem('azrp_account_token_v1') || '';
        const api = async (path, options={}) => { const r=await fetch('https://az-life-rp-api.onrender.com'+path,{...options,headers:{'Content-Type':'application/json','X-Game-Server':selectedServer,Authorization:'Bearer '+token,...(options.headers||{})}}); const d=await r.json().catch(()=>({})); if(!r.ok)throw new Error(d.error||'Server xətası'); return d; };
        const content = h('div','muted','Fraksiya məlumatları yüklənir…'); body.appendChild(content);
        const load = async () => {
          try {
            const data=await api('/api/factions'); body.innerHTML='';
            const current=data.membership, application=data.application;
            if(current){const f=data.factions.find(x=>x.key===current.faction_key);const card=h('div','idcard');card.appendChild(h('h3','',f?.icon+' '+(f?.name||current.faction_key)));card.appendChild(h('div','muted','Rütbə: '+current.rank_key));card.appendChild(h('div','muted','Status: aktiv üzv'));body.appendChild(card);
              const leave=h('button','btn','Fraksiyadan çıx');leave.onclick=async()=>{if(!confirm('Fraksiyadan çıxmaq istəyirsən?'))return;try{await api('/api/factions/leave',{method:'POST',body:'{}'});S.job=null;g.save();UI.toast('Fraksiyadan çıxdın.','ok');load();}catch(e){UI.toast(e.message,'err');}};body.appendChild(leave);
            } else {
              if(application?.status==='pending')body.appendChild(h('div','muted','⏳ Müraciətin rəhbərlik tərəfindən yoxlanılır.'));
              else if(application?.status==='rejected')body.appendChild(h('div','muted','Son müraciətin rədd edilib. Yenidən müraciət edə bilərsən.'));
              else if(application?.status==='approved')body.appendChild(h('div','muted','Müraciətin təsdiqlənib. Yenidən yüklə.'));
              data.factions.forEach(f=>{
                const card=h('div','item');card.appendChild(h('div','ic',f.icon));const info=h('div','tx');info.appendChild(h('b','',f.name));info.appendChild(h('span','',f.description));card.appendChild(info);
                const button=h('button','btn small',f.key==='taxi'||f.key==='courier'?'Qoşul':'Müraciət');button.disabled=!!(application?.status==='pending');button.onclick=async()=>{try{const out=await api('/api/factions/apply',{method:'POST',body:JSON.stringify({faction:f.key})});UI.toast(out.message,'ok');load();}catch(e){UI.toast(e.message,'err');}};card.appendChild(button);body.appendChild(card);
              });
            }
          } catch(e){body.innerHTML='';body.appendChild(h('div','muted',e.message));}
        };
        load();
      } else if (i === 5) {
        const status=h('div','muted','Gündəlik mükafat məlumatı yüklənir…');body.appendChild(status);
        const panel=h('div','idcard');body.appendChild(panel);
        const claim=h('button','btn primary wide','🎁 250 ₼ mükafatı götür');body.appendChild(claim);
        const loadReward=async()=>{
          try{
            const data=await accountApi('/api/profile/daily-reward');
            panel.innerHTML='';
            panel.appendChild(h('h3','','🎁 Gündəlik mükafat'));
            panel.appendChild(h('div','muted',`Ardıcıl giriş seriyası: ${data.streak}/7 gün`));
            panel.appendChild(h('div','muted','Hər gün 250 ₼ · 7-ci ardıcıl gündə əlavə 1,000 ₼'));
            const track=h('div','row');track.style.justifyContent='space-between';track.style.marginTop='12px';
            for(let day=1;day<=7;day++){const cell=h('div','card',day===7?'⭐':'🎁');cell.style.padding='8px';cell.style.opacity=day<=data.streak?'1':'0.45';track.appendChild(cell);}
            panel.appendChild(track);
            claim.disabled=data.claimedToday;
            claim.textContent=data.claimedToday?'✅ Bugünkü mükafat götürülüb':'🎁 250 ₼ mükafatı götür';
            status.textContent=data.claimedToday?'Sabah yenidən gəl!':'Bugünkü mükafat səni gözləyir.';
          }catch(error){status.textContent=error.message;claim.disabled=true;}
        };
        claim.onclick=async()=>{
          claim.disabled=true;status.textContent='Mükafat serverdə yoxlanılır…';
          try{
            const result=await accountApi('/api/profile/daily-reward/claim',{method:'POST',body:'{}'});
            S.cash=Number(result.profile.cash);S.bank=Number(result.profile.bank);g.save();
            sfx.money();UI.toast(`🎉 ${result.reward} ₼ mükafat qazandın!`,'ok');
            await loadReward();
          }catch(error){status.textContent=error.message;UI.toast(error.message,'err');await loadReward();}
        };
        loadReward();
      } else if (i === 6) {
        const status=h('div','muted','Statistika və nailiyyətlər yüklənir…');body.appendChild(status);
        const load=async()=>{try{const d=await accountApi('/api/profile/progress');const st=d.stats;body.innerHTML='';
          const grid=h('div','kv');grid.innerHTML=`<span>Missiyalar</span><b>${st.missions}</b><span>Gündəlik seriya</span><b>${st.dailyStreak}/7</b><span>Can</span><b>${st.health}%</b><span>Aclıq</span><b>${st.hunger}%</b><span>Susuzluq</span><b>${st.thirst}%</b><span>Enerji</span><b>${st.energy}%</b>`;body.appendChild(grid);
          body.appendChild(h('h3','','🏆 Açılmış nailiyyətlər'));
          if(!d.achievements.length)body.appendChild(h('div','muted','Hələ nailiyyət açılmayıb. Missiyaları tamamla və gündəlik daxil ol.'));
          for(const a of d.achievements){const labels={first_10_missions:'🎯 İlk 10 missiya'};body.appendChild(h('div','item',labels[a.key]||a.key));}
        }catch(e){status.textContent=e.message;}};
        load();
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
