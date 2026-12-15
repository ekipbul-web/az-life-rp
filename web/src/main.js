import * as pc from 'playcanvas';

const canvas=document.querySelector('#game');
const statusEl=document.querySelector('#status');
const mapStatusEl=document.querySelector('#mapStatus');
const app=new pc.Application(canvas,{mouse:new pc.Mouse(canvas),touch:new pc.TouchDevice(canvas),graphicsDeviceOptions:{antialias:true,alpha:false,preserveDrawingBuffer:false}});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);app.setCanvasResolution(pc.RESOLUTION_AUTO);app.start();
app.scene.ambientLight=new pc.Color(0.55,0.58,0.62);
app.scene.exposure=1.15;
const camera=new pc.Entity('Camera');camera.addComponent('camera',{clearColor:new pc.Color(0.48,0.72,0.86),fov:60});app.root.addChild(camera);
const sun=new pc.Entity('Sun');sun.addComponent('light',{type:'directional',color:new pc.Color(1,0.94,0.8),intensity:1.6});sun.setEulerAngles(45,25,0);app.root.addChild(sun);
function material(color){const m=new pc.StandardMaterial();m.diffuse=new pc.Color(...color);m.update();return m}
function box(name,pos,scale,color){const e=new pc.Entity(name);e.addComponent('render',{type:'box',material:material(color)});e.setLocalPosition(...pos);e.setLocalScale(...scale);app.root.addChild(e);return e}
// AZ Life RP: kompakt sosial RP məhəlləsi — kiçik cihazlar üçün yüngül səhnə.
const buildingColliders=[];
box('Ground',[0,-.42,0],[180,.6,180],[.30,.34,.31]);
function road(x,z,w,d){box('Street',[x,-.08,z],[w,.16,d],[.12,.14,.16]);}
road(0,0,180,12);road(0,0,12,180);
box('Central Plaza',[0,-.02,0],[42,.18,42],[.48,.49,.46]);
function building(name,x,z,w,d,h,color){
 const e=box(name,[x,h/2,z],[w,h,d],color);
 box(name+' roof',[x,h+.08,z],[w+.4,.16,d+.4],[.18,.20,.22]);
 box(name+' entrance',[x,h*.22,z-d/2-.08],[Math.min(2.2,w*.22),h*.42,.18],[.10,.14,.17]);
 buildingColliders.push({minX:x-w/2-1,maxX:x+w/2+1,minZ:z-d/2-1,maxZ:z+d/2+1});
 return e;
}
building('POLİS BÖLMƏSİ',-30,-22,24,20,9,[.28,.38,.48]);
building('ŞƏHƏR XƏSTƏXANASI',30,-22,25,20,10,[.72,.72,.68]);
building('MARKET',-30,25,22,18,7,[.55,.48,.34]);
building('KAFE',30,25,20,18,7,[.48,.34,.25]);
building('YAŞAYIŞ EVİ',-58,0,18,28,12,[.58,.55,.49]);
building('YAŞAYIŞ EVİ',58,0,18,28,12,[.58,.55,.49]);
for(let i=-2;i<=2;i++){
 box('Plaza bench',[i*7,.35,13],[4,.7,1.1],[.30,.20,.12]);
 box('Street lamp',[i*17,3.2,-13],[.18,6.4,.18],[.12,.13,.14]);
 box('Lamp glow',[i*17,6.25,-13],[1.1,.18,.5],[.95,.78,.43]);
}
for(let i=0;i<8;i++){
 const x=(i%4)*13-19,z=Math.floor(i/4)*-13+6;
 const trunk=box('Tree trunk',[x,2,z],[.65,4,.65],[.30,.19,.10]);
 const crown=new pc.Entity('Tree crown');crown.addComponent('render',{type:'sphere',material:material([.13,.32,.19])});crown.setPosition(x,5,z);crown.setLocalScale(4.2,4.6,4.2);app.root.addChild(crown);
}
const mapStatus=(s)=>{mapStatusEl.textContent=s};
mapStatus('AZ LIFE RP • SOSİAL MƏHƏLLƏ');
// İnsanabənzər sadə oyunçu: baş, gövdə, qollar və ayaqlar
const player=new pc.Entity('Player');player.setPosition(0,1,8);app.root.addChild(player);
function part(parent,name,type,pos,scale,color){
 const e=new pc.Entity(name);e.addComponent('render',{type,material:material(color)});
 e.setLocalPosition(...pos);e.setLocalScale(...scale);parent.addChild(e);return e;
}
// Stylized but articulated third-person avatar. Replaceable by a rigged GLB later.
const skin=[0.72,0.49,0.34],shirt=[0.055,0.24,0.38],pants=[0.075,0.09,0.13],shoe=[0.025,0.03,0.04];
part(player,'Torso','capsule',[0,.02,0],[.66,.82,.40],shirt);
part(player,'Neck','cylinder',[0,.49,0],[.16,.22,.16],skin);
part(player,'Head','sphere',[0,.91,0],[.43,.48,.40],skin);
part(player,'Hair','sphere',[0,1.12,-.035],[.435,.24,.405],[.055,.045,.035]);
part(player,'LeftEye','sphere',[-.13,.96,-.345],[.045,.055,.025],[.025,.02,.018]);
part(player,'RightEye','sphere',[.13,.96,-.345],[.045,.055,.025],[.025,.02,.018]);
part(player,'Belt','box',[0,-.39,0],[.55,.09,.38],[.16,.12,.07]);
part(player,'ShirtBadge','box',[-.19,.18,-.207],[.10,.12,.025],[0.85,.72,.25]);
const leftArm=part(player,'LeftArm','capsule',[-.48,.02,0],[.20,.66,.20],shirt);
const rightArm=part(player,'RightArm','capsule',[.48,.02,0],[.20,.66,.20],shirt);
part(player,'LeftHand','sphere',[-.48,-.36,0],[.17,.17,.17],skin);
part(player,'RightHand','sphere',[.48,-.36,0],[.17,.17,.17],skin);
const leftLeg=part(player,'LeftLeg','capsule',[-.20,-.72,0],[.23,.72,.23],pants);
const rightLeg=part(player,'RightLeg','capsule',[.20,-.72,0],[.23,.72,.23],pants);
part(player,'LeftShoe','box',[-.20,-1.08,-.08],[.27,.16,.40],shoe);
part(player,'RightShoe','box',[.20,-1.08,-.08],[.27,.16,.40],shoe);
// İlk idarəolunan avtomobil prototipi
const car=new pc.Entity('Baku Sedan');app.root.addChild(car);car.setPosition(8,0,8);
const carBody=part(car,'Sedan Body','box',[0,.72,0],[2.05,.72,4.1],[.08,.30,.48]);
part(car,'Sedan Cabin','box',[0,1.30,.18],[1.72,.72,1.95],[.12,.20,.27]);
part(car,'Front Glass','box',[0,1.34,-.83],[1.62,.48,.06],[.10,.17,.20]);
part(car,'Rear Glass','box',[0,1.34,1.18],[1.62,.48,.06],[.10,.17,.20]);
part(car,'Front Bumper','box',[0,.48,-2.05],[2.0,.22,.16],[.20,.21,.22]);
part(car,'Rear Bumper','box',[0,.48,2.05],[2.0,.22,.16],[.20,.21,.22]);
const wheels=[];for(const x of [-1,1])for(const z of [-1.35,1.35]){const w=part(car,'Wheel','cylinder',[x,.42,z],[.34,.22,.34],[.025,.025,.03]);w.setLocalEulerAngles(0,0,90);wheels.push(w)}
let driving=false,carSpeed=0,carYaw=0,braking=false;
const driveButton=document.querySelector('#driveToggle'),speedEl=document.querySelector('#speedometer'),brakeButton=document.querySelector('#brake');
brakeButton.onpointerdown=e=>{e.preventDefault();braking=true;brakeButton.setPointerCapture(e.pointerId)};
brakeButton.onpointerup=brakeButton.onpointercancel=()=>{braking=false};
driveButton.onclick=()=>{if(!driving){const p=player.getPosition(),c=car.getPosition();if(Math.hypot(p.x-c.x,p.z-c.z)>7){speedEl.textContent='Maşına yaxınlaş';return}driving=true;carSpeed=0;carYaw=car.getEulerAngles().y;yaw=carYaw;player.enabled=false;brakeButton.classList.remove('hidden');driveButton.textContent='MAŞINDAN DÜŞ'}else{driving=false;carSpeed=0;braking=false;brakeButton.classList.add('hidden');const c=car.getPosition(),a=carYaw*Math.PI/180;player.enabled=true;player.setPosition(c.x+Math.cos(a)*1.8,1,c.z+Math.sin(a)*1.8);driveButton.textContent='MAŞINA MİN';speedEl.textContent='0 km/s'} };
let yaw=0,moveX=0,moveY=0,jumpV=0,grounded=true,token='',socket=null,sendTimer=0,walkTime=0,sprinting=false,cameraDistance=7.5,cameraPitch=5,idleTime=0;
function updateCamera(){const a=yaw*Math.PI/180;const target=player.getPosition();const desired=new pc.Vec3(target.x-Math.sin(a)*cameraDistance,target.y+cameraDistance*.48+cameraPitch,target.z+Math.cos(a)*cameraDistance);camera.setPosition(desired);camera.lookAt(target.x,target.y+0.85,target.z)}
updateCamera();
const remote=new Map(),remoteTargets=new Map();
function connectSocket(){socket=new WebSocket('wss://az-life-rp-api.onrender.com/ws?token='+encodeURIComponent(token));socket.onopen=()=>statusEl.textContent='BAKI • SERVERƏ BAĞLANDI';socket.onclose=e=>{statusEl.textContent='BAKI • SERVER BAĞLANTISI KƏSİLDİ';if(e.code===1008){localStorage.removeItem('azlife_token');token='';document.querySelector('#controls').classList.add('hidden');document.querySelector('#right').classList.add('hidden');document.querySelector('#auth').classList.remove('hidden');document.querySelector('#authMsg').textContent='Sessiya bitib. Yenidən daxil ol.'}};socket.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch{return}if(d.type==='welcome'||d.type==='presence')document.querySelector('#online').textContent='Onlayn: '+d.online;if(d.type==='chat'){const row=document.createElement('div');row.textContent=d.username+': '+d.text;document.querySelector('#messages').append(row)}if(d.type==='player_position'){const p=d.player;if(!p||p.username===document.querySelector('#username').value)return;let ent=remote.get(p.username);if(!ent){ent=box('Player '+p.username,[p.x,p.y,p.z],[.8,1.8,.8],[.95,.65,.2]);remote.set(p.username,ent)}remoteTargets.set(p.username,{x:Number(p.x)||0,y:Number(p.y)||0,z:Number(p.z)||0})}}}
async function auth(path){const username=document.querySelector('#username').value.trim(),password=document.querySelector('#password').value;const msg=document.querySelector('#authMsg');if(!/^[A-Za-z0-9_]{3,24}$/.test(username)||password.length<8){msg.textContent='Ad 3-24 simvol, şifrə ən azı 8 simvol olmalıdır.';return}msg.textContent='Server yoxlanılır...';try{const r=await fetch('https://az-life-rp-api.onrender.com/api/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Sorğu uğursuz oldu');token=d.token;localStorage.setItem('azlife_token',token);document.querySelector('#auth').classList.add('hidden');document.querySelector('#controls').classList.remove('hidden');document.querySelector('#right').classList.remove('hidden');connectSocket()}catch(e){msg.textContent=e.message}}
document.querySelector('#login').onclick=()=>auth('login');document.querySelector('#register').onclick=()=>auth('register');
document.querySelector('#logout').onclick=()=>{localStorage.removeItem('azlife_token');token='';socket?.close();location.reload()};
document.querySelector('#chatToggle').onclick=()=>document.querySelector('#chat').classList.toggle('hidden');
document.querySelector('#chatForm').onsubmit=e=>{e.preventDefault();const input=document.querySelector('#chatInput');if(input.value.trim()&&socket?.readyState===1)socket.send(JSON.stringify({type:'chat',text:input.value.trim()}));input.value=''};
document.querySelector('#jump').onclick=()=>{if(grounded){jumpV=7;grounded=false}};
const sprintButton=document.querySelector('#sprint');
sprintButton.onpointerdown=e=>{e.preventDefault();sprinting=true;sprintButton.setPointerCapture(e.pointerId)};
sprintButton.onpointerup=sprintButton.onpointercancel=()=>{sprinting=false};
const stick=document.querySelector('#stick'),knob=document.querySelector('#knob');let pointer=null;
function stickMove(e){const r=stick.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2),len=Math.max(1,Math.hypot(dx,dy)),k=Math.min(42,len);moveX=dx/len*Math.min(1,len/42);moveY=dy/len*Math.min(1,len/42);knob.style.transform='translate('+moveX*42+'px,'+moveY*42+'px)'}
stick.onpointerdown=e=>{pointer=e.pointerId;stick.setPointerCapture(pointer);stickMove(e)};stick.onpointermove=e=>{if(e.pointerId===pointer)stickMove(e)};stick.onpointerup=stick.onpointercancel=()=>{pointer=null;moveX=moveY=0;knob.style.transform='translate(0,0)'};
let lookPointer=null,lastLookX=0;
canvas.addEventListener('pointerdown',e=>{if(e.clientX>innerWidth*.38){lookPointer=e.pointerId;lastLookX=e.clientX}});
canvas.addEventListener('pointermove',e=>{if(e.pointerId===lookPointer){yaw-=(e.clientX-lastLookX)*.22;lastLookX=e.clientX}});
canvas.addEventListener('pointerup',e=>{if(e.pointerId===lookPointer)lookPointer=null});
canvas.addEventListener('pointercancel',()=>lookPointer=null);
canvas.addEventListener('wheel',e=>{cameraDistance=Math.max(4,Math.min(13,cameraDistance+e.deltaY*.012))},{passive:true});
// Sadə peşə seçimi və gündəlik tapşırıq dövrəsi (hesab məlumatından ayrıdır).
let cash=Number(localStorage.getItem('azlife_cash')||1250), activeJob=localStorage.getItem('azlife_job')||'İşsiz', taskProgress=0;
const cashEl=document.querySelector('#cashValue'),jobEl=document.querySelector('#jobValue'),taskEl=document.querySelector('#taskValue');
function refreshCareer(){cashEl.textContent=cash.toLocaleString('az-AZ')+' ₼';jobEl.textContent=activeJob;taskEl.textContent=taskProgress+'/3'}
document.querySelectorAll('[data-job]').forEach(btn=>btn.onclick=()=>{activeJob=btn.dataset.job;localStorage.setItem('azlife_job',activeJob);taskProgress=0;refreshCareer();document.querySelector('#jobsPanel').classList.add('hidden')});
document.querySelector('#jobsToggle').onclick=()=>document.querySelector('#jobsPanel').classList.toggle('hidden');
document.querySelector('#taskComplete').onclick=()=>{if(activeJob==='İşsiz'){taskEl.textContent='Əvvəl peşə seç';return}taskProgress++;if(taskProgress>=3){cash+=250;localStorage.setItem('azlife_cash',String(cash));taskProgress=0;document.querySelector('#taskNotice').textContent='Tapşırıq tamamlandı: +250 ₼';}else document.querySelector('#taskNotice').textContent='Tapşırıq irəliləyişi';refreshCareer()};
refreshCareer();
app.on('update',dt=>{for(const [name,ent] of remote){const target=remoteTargets.get(name);if(target){const p=ent.getPosition(),blend=Math.min(1,dt*10);ent.setPosition(p.x+(target.x-p.x)*blend,p.y+(target.y-p.y)*blend,p.z+(target.z-p.z)*blend)}}if(!document.querySelector('#auth').classList.contains('hidden'))return;if(driving){const throttle=-moveY;const maxSpeed=sprinting?22:13;carSpeed+=throttle*dt*12;carSpeed=Math.max(-6,Math.min(maxSpeed,carSpeed));if(braking)carSpeed*=Math.pow(.012,dt);else if(Math.abs(throttle)<.05)carSpeed*=Math.pow(.08,dt);carYaw+=moveX*dt*85*(Math.abs(carSpeed)/13);yaw=carYaw;car.setEulerAngles(0,carYaw,0);const a=carYaw*Math.PI/180;const cp=car.getPosition();const nx=cp.x-Math.sin(a)*carSpeed*dt,nz=cp.z-Math.cos(a)*carSpeed*dt;const carBlocked=(x,z)=>buildingColliders.some(b=>x+1.35>b.minX&&x-1.35<b.maxX&&z+2.35>b.minZ&&z-2.35<b.maxZ);if(Math.abs(nx)<82&&Math.abs(nz)<82&&!carBlocked(nx,nz))car.setPosition(nx,0,nz);else carSpeed=0;player.setPosition(car.getPosition().x,1,car.getPosition().z);for(const w of wheels)w.rotateLocal(0,0,carSpeed*dt*90);speedEl.textContent=Math.round(Math.abs(carSpeed)*3.6)+' km/s';updateCamera();if(socket?.readyState===1){sendTimer+=dt;if(sendTimer>.15){sendTimer=0;const p=car.getPosition();socket.send(JSON.stringify({type:'position',position:{x:p.x,y:0,z:p.z}}))}}return;}const forward=new pc.Vec3(-Math.sin(yaw*Math.PI/180),0,-Math.cos(yaw*Math.PI/180));const right=new pc.Vec3(Math.cos(yaw*Math.PI/180),0,-Math.sin(yaw*Math.PI/180));const v=forward.mulScalar(-moveY).add(right.mulScalar(moveX));if(v.length()>1)v.normalize();const moving=v.length()>.08;if(moving){walkTime+=dt*(sprinting?14:9);player.setEulerAngles(0,Math.atan2(v.x,v.z)*180/Math.PI,0)}else{walkTime=0;idleTime+=dt}const swing=Math.sin(walkTime)*(sprinting?42:27);leftArm.setLocalEulerAngles(swing+(moving?0:Math.sin(idleTime*1.5)*2),0,0);rightArm.setLocalEulerAngles(-swing,0,0);leftLeg.setLocalEulerAngles(-swing*.8,0,0);rightLeg.setLocalEulerAngles(swing*.8,0,0);const speed=sprinting?11:6.5;const pos=player.getPosition();const nx=pos.x+v.x*speed*dt,nz=pos.z+v.z*speed*dt;
 const blocked=(x,z)=>buildingColliders.some(b=>x>.0+b.minX&&x<b.maxX&&z>b.minZ&&z<b.maxZ);
 if(!blocked(nx,pos.z))player.setPosition(nx,pos.y,pos.z);
 if(!blocked(player.getPosition().x,nz))player.setPosition(player.getPosition().x,pos.y,nz);
 player.translate(0,jumpV*dt,0);if(!grounded){jumpV-=18*dt;if(player.getPosition().y<=1){player.setPosition(player.getPosition().x,1,player.getPosition().z);jumpV=0;grounded=true}}yaw+=0;updateCamera();if(socket?.readyState===1){sendTimer+=dt;if(sendTimer>.15){sendTimer=0;const p=player.getPosition();socket.send(JSON.stringify({type:'position',position:{x:p.x,y:p.y,z:p.z}}))}}});
window.addEventListener('resize',()=>app.resizeCanvas());
const savedToken=localStorage.getItem('azlife_token');
if(savedToken){token=savedToken;document.querySelector('#auth').classList.add('hidden');document.querySelector('#controls').classList.remove('hidden');document.querySelector('#right').classList.remove('hidden');statusEl.textContent='SESSİYA BƏRPA EDİLİR...';connectSocket();}
