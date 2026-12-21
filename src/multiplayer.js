import * as THREE from 'three';
import { Character, randomLook } from './character.js';
import { Car } from './vehicles.js';
import * as UI from './ui.js';

const WS_URL = import.meta.env.VITE_RP_WS_URL || 'wss://az-life-rp-api.onrender.com/guest';
const ROOM = 'baku-1';

export class Multiplayer {
  constructor(game) {
    this.game = game;
    this.socket = null;
    this.id = null;
    this.remote = new Map();
    this.sendTimer = 0;
    this.retryTimer = 0;
    this.connected = false;
    this.voiceEnabled = false; this.voiceStream = null; this.voicePeers = new Map(); this.voiceCheck = 0;
  }

  start() {
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) this.connect();
  }

  connect() {
    if (!WS_URL) {
      UI.toast('Multiplayer server ünvanı hələ qoşulmayıb.', 'err');
      return;
    }
    try {
      const serverId=localStorage.getItem('azrp_selected_server')||'az1';
      const ws = new WebSocket(WS_URL+(WS_URL.includes('?')?'&':'?')+'server='+encodeURIComponent(serverId));
      this.socket = ws;
      ws.addEventListener('open', () => {
        const s = this.game.S;
        if (!s) return;
        ws.send(JSON.stringify({ type: 'join', room: ROOM, name: `${s.name} ${s.surname}`, look: s.look }));
      });
      ws.addEventListener('message', (event) => {
        let msg; try { msg = JSON.parse(event.data); } catch { return; }
        this.receive(msg);
      });
      ws.addEventListener('close', () => {
        this.connected = false; this.id = null;
        this.clearRemote(); this.closeVoicePeers();
        this.retryTimer = 4;
      });
      ws.addEventListener('error', () => { this.connected = false; });
    } catch (e) {
      console.warn('Multiplayer connection failed', e);
      this.retryTimer = 4;
    }
  }

  receive(msg) {
    if (msg.type === 'welcome') {
      this.id = msg.id; this.connected = true;
      for (const p of msg.players || []) this.addRemote(p);
      UI.toast('🌐 Multiplayer serverə qoşuldun.', 'ok');
    } else if (msg.type === 'join') {
      if (msg.player?.id !== this.id) this.addRemote(msg.player);
    } else if (msg.type === 'leave') {
      this.removeRemote(msg.id);
    } else if (msg.type === 'state') {
      const r = this.remote.get(msg.player?.id);
      if (r) {
        r.target.set(msg.player.x, r.target.y, msg.player.z);
        r.heading = Number(msg.player.h) || 0;
        this.setRemoteVehicle(r, msg.player.car);
      }
    } else if (msg.type === 'voice_signal') { this.handleVoiceSignal(msg.from,msg.signal);
    } else if (msg.type === 'chat') {
      UI.chatAdd(`🌐 ${msg.name}: ${msg.text}`, '#8be9fd');
    } else if (msg.type === 'error') UI.toast(msg.message || 'Multiplayer xətası.', 'err');
  }

  addRemote(p) {
    if (!p?.id || this.remote.has(p.id)) return;
    const c = new Character(p.look || randomLook());
    c.root.position.set(Number(p.x) || 0, this.game.world.groundHeight(Number(p.x) || 0, Number(p.z) || 0), Number(p.z) || 0);
    c.root.rotation.y = Number(p.h) || 0;
    this.game.scene.add(c.root);
    const remote = { character:c, target:c.root.position.clone(), heading:Number(p.h)||0, vehicle:null, vehicleTarget:new THREE.Vector3(Number(p.x)||0,0,Number(p.z)||0), vehicleHeading:Number(p.h)||0 };
    this.remote.set(p.id, remote);
    this.setRemoteVehicle(remote,p.car);
  }

  setRemoteVehicle(remote, vehicle) {
    if (!vehicle || typeof vehicle !== 'object' || !['modern','wedge'].includes(vehicle.id)) {
      if (remote.vehicle) { this.game.scene.remove(remote.vehicle.obj); remote.vehicle.inner.traverse(o=>{if(o.isMesh){o.geometry?.dispose();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material?.dispose();}}); remote.vehicle=null; }
      remote.character.root.visible=true; return;
    }
    if (!remote.vehicle || remote.vehicle.id!==vehicle.id) {
      if(remote.vehicle)this.game.scene.remove(remote.vehicle.obj);
      remote.vehicle=new Car(vehicle.id,this.game.scene); remote.vehicle.owned=false; remote.vehicle.ai=false;
    }
    remote.character.root.visible=false;
    remote.vehicleTarget.set(Number(vehicle.x)||0,0,Number(vehicle.z)||0); remote.vehicleHeading=Number(vehicle.h)||0; remote.vehicleSpeed=Math.max(-12,Math.min(42,Number(vehicle.speed)||0));
  }

  removeRemote(id) {
    const r = this.remote.get(id);
    if (!r) return;
    this.game.scene.remove(r.character.root);
    if(r.vehicle){this.game.scene.remove(r.vehicle.obj);r.vehicle.inner.traverse(o=>{if(o.isMesh){o.geometry?.dispose();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose());else o.material?.dispose();}});}
    r.character.root.traverse((o) => {
      if (o.isMesh) { o.geometry?.dispose(); if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material?.dispose(); }
    });
    this.closeVoicePeer(id); this.remote.delete(id);
  }
  clearRemote() { for (const id of [...this.remote.keys()]) this.removeRemote(id); }

  update(dt) {
    if (!this.game.S || this.game.mode !== 'play') return;
    if (!this.socket || this.socket.readyState === WebSocket.CLOSED) {
      this.retryTimer -= dt;
      if (this.retryTimer <= 0 && WS_URL) this.connect();
    }
    const p = this.game.player;
    const pos = p.car ? p.car.pos : p.char.root.position;
    this.sendTimer += dt;
    if (this.connected && this.sendTimer >= 0.1 && this.socket?.readyState === WebSocket.OPEN) {
      this.sendTimer = 0;
      this.socket.send(JSON.stringify({ type:'state', x:pos.x, z:pos.z, h:p.car?p.car.h:p.heading, vehicle:p.car?{id:p.car.id,speed:Number(p.car.speed)||0}:null }));
    }
    this.voiceCheck+=dt; if(this.voiceEnabled&&this.voiceCheck>=0.5){this.voiceCheck=0;this.syncVoicePeers();}
    for (const r of this.remote.values()) {
      const d = r.target.distanceTo(r.character.root.position);
      if(!r.vehicle){r.character.root.position.lerp(r.target,Math.min(1,dt*12));r.character.root.rotation.y+= (r.heading-r.character.root.rotation.y)*Math.min(1,dt*10);r.character.locomote(d>0.035?Math.min(5,d/Math.max(dt,0.001)):0);r.character.update(dt);}
      else {r.vehicle.pos.lerp(r.vehicleTarget,Math.min(1,dt*12));r.vehicle.h+=((r.vehicleHeading-r.vehicle.h+Math.PI*3)%(Math.PI*2)-Math.PI)*Math.min(1,dt*10);r.vehicle.speed+=(r.vehicleSpeed-r.vehicle.speed)*Math.min(1,dt*8);r.vehicle.obj.rotation.y=r.vehicle.h;r.vehicle.pos.y=this.game.world.groundHeight(r.vehicle.pos.x,r.vehicle.pos.z);const lean=Math.max(-0.07,Math.min(0.07,-r.vehicle.speed*0.0018));r.vehicle.roll+=(lean-r.vehicle.roll)*Math.min(1,dt*6);r.vehicle.inner.rotation.z=r.vehicle.roll;}
    }
  }


  async toggleVoice() {
    if(this.voiceEnabled){this.voiceEnabled=false;this.closeVoicePeers();this.voiceStream?.getTracks().forEach(t=>t.stop());this.voiceStream=null;const b=UI.$('btnVoice');if(b)b.textContent='🎙️';UI.toast('Səsli danışıq söndürüldü.');return;}
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Bu cihazda mikrofon icazəsi dəstəklənmir.');
      this.voiceStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
      this.voiceEnabled=true;const b=UI.$('btnVoice');if(b)b.textContent='🔴';UI.toast('Mikrofon aktivdir. Yaxınlıqdakı oyunçular səni eşidə bilər.','ok');this.syncVoicePeers();
    }catch(error){this.voiceEnabled=false;UI.toast(error.name==='NotAllowedError'?'Mikrofon icazəsi verilmədi. Telefon ayarlarından icazə ver.':(error.message||'Mikrofon açıla bilmədi.'),'err');}
  }
  sendVoiceSignal(to,signal){if(this.connected&&this.socket?.readyState===WebSocket.OPEN)this.socket.send(JSON.stringify({type:'voice_signal',to,signal}));}
  createVoicePeer(id,initiator){
    if(!this.voiceEnabled||this.voicePeers.has(id))return this.voicePeers.get(id);
    const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});
    const state={pc,initiator,audio:null,pendingCandidates:[]};this.voicePeers.set(id,state);
    this.voiceStream?.getTracks().forEach(track=>pc.addTrack(track,this.voiceStream));
    pc.onicecandidate=e=>{if(e.candidate)this.sendVoiceSignal(id,{type:'ice',candidate:e.candidate});};
    pc.ontrack=e=>{const stream=e.streams?.[0];if(!stream)return;let audio=state.audio;if(!audio){audio=new Audio();audio.autoplay=true;audio.playsInline=true;document.body.appendChild(audio);state.audio=audio;}audio.srcObject=stream;audio.play().catch(()=>{});};
    pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState))this.closeVoicePeer(id);};
    if(initiator)pc.createOffer().then(o=>pc.setLocalDescription(o)).then(()=>this.sendVoiceSignal(id,{type:'offer',sdp:pc.localDescription})).catch(e=>console.warn('Voice offer failed',e));
    return state;
  }
  async handleVoiceSignal(from,signal){
    if(!this.voiceEnabled||!from||!signal)return;
    const remote=this.remote.get(from);if(!remote)return;
    const mine=this.game.player.car?this.game.player.car.pos:this.game.player.char.root.position;
    const other=remote.vehicle?remote.vehicle.pos:remote.character.root.position;
    if(Math.hypot(mine.x-other.x,mine.z-other.z)>38){this.closeVoicePeer(from);return;}
    let state=this.voicePeers.get(from);if(signal.type==='offer'&&!state)state=this.createVoicePeer(from,false);if(!state)return;
    try{
      if(signal.type==='offer'){await state.pc.setRemoteDescription(signal.sdp);for(const c of state.pendingCandidates)await state.pc.addIceCandidate(c);state.pendingCandidates=[];const answer=await state.pc.createAnswer();await state.pc.setLocalDescription(answer);this.sendVoiceSignal(from,{type:'answer',sdp:state.pc.localDescription});}
      else if(signal.type==='answer'&&state.initiator){await state.pc.setRemoteDescription(signal.sdp);for(const c of state.pendingCandidates)await state.pc.addIceCandidate(c);state.pendingCandidates=[];}
      else if(signal.type==='ice'&&signal.candidate){if(state.pc.remoteDescription)await state.pc.addIceCandidate(signal.candidate);else state.pendingCandidates.push(signal.candidate);}
    }catch(error){console.warn('Voice signaling failed',error);this.closeVoicePeer(from);}
  }
  syncVoicePeers(){
    if(!this.voiceEnabled||!this.connected)return;
    const p=this.game.player,mine=p.car?p.car.pos:p.char.root.position;
    for(const [id,r] of this.remote){const other=r.vehicle?r.vehicle.pos:r.character.root.position,near=Math.hypot(mine.x-other.x,mine.z-other.z)<=35;if(!near){this.closeVoicePeer(id);continue;}if(!this.voicePeers.has(id)&&String(this.id)<String(id))this.createVoicePeer(id,true);}
  }
  closeVoicePeer(id){const s=this.voicePeers.get(id);if(!s)return;try{s.pc.ontrack=null;s.pc.close();}catch{}if(s.audio){s.audio.pause();s.audio.srcObject=null;s.audio.remove();}this.voicePeers.delete(id);}
  closeVoicePeers(){for(const id of [...this.voicePeers.keys()])this.closeVoicePeer(id);}

  sendChat(text) {
    if (this.connected && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: 'chat', text }));
    else UI.toast('Multiplayer serverə qoşulu deyilsən.', 'err');
  }
}
