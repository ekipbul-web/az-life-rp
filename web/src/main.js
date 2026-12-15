import * as pc from 'playcanvas';

const canvas=document.querySelector('#game');
const statusEl=document.querySelector('#status');
const app=new pc.Application(canvas,{mouse:new pc.Mouse(canvas),touch:new pc.TouchDevice(canvas),graphicsDeviceOptions:{antialias:true,alpha:false,preserveDrawingBuffer:false}});
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);app.setCanvasResolution(pc.RESOLUTION_AUTO);app.start();
app.scene.ambientLight=new pc.Color(0.55,0.58,0.62);
app.scene.exposure=1.15;
const camera=new pc.Entity('Camera');camera.addComponent('camera',{clearColor:new pc.Color(0.48,0.72,0.86),fov:60});app.root.addChild(camera);
const sun=new pc.Entity('Sun');sun.addComponent('light',{type:'directional',color:new pc.Color(1,0.94,0.8),intensity:1.6});sun.setEulerAngles(45,25,0);app.root.addChild(sun);
function material(color){const m=new pc.StandardMaterial();m.diffuse=new pc.Color(...color);m.update();return m}
function box(name,pos,scale,color){const e=new pc.Entity(name);e.addComponent('render',{type:'box',material:material(color)});e.setLocalPosition(...pos);e.setLocalScale(...scale);app.root.addChild(e);return e}
box('Ground',[0,-.3,0],[180,.5,180],[.24,.34,.29]);
for(let i=-5;i<=5;i++){box('RoadX',[0,-.02,i*12],[180,.08,5],[.12,.14,.16]);box('RoadZ',[i*12,-.01,0],[5,.08,180],[.12,.14,.16]);}
for(let x=-4;x<=4;x++)for(let z=-4;z<=4;z++){if(Math.abs(x)%2===0&&Math.abs(z)%2===0)continue;const h=5+((x*x+z*z)%5)*2;box('BakuBuilding',[x*15,h/2,z*15],[8,h,8],((x+z)%3===0)?[.72,.68,.58]:[.48,.55,.62]);}
box('FlameTowerA',[-12,15,-48],[5,30,5],[.25,.42,.58]);box('FlameTowerB',[-5,12,-48],[5,24,5],[.28,.46,.62]);box('FlameTowerC',[-19,10,-48],[5,20,5],[.28,.46,.62]);
const player=box('Player',[0,1,0],[1,2,1],[.12,.8,.65]);
const head=new pc.Entity('Head');head.addComponent('render',{type:'sphere',material:material([.85,.66,.5])});head.setLocalPosition(0,1.25,0);head.setLocalScale(.55,.55,.55);player.addChild(head);
let yaw=0,moveX=0,moveY=0,jumpV=0,grounded=true,token='',socket=null,sendTimer=0;
function updateCamera(){const a=yaw*Math.PI/180;camera.setPosition(player.getPosition().x-Math.sin(a)*9,player.getPosition().y+6,player.getPosition().z+Math.cos(a)*9);camera.lookAt(player.getPosition().x,player.getPosition().y+1,player.getPosition().z)}
updateCamera();
const remote=new Map();
function connectSocket(){socket=new WebSocket('wss://az-life-rp-api.onrender.com/ws?token='+encodeURIComponent(token));socket.onopen=()=>statusEl.textContent='BAKI • SERVERƏ BAĞLANDI';socket.onclose=()=>statusEl.textContent='BAKI • SERVER BAĞLANTISI KƏSİLDİ';socket.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch{return}if(d.type==='welcome'||d.type==='presence')document.querySelector('#online').textContent='Onlayn: '+d.online;if(d.type==='chat'){const row=document.createElement('div');row.textContent=d.username+': '+d.text;document.querySelector('#messages').append(row)}if(d.type==='player_position'){const p=d.player;if(!p||p.username===document.querySelector('#username').value)return;let ent=remote.get(p.username);if(!ent){ent=box('Player '+p.username,[p.x,p.y,p.z],[.8,1.8,.8],[.95,.65,.2]);remote.set(p.username,ent)}ent.setPosition(p.x,p.y,p.z)}}}
async function auth(path){const username=document.querySelector('#username').value.trim(),password=document.querySelector('#password').value;const msg=document.querySelector('#authMsg');if(!/^[A-Za-z0-9_]{3,24}$/.test(username)||password.length<8){msg.textContent='Ad 3-24 simvol, şifrə ən azı 8 simvol olmalıdır.';return}msg.textContent='Server yoxlanılır...';try{const r=await fetch('https://az-life-rp-api.onrender.com/api/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Sorğu uğursuz oldu');token=d.token;localStorage.setItem('azlife_token',token);document.querySelector('#auth').classList.add('hidden');document.querySelector('#controls').classList.remove('hidden');document.querySelector('#right').classList.remove('hidden');connectSocket()}catch(e){msg.textContent=e.message}}
document.querySelector('#login').onclick=()=>auth('login');document.querySelector('#register').onclick=()=>auth('register');
document.querySelector('#logout').onclick=()=>{localStorage.removeItem('azlife_token');token='';socket?.close();location.reload()};
document.querySelector('#chatToggle').onclick=()=>document.querySelector('#chat').classList.toggle('hidden');
document.querySelector('#chatForm').onsubmit=e=>{e.preventDefault();const input=document.querySelector('#chatInput');if(input.value.trim()&&socket?.readyState===1)socket.send(JSON.stringify({type:'chat',text:input.value.trim()}));input.value=''};
document.querySelector('#jump').onclick=()=>{if(grounded){jumpV=7;grounded=false}};
const stick=document.querySelector('#stick'),knob=document.querySelector('#knob');let pointer=null;
function stickMove(e){const r=stick.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2),len=Math.max(1,Math.hypot(dx,dy)),k=Math.min(42,len);moveX=dx/len*Math.min(1,len/42);moveY=dy/len*Math.min(1,len/42);knob.style.transform='translate('+moveX*42+'px,'+moveY*42+'px)'}
stick.onpointerdown=e=>{pointer=e.pointerId;stick.setPointerCapture(pointer);stickMove(e)};stick.onpointermove=e=>{if(e.pointerId===pointer)stickMove(e)};stick.onpointerup=stick.onpointercancel=()=>{pointer=null;moveX=moveY=0;knob.style.transform='translate(0,0)'};
canvas.addEventListener('pointermove',e=>{if(e.buttons===1&&e.clientX>innerWidth*.5)yaw-=e.movementX*.25});
app.on('update',dt=>{if(!document.querySelector('#auth').classList.contains('hidden'))return;const forward=new pc.Vec3(-Math.sin(yaw*Math.PI/180),0,-Math.cos(yaw*Math.PI/180));const right=new pc.Vec3(Math.cos(yaw*Math.PI/180),0,-Math.sin(yaw*Math.PI/180));const v=forward.mulScalar(-moveY).add(right.mulScalar(moveX));if(v.length()>1)v.normalize();player.translate(v.x*7*dt,jumpV*dt,v.z*7*dt);if(!grounded){jumpV-=18*dt;if(player.getPosition().y<=1){player.setPosition(player.getPosition().x,1,player.getPosition().z);jumpV=0;grounded=true}}yaw+=0;updateCamera();if(socket?.readyState===1){sendTimer+=dt;if(sendTimer>.15){sendTimer=0;const p=player.getPosition();socket.send(JSON.stringify({type:'position',position:{x:p.x,y:p.y,z:p.z}}))}}});
window.addEventListener('resize',()=>app.resizeCanvas());
if(localStorage.getItem('azlife_token')){statusEl.textContent='YENİDƏN GİRİŞ TƏLƏB OLUNUR';}
