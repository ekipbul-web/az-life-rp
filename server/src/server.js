import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, WebSocket } from 'ws';
import { normalizeUsername, isMovementPlausible, isNearPosition, missionPayout } from './game-rules.js';

const { Pool } = pg;
const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
const serverContext = new AsyncLocalStorage();
const poolOptions = url => ({ connectionString:url, ssl:process.env.PGSSL==='true'?{rejectUnauthorized:true}:undefined });
const pools = { az1:new Pool(poolOptions(process.env.AZ_DATABASE_URL || process.env.DATABASE_URL)) };
if(process.env.TR_DATABASE_URL) pools.tr1=new Pool(poolOptions(process.env.TR_DATABASE_URL));
for(const [id,p] of Object.entries(pools)){p.on('error',error=>console.error('PostgreSQL '+id+' idle client error:',error.message));}
function activePool(){const id=serverContext.getStore()?.serverId||'az1';const selected=pools[id];if(!selected)throw Object.assign(new Error('Bu server hələ aktiv deyil. TR_DATABASE_URL konfiqurasiya edilməlidir.'),{code:'SERVER_UNAVAILABLE'});return selected;}
const pool={query:(...args)=>activePool().query(...args),connect:(...args)=>activePool().connect(...args),end:async()=>Promise.all(Object.values(pools).map(p=>p.end()))};
const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
for(const [id,p] of Object.entries(pools)){await p.query(schema);console.log('Database schema ready for '+id+'.');}

const app = express();
app.disable('x-powered-by');
app.use(helmet());
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || !ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin) || origin === 'https://aze-life-rp-forum.onrender.com'),
  methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  maxAge: 600
}));
app.use(express.json({ limit: '16kb' }));
app.use((req,res,next)=>{
 const requested=String(req.headers['x-game-server']||'az1').toLowerCase();
 if(!['az1','tr1'].includes(requested))return res.status(400).json({error:'Server seçimi yanlışdır.'});
 if(!pools[requested])return res.status(503).json({error:requested==='tr1'?'TR#1 serveri hələ ayrıca DATABASE_URL ilə aktiv edilməyib.':'Server hazır deyil.'});
 serverContext.run({serverId:requested},()=>{req.serverId=requested;next();});
});

// IP üzrə sliding-window limit: giriş cəhdlərini və profil API-sini qoruyur.
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of hits) if (value.reset < now) hits.delete(key);
  }, windowMs).unref();
  return (req, res, next) => {
    const key = req.ip, now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: message || 'Çox sorğu göndərildi. Bir az gözləyin.' });
    }
    next();
  };
}
app.set('trust proxy', 1);
const authIpLimiter=rateLimit({windowMs:15*60*1000,max:120,message:'Bu şəbəkədən çox sorğu göndərildi. Bir az sonra yenidən yoxlayın.'});
const authUserHits=new Map();
setInterval(()=>{const now=Date.now();for(const [key,value] of authUserHits)if(value.resetAt<=now)authUserHits.delete(key);},60000).unref();
function usernameRateLimit(req,res,next){
 const username=normalizeUsername(req.body?.username);
 if(username){const now=Date.now(),entry=authUserHits.get(username);if(!entry||entry.resetAt<=now)authUserHits.set(username,{count:1,resetAt:now+900000});else if(++entry.count>20){res.set('Retry-After',String(Math.ceil((entry.resetAt-now)/1000)));return res.status(429).json({error:'Bu istifadəçi adı üçün çox cəhd edildi. 15 dəqiqə sonra yenidən yoxlayın.'});}}
 return authIpLimiter(req,res,next);
}
const apiLimiter=rateLimit({windowMs:60000,max:120});
app.use('/api/auth',usernameRateLimit);
app.use('/api/profile',apiLimiter);
app.use('/api/friends',apiLimiter);
app.use('/api/messages',apiLimiter);
app.use('/api/moderation',apiLimiter);

app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'az-life-rp', server: req.serverId }); }
  catch { res.status(503).json({ ok: false }); }
});

app.post('/api/auth/register', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: 'İstifadəçi adı 3-24 simvol olmalı, yalnız hərf, rəqəm və _ qəbul edilir.' });
  if (password.length < 8 || password.length > 72) return res.status(400).json({ error: 'Şifrə 8-72 simvol olmalıdır.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query('INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username', [username, hash]);
    const player = result.rows[0];
    if(player.banned_until && new Date(player.banned_until)>new Date())return res.status(403).json({error:'Hesabın müvəqqəti bloklanıb.'});
    const token = jwt.sign({ sub: String(player.id), username: player.username, serverId:req.serverId }, JWT_SECRET, { expiresIn: '30d', issuer: 'az-life-rp' });
    res.status(201).json({ token, player });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Bu istifadəçi adı artıq mövcuddur.' });
    console.error('register failed', error.message); res.status(500).json({ error: 'Qeydiyyat mümkün olmadı.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  try {
    const result = await pool.query('SELECT id,username,password_hash,banned_until FROM players WHERE lower(username)=lower($1) ORDER BY id ASC LIMIT 1', [username]);
    const player = result.rows[0];
    if (!player || !(await bcrypt.compare(password, player.password_hash))) return res.status(401).json({ error: 'İstifadəçi adı və ya şifrə yanlışdır.' });
    if(player.banned_until && new Date(player.banned_until)>new Date())return res.status(403).json({error:'Hesabın müvəqqəti bloklanıb.'});
    const token = jwt.sign({ sub: String(player.id), username: player.username, serverId:req.serverId }, JWT_SECRET, { expiresIn: '30d', issuer: 'az-life-rp' });
    res.json({ token, player: { id: player.id, username: player.username } });
  } catch (error) { console.error('login failed', error.message); res.status(500).json({ error: 'Giriş mümkün olmadı.' }); }
});


const ADMIN_RANKS = [
 'Project Management','Curator of the Project','Deputy Curator of the Project','Technical Administrator',
 'Chief Administrator','Deputy Chief Administrator','Senior Administrator','Server Administrator',
 'Junior Administrator','Admin Assistent'
];
const ORG_ROLES = ['LSPD Leader of the Organization','EMS Leader of the Organization','News Leader of the Organization','LSPD Deputy Leader of the Organization','EMS Deputy Leader of the Organization','News Deputy Leader of the Organization'];
const ADMIN_PERMISSIONS = {
 'Project Management':['*'],
 'Curator of the Project':['admin.users.view','admin.roles.assign','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view','admin.server.manage'],
 'Deputy Curator of the Project':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view'],
 'Technical Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.announce','admin.audit.view','admin.server.manage'],
 'Chief Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.moderation.ban','admin.announce','admin.audit.view'],
 'Deputy Chief Administrator':['admin.users.view','admin.roles.assign.lower','admin.reports.manage','admin.factions.manage','admin.moderation.*','admin.moderation.ban','admin.announce','admin.audit.view'],
 'Senior Administrator':['admin.users.view','admin.reports.manage','admin.factions.manage','admin.moderation.mute','admin.moderation.kick','admin.moderation.freeze','admin.announce'],
 'Server Administrator':['admin.users.view','admin.reports.manage','admin.factions.manage','admin.moderation.mute','admin.moderation.kick','admin.moderation.freeze'],
 'Junior Administrator':['admin.users.view','admin.reports.manage','admin.moderation.mute'],
 'Admin Assistent':['admin.users.view','admin.reports.manage']
};
function roleLevel(role){return ADMIN_RANKS.indexOf(role)+1;}
function isAdminRole(role){return roleLevel(role)>0;}
function canModerateRole(actorRole,targetRole){return !isAdminRole(targetRole)||roleLevel(actorRole)<roleLevel(targetRole);}
function hasPermission(role,permission){
 const list=ADMIN_PERMISSIONS[role]||[];
 return list.includes('*')||list.includes(permission)||list.includes(permission.split('.').slice(0,2).join('.')+'.*');
}
async function getActorRole(id){const q=await pool.query('SELECT role FROM players WHERE id=$1',[id]);return q.rows[0]?.role||'player';}
async function requirePermission(req,res,permission){
 const role=await getActorRole(req.player.sub);
 if(!hasPermission(role,permission)){res.status(403).json({error:'Bu əməliyyat üçün səlahiyyətin yoxdur.'});return null;}
 req.player.role=role;return role;
}
async function auditAdmin(actor,target,action,details={},serverId='az1'){
 await pool.query('INSERT INTO admin_action_logs(actor_id,target_id,action,details,server_id) VALUES($1,$2,$3,$4::jsonb,$5)',[actor,target,action,JSON.stringify(details),serverId]);
}

async function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    req.player = jwt.verify(token, JWT_SECRET, { issuer: 'az-life-rp' });
    if(req.player.serverId!==req.serverId)throw new Error('Server mismatch');
    const account=await pool.query('SELECT banned_until FROM players WHERE id=$1',[req.player.sub]);
    if(!account.rowCount)return res.status(401).json({error:'Hesab tapılmadı.'});
    if(account.rows[0].banned_until&&new Date(account.rows[0].banned_until)>new Date())return res.status(403).json({error:'Hesabın müvəqqəti bloklanıb.'});
    next();
  } catch { res.status(401).json({ error: 'Sessiya etibarsızdır. Yenidən daxil olun.' }); }
}
const JOBS = ['Polis', 'Həkim', 'Taksi', 'Market işçisi', 'Mexanik', 'Xəbər'];
async function ensureProfile(playerId) {
  await pool.query('INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING', [playerId]);
}
function profilePayload(row) {
  return { cash: row.cash, bank: row.bank, job: row.job, taskProgress: row.task_progress, home: row.home, vehicle: row.vehicle, selectedVehicle: row.selected_vehicle || 'modern', missionCount: Number(row.mission_completed_count || 0), fuel: row.fuel, license: Boolean(row.has_license), hair: row.hair, outfit: row.outfit };
}
app.get('/api/profile', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const result = await pool.query('SELECT cash,bank,job,task_progress,home,vehicle,selected_vehicle,mission_completed_count,fuel,has_license,hair,outfit FROM player_profiles WHERE player_id=$1', [req.player.sub]);
    res.json({ profile: profilePayload(result.rows[0]) });
  } catch (error) { console.error('profile failed', error.message); res.status(500).json({ error: 'Profil yüklənmədi.' }); }
});
app.get('/api/profile/daily-reward', requireAuth, async (req,res) => {
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query("SELECT daily_streak,last_daily_claim_at,(last_daily_claim_at::date=CURRENT_DATE) AS claimed_today FROM player_profiles WHERE player_id=$1",[req.player.sub]);
    const row=r.rows[0];
    res.json({streak:Number(row.daily_streak||0),claimedToday:Boolean(row.claimed_today),nextReward:250,weeklyBonus:1000});
  } catch(error) { console.error('daily reward status failed',error.message); res.status(500).json({error:'Gündəlik mükafat məlumatı yüklənmədi.'}); }
});
app.post('/api/profile/daily-reward/claim', requireAuth, async (req,res) => {
  try {
    await ensureProfile(req.player.sub);
    const r=await pool.query(`UPDATE player_profiles
      SET daily_streak=CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 THEN LEAST(daily_streak+1,7) ELSE 1 END,
          cash=cash+250+CASE WHEN last_daily_claim_at::date=CURRENT_DATE-1 AND daily_streak=6 THEN 1000 ELSE 0 END,
          last_daily_claim_at=NOW(),updated_at=NOW()
      WHERE player_id=$1 AND (last_daily_claim_at IS NULL OR last_daily_claim_at::date<CURRENT_DATE)
      RETURNING cash,bank,daily_streak,last_daily_claim_at`,[req.player.sub]);
    if(!r.rowCount) {
      const current=await pool.query('SELECT cash,bank,daily_streak FROM player_profiles WHERE player_id=$1',[req.player.sub]);
      return res.status(409).json({error:'Bugünkü gündəlik mükafatı artıq götürmüsən.',claimedToday:true,profile:current.rows[0]});
    }
    const row=r.rows[0], streak=Number(row.daily_streak), reward=250+(streak===7?1000:0);
    res.json({claimed:true,reward,streak,profile:{cash:row.cash,bank:row.bank}});
  } catch(error) { console.error('daily reward claim failed',error.message); res.status(500).json({error:'Mükafat götürülmədi.'}); }
});
app.get('/api/profile/game-state', requireAuth, async (req,res) => {
  try {
    await ensureProfile(req.player.sub);
    const r=await pool.query('SELECT game_state,cash,bank,job,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit FROM player_profiles WHERE player_id=$1',[req.player.sub]);
    const row=r.rows[0], state=row?.game_state;
    if(!state)return res.json({state:null,profile:profilePayload(row)});
    const canonical={...state,cash:Number(row.cash),bank:Number(row.bank),job:row.job,home:row.home,vehicle:row.vehicle,selectedVehicle:row.selected_vehicle||'modern',fuel:Number(row.fuel),license:Boolean(row.has_license),look:{...(state.look||{}),hair:row.hair,outfit:row.outfit}};
    // A client may save car positions, but cannot create vehicle ownership or more than one owned vehicle.
    canonical.cars=row.vehicle&&Array.isArray(state.cars)?state.cars.slice(0,1).map(c=>({...c,id:row.selected_vehicle||'modern',fuel:Number(row.fuel)})):[];
    res.json({state:canonical,profile:profilePayload(row)});
  } catch(error){ console.error('game state load failed',error.message); res.status(500).json({error:'Oyun məlumatları yüklənmədi.'}); }
});
app.patch('/api/profile/game-state', requireAuth, async (req,res) => {
  const state=req.body?.state;
  if(!state || typeof state!=='object' || Array.isArray(state) || JSON.stringify(state).length>24000) return res.status(400).json({error:'Oyun yaddaşı düzgün deyil və ya çox böyükdür.'});
  const rawLook=state.look&&typeof state.look==='object'?state.look:{};
  const hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:null;
  const safeLook={skin:Math.max(0,Math.min(3,Math.trunc(Number(rawLook.skin)||0))),hair:Math.max(0,Math.min(3,Math.trunc(Number(rawLook.hair)||0))),shirt:hex(rawLook.shirt)||'#1e3a8a',pants:hex(rawLook.pants)||'#1f2937',jacket:Boolean(rawLook.jacket),uniform:['police','ems','news'].includes(rawLook.uniform)?rawLook.uniform:null};
  const rawStats=state.stats&&typeof state.stats==='object'?state.stats:{};
  const safe={name:String(state.name||'').replace(/[^\\p{L}\\p{M}\\s'-]/gu,'').trim().slice(0,30),surname:String(state.surname||'').replace(/[^\\p{L}\\p{M}\\s'-]/gu,'').trim().slice(0,30),age:Math.max(18,Math.min(65,Math.trunc(Number(state.age)||25))),look:safeLook,health:Math.max(0,Math.min(100,Number(state.health)||100)),hunger:Math.max(0,Math.min(100,Number(state.hunger)||100)),thirst:Math.max(0,Math.min(100,Number(state.thirst)||100)),energy:Math.max(0,Math.min(100,Number(state.energy)||100)),hour:Math.max(0,Math.min(24,Number(state.hour)||9)),stats:{rides:Math.max(0,Math.min(100000,Math.trunc(Number(rawStats.rides)||0))),parcels:Math.max(0,Math.min(100000,Math.trunc(Number(rawStats.parcels)||0))),earned:Math.max(0,Math.min(100000000,Number(rawStats.earned)||0))},fin:String(state.fin||'').replace(/[^A-Z0-9]/gi,'').slice(0,12),created:Math.max(0,Math.min(Date.now(),Number(state.created)||Date.now())),pos:state.pos&&typeof state.pos==='object'?{x:Math.max(-500,Math.min(500,Number(state.pos.x)||0)),z:Math.max(-500,Math.min(500,Number(state.pos.z)||0)),h:Math.max(-Math.PI*4,Math.min(Math.PI*4,Number(state.pos.h)||0))}:null,cars:Array.isArray(state.cars)?state.cars.slice(0,1).map(c=>({id:String(c.id||'').slice(0,24),x:Math.max(-500,Math.min(500,Number(c.x)||0)),z:Math.max(-500,Math.min(500,Number(c.z)||0)),h:Math.max(-Math.PI*4,Math.min(Math.PI*4,Number(c.h)||0))})):[]};
  try {
    await ensureProfile(req.player.sub);
    const r=await pool.query('UPDATE player_profiles SET game_state=$2::jsonb,updated_at=NOW() WHERE player_id=$1 RETURNING cash,bank,job,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit',[req.player.sub,JSON.stringify(safe)]);
    const row=r.rows[0];
    res.json({ok:true,savedAt:new Date().toISOString(),profile:profilePayload(row),state:{...safe,cash:Number(row.cash),bank:Number(row.bank),job:row.job,home:row.home,vehicle:row.vehicle,selectedVehicle:row.selected_vehicle||'modern',fuel:Number(row.fuel),cars:row.vehicle?safe.cars.map(c=>({...c,id:row.selected_vehicle||'modern',fuel:Number(row.fuel)})):[]}});
  }
  catch(error){ console.error('game state save failed',error.message); res.status(500).json({error:'Oyun məlumatları serverə yazılmadı.'}); }
});

app.get('/api/profile/transactions',requireAuth,async(req,res)=>{
  const limit=Math.max(1,Math.min(50,Number(req.query.limit)||20));
  try{
    const q=await pool.query('SELECT id,cash_delta,bank_delta,cash_after,bank_after,created_at FROM economy_transactions WHERE player_id=$1 ORDER BY id DESC LIMIT $2',[req.player.sub,limit]);
    res.json({transactions:q.rows.map(row=>({id:Number(row.id),cashDelta:Number(row.cash_delta),bankDelta:Number(row.bank_delta),cashAfter:Number(row.cash_after),bankAfter:Number(row.bank_after),createdAt:row.created_at}))});
  }catch(error){console.error('economy history failed',error.message);res.status(500).json({error:'Əməliyyat tarixçəsi yüklənmədi.'});}
});


const FACTIONS = {
  police:{name:'LSPD · Bakı Polisi',job:'Polis',icon:'🚔',description:'Şəhər patrulu və ictimai təhlükəsizlik.'},
  ems:{name:'EMS / Təcili yardım',job:'Həkim',icon:'🚑',description:'Tibbi yardım və xəstəxana çağırışları.'},
  mechanic:{name:'Mexaniklər',job:'Mexanik',icon:'🔧',description:'Avtomobil texniki xidməti və yardım.'},
  taxi:{name:'Taksi xidməti',job:'Taksi',icon:'🚕',description:'Sərnişin daşıma və şəhər xidməti.'},
  courier:{name:'Kuryer xidməti',job:'Market işçisi',icon:'📦',description:'Şəhər daxili çatdırılma.'},
  news:{name:'News · Media',job:'Xəbər',icon:'📰',description:'Xəbərlər, reportajlar və media.'}
};
app.get('/api/factions',requireAuth,async(req,res)=>{
 try{
  const [m,a]=await Promise.all([
   pool.query('SELECT faction_key,rank_key,joined_at FROM faction_members WHERE player_id=$1',[req.player.sub]),
   pool.query("SELECT faction_key,status,created_at FROM faction_applications WHERE player_id=$1 ORDER BY created_at DESC LIMIT 1",[req.player.sub])
  ]);
  res.json({factions:Object.entries(FACTIONS).map(([key,v])=>({key,...v})),membership:m.rows[0]||null,application:a.rows[0]||null});
 }catch(error){console.error('factions list failed',error.message);res.status(500).json({error:'Fraksiyalar yüklənmədi.'});}
});
app.post('/api/factions/apply',requireAuth,async(req,res)=>{
 const key=String(req.body?.faction||'');const faction=FACTIONS[key];
 if(!faction)return res.status(400).json({error:'Fraksiya seçimi düzgün deyil.'});
 const note=String(req.body?.note||'').replace(/[<>]/g,'').trim().slice(0,240);
 try{
  await ensureProfile(req.player.sub);
  const member=await pool.query('SELECT faction_key FROM faction_members WHERE player_id=$1',[req.player.sub]);
  if(member.rowCount)return res.status(409).json({error:'Artıq bir fraksiyanın üzvüsən.'});
  const pending=await pool.query("SELECT id FROM faction_applications WHERE player_id=$1 AND status='pending'",[req.player.sub]);
  if(pending.rowCount)return res.status(409).json({error:'Artıq baxılmamış müraciətin var.'});
  if(key==='taxi'||key==='courier'){
   await pool.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3)',[req.player.sub,key,'worker']);
   await pool.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1',[req.player.sub,faction.job]);
   return res.status(201).json({ok:true,joined:true,message:'Xidmətə qəbul olundun.'});
  }
  await pool.query('INSERT INTO faction_applications(player_id,faction_key,note) VALUES($1,$2,$3)',[req.player.sub,key,note]);
  res.status(201).json({ok:true,joined:false,message:'Müraciətin rəhbərliyə göndərildi.'});
 }catch(error){console.error('faction application failed',error.message);res.status(500).json({error:'Müraciət göndərilmədi.'});}
});

app.get('/api/admin/me',requireAuth,async(req,res)=>{
 const role=await getActorRole(req.player.sub);
 res.json({role,isAdmin:isAdminRole(role),permissions:ADMIN_PERMISSIONS[role]||[],ranks:ADMIN_RANKS,organizationRoles:ORG_ROLES});
});
app.get('/api/admin/users',requireAuth,async(req,res)=>{
 if(!await requirePermission(req,res,'admin.users.view'))return;
 const q=await pool.query('SELECT p.id,p.username,p.role,p.created_at,p.banned_until,p.muted_until,fm.faction_key,fm.rank_key FROM players p LEFT JOIN faction_members fm ON fm.player_id=p.id ORDER BY p.id DESC LIMIT 100');
 res.json({users:q.rows});
});
app.post('/api/admin/roles/assign',requireAuth,async(req,res)=>{
 const actorRole=await getActorRole(req.player.sub);
 if(!hasPermission(actorRole,'admin.roles.assign')&&!hasPermission(actorRole,'admin.roles.assign.lower'))return res.status(403).json({error:'Rütbə vermək səlahiyyətin yoxdur.'});
 const targetName=String(req.body?.username||'').trim(),newRole=String(req.body?.role||'player');
 if(!targetName||(!ADMIN_RANKS.includes(newRole)&&!ORG_ROLES.includes(newRole)&&newRole!=='player'))return res.status(400).json({error:'İstifadəçi və ya rütbə düzgün deyil.'});
 const actorLevel=roleLevel(actorRole),newLevel=roleLevel(newRole);
 if(newRole!=='player'&&(!newLevel||newLevel<=actorLevel)&&actorRole!=='Project Management')return res.status(403).json({error:'Yalnız özündən aşağı admin rütbəsi verə bilərsən.'});
 if(newRole==='Project Management'&&actorRole!=='Project Management')return res.status(403).json({error:'Bu rütbəni yalnız mövcud Project Management verə bilər.'});
 if(actorRole==='Project Management'&&newRole==='Project Management'&&targetName.toLowerCase()!==String(req.player.username||'').toLowerCase())return res.status(403).json({error:'Project Management rütbəsini başqasına ötürmək olmaz.'});
 const existing=await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)',[targetName]);
 if(!existing.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});
 if(existing.rows[0].role!=='player'&&actorRole!=='Project Management'&&!canModerateRole(actorRole,existing.rows[0].role))return res.status(403).json({error:'Özünə bərabər və ya daha yüksək rütbəni dəyişə bilməzsən.'});
 if(newRole==='player')await pool.query('DELETE FROM faction_members WHERE player_id=$1',[existing.rows[0].id]);
 const q=await pool.query('UPDATE players SET role=$2 WHERE id=$1 RETURNING id,username,role',[existing.rows[0].id,newRole]);
 if(!q.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});
 await auditAdmin(req.player.sub,q.rows[0].id,'role_assign',{role:newRole},req.serverId);
 res.json({user:q.rows[0]});
});

app.post('/api/admin/org-roles/assign',requireAuth,async(req,res)=>{
 const actorRole=await getActorRole(req.player.sub);
 if(!hasPermission(actorRole,'admin.roles.assign')&&!hasPermission(actorRole,'admin.roles.assign.lower'))return res.status(403).json({error:'Təşkilat rütbəsi vermək səlahiyyətin yoxdur.'});
 const username=String(req.body?.username||'').trim(),faction=String(req.body?.faction||''),rank=String(req.body?.rank||'');
 if(!['police','ems','news'].includes(faction)||!['leader','deputy_leader','member'].includes(rank)||!username)return res.status(400).json({error:'Təşkilat və rütbə düzgün deyil.'});
 const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[username]);
 if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});
 if(!canModerateRole(actorRole,target.rows[0].role))return res.status(403).json({error:'Özünə bərabər və ya daha yüksək rütbəli adminə təşkilat rütbəsi verə bilməzsən.'});
 const factionJob={police:'Polis',ems:'Həkim',news:'Xəbər'};
 await pool.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3) ON CONFLICT(player_id) DO UPDATE SET faction_key=EXCLUDED.faction_key,rank_key=EXCLUDED.rank_key',[target.rows[0].id,faction,rank]);
 await pool.query('UPDATE player_profiles SET job=$2,updated_at=NOW() WHERE player_id=$1',[target.rows[0].id,factionJob[faction]]);
 await auditAdmin(req.player.sub,target.rows[0].id,'org_role_assign',{faction,rank},req.serverId);
 res.json({ok:true,username,faction,rank});
});

app.get('/api/admin/audit',requireAuth,async(req,res)=>{
 if(!await requirePermission(req,res,'admin.audit.view'))return;
 const q=await pool.query(`SELECT l.id,a.username AS actor,t.username AS target,l.action,l.details,l.server_id,l.created_at FROM admin_action_logs l LEFT JOIN players a ON a.id=l.actor_id LEFT JOIN players t ON t.id=l.target_id ORDER BY l.id DESC LIMIT 100`);
 res.json({logs:q.rows});
});
app.post('/api/admin/moderate',requireAuth,async(req,res)=>{
 const action=String(req.body?.action||''),username=String(req.body?.username||'').trim();
 const permission=action==='mute'?'admin.moderation.mute':action==='kick'?'admin.moderation.kick':action==='freeze'?'admin.moderation.freeze':action==='ban'?'admin.moderation.ban':action==='unban'?'admin.moderation.ban':null;
 if(!permission||!username)return res.status(400).json({error:'Əmr düzgün deyil.'});
 const role=await getActorRole(req.player.sub);if(!hasPermission(role,permission))return res.status(403).json({error:'Bu əmri icra etmək səlahiyyətin yoxdur.'});
 const target=await pool.query('SELECT id,username,role FROM players WHERE lower(username)=lower($1)',[username]);
 if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});
 if(String(target.rows[0].id)===String(req.player.sub))return res.status(400).json({error:'Öz hesabına bu əmri tətbiq edə bilməzsən.'});
 if(!canModerateRole(role,target.rows[0].role))return res.status(403).json({error:'Bu rütbədəki adminə müdaxilə etmək səlahiyyətin yoxdur.'});
 if(action==='mute')await pool.query("UPDATE players SET muted_until=NOW()+INTERVAL '10 minutes' WHERE id=$1",[target.rows[0].id]);
 if(action==='ban'){await pool.query("UPDATE players SET banned_until=NOW()+INTERVAL '1 day' WHERE id=$1",[target.rows[0].id]);for(const [tw,tp] of clients)if(tp.id===String(target.rows[0].id))tw.close(4003,'Banned by administrator');}
 if(action==='unban')await pool.query('UPDATE players SET banned_until=NULL WHERE id=$1',[target.rows[0].id]);
 if(action==='kick'||action==='freeze'){const p=onlinePlayer(target.rows[0].id);if(p){if(action==='kick'){for(const [ws,v] of clients)if(v.id===String(target.rows[0].id))ws.close(4001,'Kicked by administrator');}else p.frozen=true;}}
 await auditAdmin(req.player.sub,target.rows[0].id,action,{},req.serverId);
 res.json({ok:true,action,username:target.rows[0].username});
});

app.get('/api/factions/applications',requireAuth,async(req,res)=>{
 try{
  const role=await getActorRole(req.player.sub);
  if(hasPermission(role,'admin.factions.manage')){
   const q=await pool.query("SELECT a.id,p.username,a.faction_key,a.note,a.created_at FROM faction_applications a JOIN players p ON p.id=a.player_id WHERE a.status='pending' ORDER BY a.created_at");return res.json({applications:q.rows});
  }
  const lead=await pool.query("SELECT faction_key FROM faction_members WHERE player_id=$1 AND rank_key IN ('leader','deputy_leader')",[req.player.sub]);
  if(!lead.rowCount)return res.status(403).json({error:'Fraksiya müraciətlərinə baxmaq səlahiyyətin yoxdur.'});
  const q=await pool.query("SELECT a.id,p.username,a.faction_key,a.note,a.created_at FROM faction_applications a JOIN players p ON p.id=a.player_id WHERE a.status='pending' AND a.faction_key=$1 ORDER BY a.created_at",[lead.rows[0].faction_key]);
  res.json({applications:q.rows});
 }catch(error){console.error('faction applications failed',error.message);res.status(500).json({error:'Müraciətlər yüklənmədi.'});}
});
app.post('/api/factions/applications/:id/review',requireAuth,async(req,res)=>{
 const id=Number(req.params.id),decision=String(req.body?.decision||'');
 if(!Number.isSafeInteger(id)||id<1||!['approve','reject'].includes(decision))return res.status(400).json({error:'Sorğu düzgün deyil.'});
 const db=await pool.connect();
 try{
  const actorRole=await getActorRole(req.player.sub);
  if(!hasPermission(actorRole,'admin.factions.manage')){db.release();return res.status(403).json({error:'Bu əməliyyat üçün səlahiyyətin yoxdur.'});}
  await db.query('BEGIN');
  const q=await db.query("SELECT a.*,p.id AS target_id FROM faction_applications a JOIN players p ON p.id=a.player_id WHERE a.id=$1 AND a.status='pending' FOR UPDATE",[id]);
  if(!q.rowCount){await db.query('ROLLBACK');db.release();return res.status(404).json({error:'Gözləyən müraciət tapılmadı.'});}
  const a=q.rows[0],f=FACTIONS[a.faction_key];
  const leader=await db.query("SELECT 1 FROM faction_members WHERE player_id=$1 AND faction_key=$2 AND rank_key IN ('leader','deputy_leader')",[req.player.sub,a.faction_key]);
  if(!hasPermission(actorRole,'admin.reports.manage')&&!leader.rowCount){await db.query('ROLLBACK');return res.status(403).json({error:'Bu fraksiyanın müraciətini idarə edə bilməzsən.'});}
  if(decision==='approve'){
   await db.query('INSERT INTO faction_members(player_id,faction_key,rank_key) VALUES($1,$2,$3) ON CONFLICT(player_id) DO NOTHING',[a.player_id,a.faction_key,'recruit']);
   await db.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1',[a.player_id,f.job]);
  }
  await db.query("UPDATE faction_applications SET status=$2,reviewed_at=NOW(),reviewed_by=$3 WHERE id=$1",[id,decision==='approve'?'approved':'rejected',req.player.sub]);
  await db.query('COMMIT');res.json({ok:true,decision});
 }catch(error){await db.query('ROLLBACK').catch(()=>{});console.error('faction review failed',error.message);res.status(500).json({error:'Müraciətə baxılmadı.'});}finally{db.release();}
});
app.post('/api/factions/leave',requireAuth,async(req,res)=>{
 try{
  const q=await pool.query('DELETE FROM faction_members WHERE player_id=$1 RETURNING faction_key',[req.player.sub]);
  if(!q.rowCount)return res.status(409).json({error:'Heç bir fraksiyanın üzvü deyilsən.'});
  await pool.query("UPDATE player_profiles SET job='İşsiz',task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1",[req.player.sub]);
  res.json({ok:true});
 }catch(error){console.error('faction leave failed',error.message);res.status(500).json({error:'Fraksiyadan çıxmaq mümkün olmadı.'});}
});

app.patch('/api/profile/job', requireAuth, async (req, res) => {
  const job = String(req.body?.job || '');
  if (!JOBS.includes(job)) return res.status(400).json({ error: 'Bu peşə mövcud deyil.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query('UPDATE player_profiles SET job=$2,task_progress=0,mission_step=0,updated_at=NOW() WHERE player_id=$1 RETURNING cash,bank,job,task_progress,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit', [req.player.sub, job]);
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('job update failed', error.message); res.status(500).json({ error: 'Peşə dəyişdirilmədi.' }); }
});
const MISSION_ROUTES={
 'Polis':[{title:'Mərkəzi meydanda patrul et',x:0,z:0},{title:'Polis bölməsinə hesabat ver',x:-20,z:-19},{title:'Şərq küçəsini yoxla',x:20,z:20}],
 'Həkim':[{title:'Xəstəxanadan çağırış al',x:20,z:-19},{title:'Mərkəzi meydanda tibbi yardım göstər',x:0,z:0},{title:'Xəstəxanaya qayıt',x:20,z:-19}],
 'Taksi':[{title:'Mərkəzi meydandan sərnişin götür',x:0,z:0},{title:'Market yaxınlığına sərnişin çatdır',x:-20,z:20},{title:'Mərkəzi meydana qayıt',x:0,z:0}],
 'Market işçisi':[{title:'Marketdən sifarişi götür',x:-20,z:20},{title:'Mərkəzi meydana çatdır',x:0,z:0},{title:'Marketə qayıt',x:-20,z:20}],
 'Mexanik':[{title:'Servisdə sifarişi qəbul et',x:44,z:32},{title:'Yanacaq məntəqəsində texniki baxış et',x:-44,z:32},{title:'Servisə qayıt',x:44,z:32}],
 'Xəbər':[{title:'Xəbər mərkəzindən tapşırıq al',x:-20,z:-19},{title:'Mərkəzi meydanda reportaj hazırla',x:0,z:0},{title:'Xəbər mərkəzinə qayıt',x:-20,z:-19}]
};
app.get('/api/missions/current',requireAuth,async(req,res)=>{
 try{await ensureProfile(req.player.sub);const q=await pool.query('SELECT job,task_progress,mission_step FROM player_profiles WHERE player_id=$1',[req.player.sub]);const row=q.rows[0],route=MISSION_ROUTES[row.job]||[],step=Number(row.mission_step||0)%Math.max(route.length,1);res.json({job:row.job,progress:row.task_progress,mission:route[step]||null,step:step+1,total:route.length});}
 catch(error){console.error('mission load failed',error.message);res.status(500).json({error:'Missiya yüklənmədi.'});}
});
app.post('/api/missions/complete',requireAuth,async(req,res)=>{
 try{await ensureProfile(req.player.sub);const player=onlinePlayer(req.player.sub);if(!player)return res.status(409).json({error:'Missiya üçün oyuna qoşulmalısan.'});
 const q=await pool.query('SELECT job,task_progress,mission_step FROM player_profiles WHERE player_id=$1',[req.player.sub]);const row=q.rows[0],route=MISSION_ROUTES[row.job]||[];if(!route.length)return res.status(400).json({error:'Əvvəl peşə seç.'});
 const step=Number(row.mission_step||0)%route.length,target=route[step];if(!isNearPosition(player,target,8))return res.status(400).json({error:'Missiya nöqtəsinə yaxınlaş və tapşırığı orada tamamla.'});
 const payout=missionPayout(row.task_progress);const u=await pool.query(`UPDATE player_profiles SET cash=cash+$3+CASE WHEN mission_completed_count=9 THEN 500 ELSE 0 END,mission_completed_count=mission_completed_count+1,task_progress=CASE WHEN task_progress=2 THEN 0 ELSE task_progress+1 END,mission_step=(mission_step+1)%$2,last_task_at=NOW(),updated_at=NOW() WHERE player_id=$1 AND (last_task_at IS NULL OR last_task_at<NOW()-INTERVAL '35 seconds') RETURNING cash,bank,job,task_progress,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit,mission_step`,[req.player.sub,route.length,payout]);
 if(!u.rowCount)return res.status(429).json({error:'Növbəti missiya üçün 35 saniyə gözlə.'});const achievement=Number(u.rows[0].mission_completed_count)===10;if(achievement)await pool.query("INSERT INTO player_achievements(player_id,achievement_key) VALUES($1,'first_10_missions') ON CONFLICT DO NOTHING",[req.player.sub]);const reward=payout+(achievement?500:0);const next=Number(u.rows[0].mission_step)%route.length;res.json({profile:profilePayload(u.rows[0]),reward,achievement,mission:route[next],step:next+1,total:route.length});
 }catch(error){console.error('mission completion failed',error.message);res.status(500).json({error:'Missiya tamamlanmadı.'});}
});
app.post('/api/profile/vehicle/buy', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-3500,vehicle='Bakı Sedan',updated_at=NOW()
      WHERE player_id=$1 AND cash>=3500 AND vehicle IS NULL
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,has_license,hair,outfit`, [req.player.sub]);
    if (!r.rowCount) {
      const check = await pool.query('SELECT cash,vehicle FROM player_profiles WHERE player_id=$1', [req.player.sub]);
      return res.status(409).json({ error: check.rows[0].vehicle ? 'Artıq qarajında avtomobil var.' : 'Avtomobil üçün 3,500 ₼ lazımdır.' });
    }
    const online=onlinePlayer(req.player.sub);if(online)online.hasVehicle=true;
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('vehicle purchase failed', error.message); res.status(500).json({ error: 'Avtomobil alınmadı.' }); }
});
app.patch('/api/profile/vehicle/select',requireAuth,async(req,res)=>{
 const selected=String(req.body?.selectedVehicle||'default');if(!['modern','wedge'].includes(selected))return res.status(400).json({error:'Avtomobil seçimi düzgün deyil.'});
 try{await ensureProfile(req.player.sub);const r=await pool.query("UPDATE player_profiles SET selected_vehicle=$2,updated_at=NOW() WHERE player_id=$1 AND vehicle IS NOT NULL RETURNING cash,bank,job,task_progress,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit",[req.player.sub,selected]);if(!r.rowCount)return res.status(409).json({error:'Əvvəl qarajdan avtomobil al.'});const online=onlinePlayer(req.player.sub);if(online)online.vehicleModel=selected;res.json({profile:profilePayload(r.rows[0])});}
 catch(error){console.error('vehicle selection failed',error.message);res.status(500).json({error:'Avtomobil seçimi yadda saxlanmadı.'});}
});
app.post('/api/profile/home/rent', requireAuth, async (req, res) => {
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query(`UPDATE player_profiles SET cash=cash-1200,home='Mərkəz mənzili',updated_at=NOW()
      WHERE player_id=$1 AND cash>=1200 AND home IS NULL
      RETURNING cash,bank,job,task_progress,home,vehicle,fuel,has_license,hair,outfit`, [req.player.sub]);
    if (!r.rowCount) {
      const check = await pool.query('SELECT cash,home FROM player_profiles WHERE player_id=$1', [req.player.sub]);
      return res.status(409).json({ error: check.rows[0].home ? 'Artıq kirayə evin var.' : 'Kirayə üçün 1,200 ₼ lazımdır.' });
    }
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('home rent failed', error.message); res.status(500).json({ error: 'Ev kirayələnmədi.' }); }
});

const RP_PURCHASES = {
  water:{price:1,effects:{thirst:35}}, bread:{price:2,effects:{hunger:25}},
  sandwich:{price:4,effects:{hunger:45}}, cola:{price:2,effects:{thirst:25,energy:6}},
  chocolate:{price:2,effects:{hunger:10,energy:10}}, energy_drink:{price:3,effects:{energy:35,thirst:10}},
  tea:{price:2,effects:{thirst:25,energy:12}}, shekerbura:{price:3,effects:{hunger:20,energy:8}},
  dushbara:{price:8,effects:{hunger:60}}, plov:{price:9,effects:{hunger:75}}, kebab:{price:11,effects:{hunger:80,energy:5}},
  treatment:{price:25,effects:{health:100}}, license:{price:60,effects:{license:true}}
};
app.post('/api/profile/purchase',requireAuth,async(req,res)=>{
 const key=String(req.body?.item||''),item=RP_PURCHASES[key];
 if(!item)return res.status(400).json({error:'Məhsul seçimi düzgün deyil.'});
 try{
  await ensureProfile(req.player.sub);
  const patch=key==='treatment'?{health:100}:key==='license'?{}:item.effects;
  const r=await pool.query(`UPDATE player_profiles SET cash=cash-$2,has_license=has_license OR $4,game_state=COALESCE(game_state,'{}'::jsonb)||$3::jsonb,updated_at=NOW()
   WHERE player_id=$1 AND cash >= $2 RETURNING cash,bank,job,task_progress,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit,mission_completed_count`,[req.player.sub,Math.ceil(item.price*100)/100,JSON.stringify(patch),key==='license']);
  if(!r.rowCount)return res.status(409).json({error:'Nağd balansın bu alış üçün kifayət etmir.'});
  res.json({purchased:true,item:key,price:item.price,effects:item.effects,profile:profilePayload(r.rows[0])});
 }catch(error){console.error('RP purchase failed',error.message);res.status(500).json({error:'Alış serverdə tamamlanmadı.'});}
});
app.get('/api/profile/progress',requireAuth,async(req,res)=>{
 try{
  await ensureProfile(req.player.sub);
  const [p,a]=await Promise.all([
   pool.query('SELECT cash,bank,job,mission_completed_count,daily_streak,game_state FROM player_profiles WHERE player_id=$1',[req.player.sub]),
   pool.query('SELECT achievement_key,unlocked_at FROM player_achievements WHERE player_id=$1 ORDER BY unlocked_at',[req.player.sub])
  ]);
  const row=p.rows[0],state=row.game_state||{};
  res.json({stats:{cash:Number(row.cash),bank:Number(row.bank),job:row.job,missions:Number(row.mission_completed_count||0),dailyStreak:Number(row.daily_streak||0),health:Number(state.health??100),hunger:Number(state.hunger??100),thirst:Number(state.thirst??100),energy:Number(state.energy??100)},achievements:a.rows.map(x=>({key:x.achievement_key,unlockedAt:x.unlocked_at}))});
 }catch(error){console.error('progress failed',error.message);res.status(500).json({error:'Statistika yüklənmədi.'});}
});
app.post('/api/profile/bank', requireAuth, async (req, res) => {
  const amount = Number(req.body?.amount);
  const action = String(req.body?.action || '');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 50000 || !['deposit','withdraw'].includes(action))
    return res.status(400).json({ error: 'Məbləğ 1-50,000 ₼ arası olmalıdır.' });
  try {
    await ensureProfile(req.player.sub);
    const sql = action === 'deposit'
      ? 'UPDATE player_profiles SET cash=cash-$2,bank=bank+$2,updated_at=NOW() WHERE player_id=$1 AND cash >= $2 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,has_license,hair,outfit'
      : 'UPDATE player_profiles SET cash=cash+$2,bank=bank-$2,updated_at=NOW() WHERE player_id=$1 AND bank >= $2 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,has_license,hair,outfit';
    const r = await pool.query(sql, [req.player.sub, amount]);
    if (!r.rowCount) return res.status(409).json({ error: action === 'deposit' ? 'Nağd pulun kifayət etmir.' : 'Bank balansın kifayət etmir.' });
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('bank operation failed', error.message); res.status(500).json({ error: 'Bank əməliyyatı alınmadı.' }); }
});
app.post('/api/profile/fuel/refill',requireAuth,async(req,res)=>{
 const player=onlinePlayer(req.player.sub);if(!player||Math.hypot(player.x+44,player.z-32)>12)return res.status(400).json({error:'Yanacağı doldurmaq üçün serverdə qeydə alınan mövqeyinlə yanacaq məntəqəsinə get.'});
 if(player.driving)return res.status(400).json({error:'Yanacaq doldurmazdan əvvəl avtomobildən düş.'});
 try{await ensureProfile(req.player.sub);const r=await pool.query(`UPDATE player_profiles SET cash=cash-300,fuel=100,updated_at=NOW() WHERE player_id=$1 AND vehicle IS NOT NULL AND cash>=300 AND fuel<100 RETURNING cash,bank,job,task_progress,home,vehicle,selected_vehicle,fuel,has_license,hair,outfit`,[req.player.sub]);if(!r.rowCount)return res.status(409).json({error:'Yanacaq doldurmaq üçün avtomobil, 300 ₼ və boş yanacaq çəni lazımdır.'});player.fuel=100;player.fuelElapsed=0;res.json({profile:profilePayload(r.rows[0])});}
 catch(error){console.error('fuel refill failed',error.message);res.status(500).json({error:'Yanacaq doldurulmadı.'});}
});
// Yanacaq sərfi serverdə WebSocket hərəkətindən hesablanır; client fuel/use endpoint-i yoxdur.
app.patch('/api/profile/appearance', requireAuth, async (req, res) => {
  const hair = ['Qara','Qəhvəyi','Sarışın'].includes(req.body?.hair) ? req.body.hair : null;
  const outfit = ['Şəhər geyimi','Klassik','Sport'].includes(req.body?.outfit) ? req.body.outfit : null;
  if (!hair && !outfit) return res.status(400).json({ error: 'Görünüş seçimi düzgün deyil.' });
  try {
    await ensureProfile(req.player.sub);
    const r = await pool.query('UPDATE player_profiles SET hair=COALESCE($2,hair),outfit=COALESCE($3,outfit),updated_at=NOW() WHERE player_id=$1 RETURNING cash,bank,job,task_progress,home,vehicle,fuel,has_license,hair,outfit', [req.player.sub,hair,outfit]);
    res.json({ profile: profilePayload(r.rows[0]) });
  } catch (error) { console.error('appearance update failed', error.message); res.status(500).json({ error: 'Görünüş yadda saxlanmadı.' }); }
});


app.get('/api/friends', requireAuth, async (req, res) => {
  try {
    const [friends, incoming] = await Promise.all([
      pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id =
        CASE WHEN f.requester_id=$1 THEN f.addressee_id ELSE f.requester_id END
        WHERE (f.requester_id=$1 OR f.addressee_id=$1) AND f.status='accepted' ORDER BY p.username`, [req.player.sub]),
      pool.query(`SELECT p.username FROM player_friends f JOIN players p ON p.id=f.requester_id
        WHERE f.addressee_id=$1 AND f.status='pending' ORDER BY f.created_at DESC`, [req.player.sub])
    ]);
    const online=new Set([...clients.values()].map(p=>p.username.toLowerCase()));
    res.json({friends:friends.rows.map(r=>r.username),incoming:incoming.rows.map(r=>r.username),online:[...online]});
  } catch (error) { console.error('friends list failed', error.message); res.status(500).json({ error: 'Dost siyahısı yüklənmədi.' }); }
});
app.post('/api/friends/request', requireAuth, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username) || username.toLowerCase() === String(req.player.username).toLowerCase())
    return res.status(400).json({ error: 'Düzgün dost istifadəçi adı yazın.' });
  try {
    const target = await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)', [username]);
    if (!target.rowCount) return res.status(404).json({ error: 'Bu oyunçu tapılmadı.' });
    const targetId = String(target.rows[0].id);
    const exists = await pool.query('SELECT status FROM player_friends WHERE (requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1)', [req.player.sub,targetId]);
    if (exists.rowCount) return res.status(409).json({ error: exists.rows[0].status === 'accepted' ? 'Bu oyunçu artıq dostundur.' : 'Dostluq sorğusu artıq mövcuddur.' });
    await pool.query('INSERT INTO player_friends(requester_id,addressee_id) VALUES($1,$2)', [req.player.sub,targetId]);
    res.status(201).json({ ok: true, message: 'Dostluq sorğusu göndərildi.' });
  } catch (error) { console.error('friend request failed', error.message); res.status(500).json({ error: 'Dostluq sorğusu göndərilmədi.' }); }
});
app.post('/api/friends/accept', requireAuth, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  try {
    const r = await pool.query(`UPDATE player_friends f SET status='accepted'
      FROM players p WHERE f.requester_id=p.id AND f.addressee_id=$1 AND lower(p.username)=lower($2)
      AND f.status='pending' RETURNING f.requester_id`, [req.player.sub,username]);
    if (!r.rowCount) return res.status(404).json({ error: 'Gözləyən dostluq sorğusu tapılmadı.' });
    res.json({ ok: true, message: 'Artıq dostsunuz.' });
  } catch (error) { console.error('friend accept failed', error.message); res.status(500).json({ error: 'Sorğu qəbul edilmədi.' }); }
});

const server=createServer(app);
const wss=new WebSocketServer({noServer:true,maxPayload:16*1024});
const clients=new Map(),visiblePlayers=new Map();
const CHAT_MIN_INTERVAL=700,CHAT_FILTER=/\b(fuck|shit|bitch|asshole|bastard|orospu|sik|gotveren|qəhbə)\b/iu;
const VEHICLE_IDS=new Set(['default','bmw1','bmw3']);
function onlinePlayer(id){for(const p of clients.values())if(p.id===String(id))return p;return null;}
function send(ws,data){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(data));}
function broadcast(data,except=null,serverId=null){const raw=JSON.stringify(data);for(const ws of wss.clients){const p=clients.get(ws);if(ws!==except&&ws.readyState===WebSocket.OPEN&&(!serverId||p?.serverId===serverId))ws.send(raw);}}
function nearbyBroadcast(ws,player){
 const raw=JSON.stringify({type:'player_position',player});
 for(const [targetWs,target] of clients){if(targetWs===ws||target.serverId!==player.serverId)continue;const visible=visiblePlayers.get(targetWs)||new Set(),d=Math.hypot(target.x-player.x,target.z-player.z);if(d<=140){send(targetWs,{type:'player_position',player});visible.add(player.username);}else if(visible.has(player.username)){send(targetWs,{type:'player_left',username:player.username});visible.delete(player.username);}visiblePlayers.set(targetWs,visible);}
}
function sendNearby(ws,player){for(const [otherWs,other] of clients)if(otherWs!==ws&&other.serverId===player.serverId&&Math.hypot(other.x-player.x,other.z-player.z)<=140){send(ws,{type:'player_position',player:other});const set=visiblePlayers.get(ws)||new Set();set.add(other.username);visiblePlayers.set(ws,set);}}
const guestWss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const guestRooms = new Map();
const guestClients = new Map();
function guestSend(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function guestBroadcast(room, data, except = null) {
  for (const ws of guestRooms.get(room)?.values() || []) if (ws !== except) guestSend(ws, data);
}
function guestSnapshot(room) {
  return [...(guestRooms.get(room)?.values() || [])].map(p => ({ id:p.id, name:p.name, x:p.x, z:p.z, h:p.h, car:p.car, look:p.look }));
}
guestWss.on('connection', (ws,req) => {
  if (guestClients.size >= 50) { guestSend(ws, { type:'error', message:'Server doludur. Bir az sonra yenidən yoxla.' }); ws.close(1013, 'Server full'); return; }
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'join' && !guestClients.has(ws)) {
      const serverId=String(new URL(req.url,'http://localhost').searchParams.get('server')||'az1').toLowerCase();
      if(!['az1','tr1'].includes(serverId))return guestSend(ws,{type:'error',message:'Server seçimi yanlışdır.'});
      const room = serverId+':'+(String(msg.room || 'baku-1').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'baku-1');
      const look = msg.look && typeof msg.look === 'object' ? {
        skin: Math.max(0,Math.min(3,Number(msg.look.skin)||0)),
        hair: Math.max(0,Math.min(3,Number(msg.look.hair)||0)),
        shirt: /^#[0-9a-f]{6}$/i.test(msg.look.shirt) ? msg.look.shirt : '#1e3a8a',
        pants: /^#[0-9a-f]{6}$/i.test(msg.look.pants) ? msg.look.pants : '#1f2937',
        jacket: !!msg.look.jacket
      } : null;
      const p = { id:randomUUID(), room, name:String(msg.name||'Oyunçu').replace(/[^\p{L}\p{M}\s'-]/gu,'').replace(/\s+/g,' ').trim().slice(0,28)||'Oyunçu', x:0,z:0,h:0,car:false,look,lastUpdate:0,lastChat:0 };
      if (!guestRooms.has(room)) guestRooms.set(room,new Map());
      guestRooms.get(room).set(p.id,p); guestClients.set(ws,p);
      guestSend(ws,{type:'welcome',id:p.id,players:guestSnapshot(room).filter(q=>q.id!==p.id)});
      guestBroadcast(room,{type:'join',player:{id:p.id,name:p.name,x:p.x,z:p.z,h:p.h,car:p.car,look:p.look}},ws);
      return;
    }
    const p=guestClients.get(ws); if(!p)return;
    if(msg.type==='state'){
      const now=Date.now(); if(now-p.lastUpdate<70)return; p.lastUpdate=now;
      const x=Number(msg.x),z=Number(msg.z),h=Number(msg.h);
      if(![x,z,h].every(Number.isFinite)||Math.abs(x)>2000||Math.abs(z)>2000||Math.abs(h)>100)return;
      p.x=x;p.z=z;p.h=h;
      const vehicleId=String(msg.vehicle?.id||'');
      const speed=Number(msg.vehicle?.speed);
      p.car=['modern','wedge'].includes(vehicleId)?{id:vehicleId,x,z,h,speed:Number.isFinite(speed)?Math.max(-12,Math.min(42,speed)):0}:null;
      guestBroadcast(p.room,{type:'state',player:{id:p.id,x,z,h,car:p.car}},ws);
    } else if(msg.type==='voice_signal'){
      const targetId=String(msg.to||''),target=[...guestClients.entries()].find(([,other])=>other.id===targetId);
      if(!target||target[1].room!==p.room||Math.hypot(target[1].x-p.x,target[1].z-p.z)>40)return;
      const signal=msg.signal;if(!signal||!['offer','answer','ice'].includes(signal.type)||JSON.stringify(signal).length>12000)return;
      guestSend(target[0],{type:'voice_signal',from:p.id,signal});
    } else if(msg.type==='chat'){
      const now=Date.now(); if(now-p.lastChat<900)return; p.lastChat=now;
      const text=String(msg.text||'').replace(/[<>]/g,'').trim().slice(0,120);
      if(text)guestBroadcast(p.room,{type:'chat',id:p.id,name:p.name,text});
    }
  });
  ws.on('close',()=>{const p=guestClients.get(ws);if(!p)return;guestRooms.get(p.room)?.delete(p.id);if(guestRooms.get(p.room)?.size===0)guestRooms.delete(p.room);guestClients.delete(ws);guestBroadcast(p.room,{type:'leave',id:p.id});});
  ws.on('error',()=>ws.terminate());
});

server.on('upgrade',(req,socket,head)=>{
 const parsed=new URL(req.url||'/', 'http://localhost');const path=parsed.pathname;
 if(path==='/guest')return guestWss.handleUpgrade(req,socket,head,ws=>guestWss.emit('connection',ws,req));
 if(path!=='/ws')return socket.destroy();
 wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));
});
wss.on('connection',async(ws,req)=>{
 const url=new URL(req.url,'http://localhost');let payload;try{payload=jwt.verify(url.searchParams.get('token')||'',JWT_SECRET,{issuer:'az-life-rp'});if(!['az1','tr1'].includes(payload.serverId)||payload.serverId!==url.searchParams.get('server'))throw new Error('Server mismatch');}catch{ws.close(1008,'Authentication required');return;}
 const q=await serverContext.run({serverId:payload.serverId},()=>pool.query(`SELECT p.username,p.role,p.muted_until,p.banned_until,COALESCE(pp.vehicle IS NOT NULL,false) AS has_vehicle,COALESCE(pp.selected_vehicle,'default') AS selected_vehicle,COALESCE(pp.fuel,100) AS fuel FROM players p LEFT JOIN player_profiles pp ON pp.player_id=p.id WHERE p.id=$1`,[payload.sub])).catch(()=>({rows:[]}));
 if(!q.rows.length){ws.close(1008,'Account unavailable');return;}if(q.rows[0].banned_until&&new Date(q.rows[0].banned_until)>new Date()){ws.close(4003,'Account banned');return;}const row=q.rows[0],player={id:String(payload.sub),username:row.username,x:0,y:0,z:0,yaw:0,driving:false,vehicleModel:row.selected_vehicle,hasVehicle:row.has_vehicle,fuel:Number(row.fuel),fuelElapsed:0,speed:0,role:row.role,mutedUntil:row.muted_until};
 for(const [other,info] of clients)if(info.id===player.id)other.close(4000,'Signed in elsewhere');
 const state={lastChat:0,lastPos:0};player.serverId=payload.serverId;ws.isAlive=true;ws.on('pong',()=>ws.isAlive=true);clients.set(ws,player);visiblePlayers.set(ws,new Set());send(ws,{type:'welcome',player,online:clients.size});sendNearby(ws,player);broadcast({type:'presence',username:player.username,online:[...clients.values()].filter(p=>p.serverId===player.serverId).length},ws,player.serverId);
 ws.on('message',raw=>serverContext.run({serverId:payload.serverId},async()=>{
  let msg;try{msg=JSON.parse(raw.toString());}catch{return send(ws,{type:'error',error:'Invalid JSON'});}
  if(msg.type==='chat'){
   const text=String(msg.text||'').trim().slice(0,500);if(!text)return;const now=Date.now();if(now-state.lastChat<CHAT_MIN_INTERVAL)return send(ws,{type:'error',error:'Çox sürətli yazırsınız.'});state.lastChat=now;
   if(player.mutedUntil&&new Date(player.mutedUntil).getTime()>now)return send(ws,{type:'error',error:'Çatda müvəqqəti susdurulmusan.'});if(CHAT_FILTER.test(text))return send(ws,{type:'error',error:'Mesaj qaydalarına uyğun deyil.'});
   if(text.startsWith('/w ')){const parts=text.slice(3).split(/\s+/),name=parts.shift(),body=parts.join(' ').slice(0,450);if(!name||!body)return send(ws,{type:'error',error:'İstifadə: /w istifadəçi mesaj'});const target=[...clients.entries()].find(([,p])=>p.serverId===player.serverId&&p.username.toLowerCase()===name.toLowerCase());if(!target)return send(ws,{type:'error',error:'Oyunçu onlayn deyil.'});try{await pool.query('INSERT INTO private_messages(sender_id,receiver_id,message) VALUES($1,$2,$3)',[player.id,target[1].id,body]);send(ws,{type:'private_message',from:player.username,text:body});send(target[0],{type:'private_message',from:player.username,text:body});}catch{send(ws,{type:'error',error:'Şəxsi mesaj göndərilmədi.'});}return;}
   if(text.startsWith('/report ')){const parts=text.slice(8).split(/\s+/),name=parts.shift(),reason=parts.join(' ').slice(0,300);if(!name||!reason)return send(ws,{type:'error',error:'İstifadə: /report istifadəçi səbəb'});try{const t=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[name]);if(!t.rowCount)return send(ws,{type:'error',error:'Oyunçu tapılmadı.'});await pool.query('INSERT INTO player_reports(reporter_id,reported_id,reason) VALUES($1,$2,$3)',[player.id,t.rows[0].id,reason]);return send(ws,{type:'system',text:'Şikayət göndərildi.'});}catch{return send(ws,{type:'error',error:'Şikayət göndərilmədi.'});}}
   if(text.startsWith('/')){const parts=text.slice(1).trim().split(/\s+/),command=(parts.shift()||'').toLowerCase(),targetName=parts[0];const actorRole=await getActorRole(player.id);const perms=ADMIN_PERMISSIONS[actorRole]||[];const targetRecord=targetName?(await pool.query('SELECT id,role FROM players WHERE lower(username)=lower($1)',[targetName])).rows[0]:null;if(['mute','kick','freeze','unfreeze','ban','unban'].includes(command)&&targetRecord&&!canModerateRole(actorRole,targetRecord.role))return send(ws,{type:'error',error:'Bu rütbədəki adminə müdaxilə etmək səlahiyyətin yoxdur.'});const allowed=perm=>perms.includes('*')||perms.includes(perm)||perms.includes(perm.split('.').slice(0,2).join('.')+'.*');if(!isAdminRole(actorRole))return send(ws,{type:'error',error:'Admin komandaları yalnız səlahiyyətli adminlər üçündür.'});if(command==='mute'&&allowed('admin.moderation.mute')){const mins=Math.min(1440,Math.max(1,Number(parts[1])||10));try{const r=await pool.query("UPDATE players SET muted_until=NOW()+($2::text||' minutes')::interval WHERE lower(username)=lower($1) RETURNING id,username",[targetName,mins]);if(!r.rowCount)return send(ws,{type:'error',error:'Oyunçu tapılmadı.'});const target=[...clients.entries()].find(([,p])=>p.serverId===player.serverId&&p.username.toLowerCase()===targetName.toLowerCase());if(target)target[1].mutedUntil=new Date(Date.now()+mins*60000).toISOString();await auditAdmin(player.id,r.rows[0].id,'mute',{minutes:mins},player.serverId);return send(ws,{type:'system',text:r.rows[0].username+' susduruldu.'});}catch{return send(ws,{type:'error',error:'Mute əmri uğursuz oldu.'});}}if(command==='ban'&&allowed('admin.moderation.ban')){const days=Math.min(30,Math.max(1,Number(parts[1])||1)),reason=parts.slice(2).join(' ').slice(0,180);const target=await pool.query("UPDATE players SET banned_until=NOW()+($2::text||' days')::interval WHERE lower(username)=lower($1) RETURNING id,username",[targetName,days]);if(!target.rowCount)return send(ws,{type:'error',error:'Oyunçu tapılmadı.'});await auditAdmin(player.id,target.rows[0].id,'ban',{days,reason},player.serverId);for(const [tw,tp] of clients)if(tp.id===String(target.rows[0].id))tw.close(4003,'Banned by administrator');return send(ws,{type:'system',text:target.rows[0].username+' bloklandı.'});}if(command==='unban'&&allowed('admin.moderation.ban')){const target=await pool.query('UPDATE players SET banned_until=NULL WHERE lower(username)=lower($1) RETURNING id,username',[targetName]);if(!target.rowCount)return send(ws,{type:'error',error:'Oyunçu tapılmadı.'});await auditAdmin(player.id,target.rows[0].id,'unban',{},player.serverId);return send(ws,{type:'system',text:target.rows[0].username+' blokdan çıxarıldı.'});}if(command==='help'){return send(ws,{type:'system',text:'Admin: /mute ad dəqiqə · /kick ad · /freeze ad · /unfreeze ad · /ban ad gün səbəb · /unban ad · /announce mesaj'});}if(command==='kick'&&allowed('admin.moderation.kick')){const target=[...clients.entries()].find(([,p])=>p.serverId===player.serverId&&p.username.toLowerCase()===String(targetName||'').toLowerCase());if(!target)return send(ws,{type:'error',error:'Oyunçu onlayn deyil.'});await auditAdmin(player.id,target[1].id,'kick',{},player.serverId);target[0].close(4001,'Kicked by administrator');return send(ws,{type:'system',text:targetName+' serverdən çıxarıldı.'});}if(command==='freeze'&&allowed('admin.moderation.freeze')){const target=[...clients.values()].find(p=>p.serverId===player.serverId&&p.username.toLowerCase()===String(targetName||'').toLowerCase());if(!target)return send(ws,{type:'error',error:'Oyunçu onlayn deyil.'});target.frozen=true;await auditAdmin(player.id,target.id,'freeze',{},player.serverId);return send(ws,{type:'system',text:targetName+' donduruldu.'});}if(command==='unfreeze'&&allowed('admin.moderation.freeze')){const target=[...clients.values()].find(p=>p.serverId===player.serverId&&p.username.toLowerCase()===String(targetName||'').toLowerCase());if(!target)return send(ws,{type:'error',error:'Oyunçu onlayn deyil.'});target.frozen=false;await auditAdmin(player.id,target.id,'unfreeze',{},player.serverId);return send(ws,{type:'system',text:targetName+' azad edildi.'});}if(command==='announce'&&allowed('admin.announce')){const announcement=parts.join(' ').slice(0,300);if(!announcement)return send(ws,{type:'error',error:'İstifadə: /announce mesaj'});broadcast({type:'system',text:'[ADMIN] '+announcement},null,player.serverId);await auditAdmin(player.id,null,'announce',{message:announcement},player.serverId);return;}return send(ws,{type:'error',error:'Naməlum əmr və ya bu əmri icra etmək səlahiyyətin yoxdur.'});}
   try{await pool.query('INSERT INTO chat_messages(player_id,username,message) VALUES($1,$2,$3)',[player.id,player.username,text]);broadcast({type:'chat',username:player.username,text,at:new Date().toISOString()},ws,player.serverId);}catch{send(ws,{type:'error',error:'Mesaj göndərilmədi.'});}
  }else if(msg.type==='position'){
   const p=msg.position||{},v=[p.x,p.y,p.z].map(Number);if(!v.every(Number.isFinite)||Math.abs(v[0])>92||Math.abs(v[2])>92||v[1]<-2||v[1]>10)return send(ws,{type:'position_reset',x:player.x,z:player.z});const now=Date.now();if(player.frozen){send(ws,{type:'position_reset',x:player.x,z:player.z});return;}let speed=0;
   if(state.lastPos){const dt=Math.max(.05,(now-state.lastPos)/1000),max=player.driving?26:10,dist=Math.hypot(v[0]-player.x,v[2]-player.z);if(!isMovementPlausible(player,{x:v[0],z:v[2]},dt,max))return send(ws,{type:'position_reset',x:player.x,z:player.z});speed=dist/dt;}
   state.lastPos=now;[player.x,player.y,player.z]=v;player.driving=Boolean(msg.driving&&player.hasVehicle&&player.fuel>0);player.vehicleModel=VEHICLE_IDS.has(msg.vehicleModel)?msg.vehicleModel:player.vehicleModel;player.speed=Math.min(26,speed);player.yaw=Number.isFinite(Number(msg.yaw))?Number(msg.yaw):0;if(player.fuel<=0){player.driving=false;player.speed=0;send(ws,{type:'fuel_empty'});}nearbyBroadcast(ws,player);
  }else if(msg.type==='emote'){const emote=String(msg.emote||'');if(!['dance','sit','wave'].includes(emote)||player.driving)return;broadcast({type:'player_emote',username:player.username,emote},ws,player.serverId);}
  else if(msg.type==='voice_signal'){const target=[...clients.entries()].find(([,p])=>p.serverId===player.serverId&&p.username===msg.to);if(target)send(target[0],{type:'voice_signal',from:player.username,signal:msg.signal});}
 }));
 ws.on('close',()=>{clients.delete(ws);visiblePlayers.delete(ws);for(const [target,set] of visiblePlayers)if(set.has(player.username)){set.delete(player.username);send(target,{type:'player_left',username:player.username});}broadcast({type:'presence',username:player.username,online:[...clients.values()].filter(p=>p.serverId===player.serverId).length},null,player.serverId);});
 ws.on('error',()=>ws.terminate());
});
const fuelTicker=setInterval(async()=>{for(const [ws,p] of clients){if(!p.driving||p.speed<1||ws.readyState!==WebSocket.OPEN)continue;p.fuelElapsed+=10*Math.min(1,p.speed/8);const units=Math.floor(p.fuelElapsed/90);if(!units)continue;p.fuelElapsed-=units*90;try{const r=await serverContext.run({serverId:p.serverId||'az1'},()=>pool.query('UPDATE player_profiles SET fuel=GREATEST(0,fuel-$2),updated_at=NOW() WHERE player_id=$1 RETURNING fuel',[p.id,units]));p.fuel=Number(r.rows[0]?.fuel??0);send(ws,{type:'fuel_update',fuel:p.fuel});if(!p.fuel){p.driving=false;p.speed=0;send(ws,{type:'fuel_empty'});}}catch(error){console.error('fuel ticker failed',error.message);}}},10000);fuelTicker.unref();
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref();

const FORUM_CATEGORIES = new Set(['general','admin-application','leader-application','player-complaint','admin-complaint','technical']);
const FORUM_STATUSES = new Set(['pending_review','on_consideration','approved','rejected','important','interesting']);
const FORUM_REACTIONS = new Set(['helpful','like']);
const FORUM_LEADER_ROLES = new Set(ORG_ROLES);

async function checkForumSanction(req,res){
 const result=await pool.query('SELECT reason,expires_at FROM forum_sanctions WHERE server_id=$1 AND player_id=$2 AND (expires_at IS NULL OR expires_at>NOW())',[req.serverId,req.player.sub]);
 if(!result.rowCount)return false;
 res.status(403).json({error:'Forumdan yazma və mesaj göndərmə hüququn məhdudlaşdırılıb: '+result.rows[0].reason,expires_at:result.rows[0].expires_at});return true;
}

async function forumActor(req){const role=await getActorRole(req.player.sub);req.player.role=role;return {role,isAdmin:isAdminRole(role),isLeader:FORUM_LEADER_ROLES.has(role)}}
app.get('/api/forum/me',requireAuth,async(req,res)=>{try{res.json(await forumActor(req))}catch(error){console.error('forum role lookup failed',error.message);res.status(500).json({error:'Forum rolu yüklənmədi.'})}});
app.get('/api/forum/topics', async (req,res)=>{
 try {
  const category=String(req.query.category||'').trim();
  const values=[req.serverId];
  let filter='server_id=$1';
  if(category){if(!FORUM_CATEGORIES.has(category))return res.status(400).json({error:'Kateqoriya yanlışdır.'});values.push(category);filter+=' AND category=$2';}
  const result=await pool.query(`SELECT id,server_id,author_name,category,title,body,status,is_locked,target_username,evidence_url,application_type,assigned_to,decision_note,created_at,updated_at FROM forum_topics WHERE ${filter} ORDER BY created_at DESC LIMIT 100`,values);
  res.json({topics:result.rows});
 } catch(error){console.error('forum list failed',error.message);res.status(500).json({error:'Forum mövzuları yüklənmədi.'});}
});
app.post('/api/forum/topics',requireAuth,rateLimit({windowMs:60000,max:8,message:'Çox mövzu açıldı. Bir az gözləyin.'}),async(req,res)=>{
 const category=String(req.body?.category||'').trim(),title=String(req.body?.title||'').trim(),body=String(req.body?.body||'').trim(),target=String(req.body?.target_username||'').trim().slice(0,24),evidence=String(req.body?.evidence_url||'').trim().slice(0,1000),applicationType=String(req.body?.application_type||'').trim().slice(0,32);
 if(!FORUM_CATEGORIES.has(category))return res.status(400).json({error:'Kateqoriya yanlışdır.'});
 if(title.length<5||title.length>120||body.length<10||body.length>5000)return res.status(400).json({error:'Başlıq 5-120, mətn isə 10-5000 simvol olmalıdır.'});
 if(target&&!/^[A-Za-z0-9_]{3,24}$/.test(target))return res.status(400).json({error:'Oyunçu adı yanlışdır.'});
 if(evidence&&!/^https:\/\//i.test(evidence))return res.status(400).json({error:'Sübut üçün HTTPS linki daxil edin.'});
 if(applicationType&&!['admin','leader','lspd','ems','news'].includes(applicationType))return res.status(400).json({error:'Başvuru növü yanlışdır.'});
 try {
  if(await checkForumSanction(req,res))return;
  const result=await pool.query('INSERT INTO forum_topics(server_id,author_id,author_name,category,title,body,target_username,evidence_url,application_type) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,server_id,author_name,category,title,body,status,is_locked,target_username,evidence_url,application_type,created_at',[req.serverId,req.player.sub,req.player.username,category,title,body,target||null,evidence||null,applicationType||null]);
  res.status(201).json({topic:result.rows[0]});
 } catch(error){console.error('forum create failed',error.message);res.status(500).json({error:'Mövzu yaradıla bilmədi.'});}
});
app.patch('/api/forum/topics/:id',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Mövzu ID yanlışdır.'});
 try{const actor=await forumActor(req),found=await pool.query('SELECT id,category,title,body FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);if(!found.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});const topic=found.rows[0],leaderOnly=actor.isLeader&&!actor.isAdmin&&topic.category==='leader-application';if(!actor.isAdmin&&!leaderOnly)return res.status(403).json({error:'Forum idarəetmə səlahiyyətin yoxdur.'});
 const title=req.body?.title===undefined?topic.title:String(req.body.title).trim(),body=req.body?.body===undefined?topic.body:String(req.body.body).trim(),status=req.body?.status===undefined?undefined:String(req.body.status),locked=req.body?.is_locked===undefined?undefined:Boolean(req.body.is_locked);
 if(title.length<5||title.length>120||body.length<10||body.length>5000)return res.status(400).json({error:'Başlıq və mətn uzunluğu yanlışdır.'});if(status!==undefined&&!FORUM_STATUSES.has(status))return res.status(400).json({error:'Mövzu statusu yanlışdır.'});
 const decisionNote=req.body?.decision_note===undefined?null:String(req.body.decision_note).trim().slice(0,1000);
 const result=await pool.query('UPDATE forum_topics SET title=$3,body=$4,status=COALESCE($5,status),is_locked=COALESCE($6,is_locked),decision_note=COALESCE($7,decision_note),decision_at=CASE WHEN $5 IS NOT NULL THEN NOW() ELSE decision_at END,updated_at=NOW(),moderated_by=$8,moderated_at=NOW() WHERE id=$1 AND server_id=$2 RETURNING id,server_id,author_name,category,title,body,status,is_locked,target_username,evidence_url,application_type,assigned_to,decision_note,created_at,updated_at',[id,req.serverId,title,body,status??null,locked??null,decisionNote,req.player.sub]);
 await auditAdmin(req.player.sub,null,'forum_update',{topicId:id,status:status??null,is_locked:locked??null},req.serverId);
 const owner=await pool.query('SELECT author_id FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);
 if(owner.rows[0]&&String(owner.rows[0].author_id)!==String(req.player.sub)&&status)await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,$5,$6)',[req.serverId,owner.rows[0].author_id,req.player.sub,id,'topic_status','Mövzunun statusu yeniləndi: '+status]);
 res.json({topic:result.rows[0]});
 }catch(error){console.error('forum moderation update failed',error.message);res.status(500).json({error:'Konu güncellenemedi.'});}
});
app.delete('/api/forum/topics/:id',requireAuth,rateLimit({windowMs:60000,max:15}),async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Mövzu ID yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Konuları silmek için admin yetkisi gerekir.'});const result=await pool.query('DELETE FROM forum_topics WHERE id=$1 AND server_id=$2 RETURNING id,title',[id,req.serverId]);if(!result.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});await auditAdmin(req.player.sub,null,'forum_delete',{topicId:id,title:result.rows[0].title},req.serverId);res.json({ok:true});
 }catch(error){console.error('forum moderation delete failed',error.message);res.status(500).json({error:'Konu silinemedi.'});}
});
app.get('/api/forum/topics/:id/replies',async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Mövzu ID yanlışdır.'});
 try{const topic=await pool.query('SELECT id FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);if(!topic.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});const result=await pool.query('SELECT id,author_name,body,created_at FROM forum_replies WHERE topic_id=$1 ORDER BY created_at ASC LIMIT 200',[id]);res.json({replies:result.rows});}
 catch(error){console.error('forum replies failed',error.message);res.status(500).json({error:'Cavablar yüklənmədi.'});}
});
app.post('/api/forum/topics/:id/replies',requireAuth,rateLimit({windowMs:60000,max:20}),async(req,res)=>{
 const id=Number(req.params.id),body=String(req.body?.body||'').trim();if(!Number.isSafeInteger(id)||id<1||body.length<1||body.length>3000)return res.status(400).json({error:'Cavab 1-3000 simvol olmalıdır.'});
 try{if(await checkForumSanction(req,res))return;const topic=await pool.query("SELECT id FROM forum_topics WHERE id=$1 AND server_id=$2 AND is_locked=FALSE AND status<>'rejected'",[id,req.serverId]);if(!topic.rowCount)return res.status(404).json({error:'Mövzu tapılmadı və ya bağlanıb.'});const result=await pool.query('INSERT INTO forum_replies(topic_id,author_id,author_name,body) VALUES($1,$2,$3,$4) RETURNING id,author_name,body,created_at',[id,req.player.sub,req.player.username,body]);await pool.query('UPDATE forum_topics SET updated_at=NOW() WHERE id=$1',[id]);
 const owner=await pool.query('SELECT author_id,title FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);
 if(owner.rows[0]&&String(owner.rows[0].author_id)!==String(req.player.sub))await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,$5,$6)',[req.serverId,owner.rows[0].author_id,req.player.sub,id,'new_reply','“'+owner.rows[0].title.slice(0,150)+'” mövzusuna yeni cavab gəldi.']);
 res.status(201).json({reply:result.rows[0]});}
 catch(error){console.error('forum reply failed',error.message);res.status(500).json({error:'Cavab göndərilmədi.'});}
});


app.get('/api/forum/search',async(req,res)=>{
 const q=String(req.query.q||'').trim().slice(0,100),category=String(req.query.category||'').trim();
 if(q.length<2)return res.status(400).json({error:'Axtarış üçün ən azı 2 simvol yazın.'});
 try{const values=[req.serverId,'%'+q+'%'];let filter='server_id=$1 AND (title ILIKE $2 OR body ILIKE $2 OR author_name ILIKE $2)';if(category&&FORUM_CATEGORIES.has(category)){values.push(category);filter+=' AND category=$3';}const result=await pool.query(`SELECT id,server_id,author_name,category,title,body,status,is_locked,created_at,updated_at FROM forum_topics WHERE ${filter} ORDER BY created_at DESC LIMIT 100`,values);res.json({topics:result.rows});}
 catch(error){console.error('forum search failed',error.message);res.status(500).json({error:'Axtarış alınmadı.'});}
});
app.get('/api/forum/notifications',requireAuth,async(req,res)=>{
 try{const result=await pool.query('SELECT id,topic_id,kind,message,is_read,created_at FROM forum_notifications WHERE server_id=$1 AND player_id=$2 ORDER BY created_at DESC LIMIT 50',[req.serverId,req.player.sub]);const unread=await pool.query('SELECT COUNT(*)::int AS count FROM forum_notifications WHERE server_id=$1 AND player_id=$2 AND is_read=FALSE',[req.serverId,req.player.sub]);res.json({notifications:result.rows,unread:unread.rows[0].count});}
 catch(error){console.error('forum notifications failed',error.message);res.status(500).json({error:'Bildirişlər yüklənmədi.'});}
});
app.patch('/api/forum/notifications/read',requireAuth,async(req,res)=>{
 try{await pool.query('UPDATE forum_notifications SET is_read=TRUE WHERE server_id=$1 AND player_id=$2',[req.serverId,req.player.sub]);res.json({ok:true});}
 catch(error){console.error('notification read failed',error.message);res.status(500).json({error:'Bildirişlər yenilənmədi.'});}
});
app.get('/api/forum/topics/:id/reactions',async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Mövzu ID yanlışdır.'});
 try{const topic=await pool.query('SELECT id FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);if(!topic.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});const counts=await pool.query('SELECT reaction,COUNT(*)::int AS count FROM forum_reactions WHERE server_id=$1 AND topic_id=$2 GROUP BY reaction',[req.serverId,id]);const result={helpful:0,like:0};for(const row of counts.rows)result[row.reaction]=row.count;res.json(result);}
 catch(error){console.error('forum reaction counts failed',error.message);res.status(500).json({error:'Reaksiyalar yüklənmədi.'});}
});
app.post('/api/forum/topics/:id/reactions',requireAuth,rateLimit({windowMs:60000,max:40}),async(req,res)=>{
 const id=Number(req.params.id),reaction=String(req.body?.reaction||'helpful');
 if(!Number.isSafeInteger(id)||id<1||!FORUM_REACTIONS.has(reaction))return res.status(400).json({error:'Reaksiya yanlışdır.'});
 try{const topic=await pool.query('SELECT id,author_id FROM forum_topics WHERE id=$1 AND server_id=$2',[id,req.serverId]);if(!topic.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});
 const exists=await pool.query('SELECT id FROM forum_reactions WHERE server_id=$1 AND topic_id=$2 AND player_id=$3 AND reaction=$4',[req.serverId,id,req.player.sub,reaction]);
 if(exists.rowCount)await pool.query('DELETE FROM forum_reactions WHERE id=$1',[exists.rows[0].id]);else{await pool.query('INSERT INTO forum_reactions(server_id,topic_id,player_id,reaction) VALUES($1,$2,$3,$4)',[req.serverId,id,req.player.sub,reaction]);if(String(topic.rows[0].author_id)!==String(req.player.sub))await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,$5,$6)',[req.serverId,topic.rows[0].author_id,req.player.sub,id,'reaction','Mövzuna yeni reaksiya verildi.']);}
 const counts=await pool.query('SELECT reaction,COUNT(*)::int AS count FROM forum_reactions WHERE server_id=$1 AND topic_id=$2 GROUP BY reaction',[req.serverId,id]);const mine=await pool.query('SELECT reaction FROM forum_reactions WHERE server_id=$1 AND topic_id=$2 AND player_id=$3',[req.serverId,id,req.player.sub]);res.json({counts:counts.rows,mine:mine.rows.map(x=>x.reaction)});
 }catch(error){console.error('forum reaction failed',error.message);res.status(500).json({error:'Reaksiya saxlanmadı.'});}
});
app.get('/api/forum/announcements',async(req,res)=>{
 try{const result=await pool.query('SELECT id,author_name,title,body,is_pinned,created_at FROM forum_announcements WHERE server_id=$1 ORDER BY is_pinned DESC,created_at DESC LIMIT 30',[req.serverId]);res.json({announcements:result.rows});}
 catch(error){console.error('announcements failed',error.message);res.status(500).json({error:'Elanlar yüklənmədi.'});}
});
app.post('/api/forum/announcements',requireAuth,rateLimit({windowMs:60000,max:10}),async(req,res)=>{
 const title=String(req.body?.title||'').trim(),body=String(req.body?.body||'').trim(),pinned=Boolean(req.body?.is_pinned);
 if(title.length<5||title.length>120||body.length<10||body.length>3000)return res.status(400).json({error:'Elan başlığı və mətni yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Elan yayımlamaq üçün admin səlahiyyəti lazımdır.'});const result=await pool.query('INSERT INTO forum_announcements(server_id,author_id,author_name,title,body,is_pinned) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,author_name,title,body,is_pinned,created_at',[req.serverId,req.player.sub,req.player.username,title,body,pinned]);res.status(201).json({announcement:result.rows[0]});}
 catch(error){console.error('announcement create failed',error.message);res.status(500).json({error:'Elan yayımlanmadı.'});}
});


app.get('/api/forum/staff/overview',requireAuth,async(req,res)=>{
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Staff panel üçün admin səlahiyyəti lazımdır.'});
 const [staff,queue,stats]=await Promise.all([
 pool.query("SELECT id,username,role FROM players WHERE role<>'player' ORDER BY role,username"),
 pool.query("SELECT id,author_name,category,title,status,is_locked,target_username,evidence_url,application_type,assigned_to,decision_note,created_at FROM forum_topics WHERE server_id=$1 AND status IN ('pending_review','on_consideration') ORDER BY created_at ASC LIMIT 100",[req.serverId]),
 pool.query('SELECT category,status,COUNT(*)::int AS count FROM forum_topics WHERE server_id=$1 GROUP BY category,status',[req.serverId])
 ]);
 res.json({staff:staff.rows,queue:queue.rows,stats:stats.rows,server:req.serverId});
 }catch(error){console.error('staff overview failed',error.message);res.status(500).json({error:'Staff paneli yüklənmədi.'});}
});
app.patch('/api/forum/topics/:id/assign',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const id=Number(req.params.id),assignee=Number(req.body?.assigned_to);
 if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(assignee)||assignee<1)return res.status(400).json({error:'Təyinat məlumatı yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Yalnız adminlər mövzu təyin edə bilər.'});
 const target=await pool.query("SELECT id,username,role FROM players WHERE id=$1 AND role<>'player'",[assignee]);if(!target.rowCount)return res.status(404).json({error:'Staff hesabı tapılmadı.'});
 const result=await pool.query('UPDATE forum_topics SET assigned_to=$3,updated_at=NOW() WHERE id=$1 AND server_id=$2 RETURNING id,assigned_to',[id,req.serverId,assignee]);if(!result.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});
 await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,$5,$6)',[req.serverId,assignee,req.player.sub,id,'case_assigned','Sənə yeni forum işi təyin edildi.']);res.json({ok:true,assignee:target.rows[0]});
 }catch(error){console.error('forum assignment failed',error.message);res.status(500).json({error:'Mövzu təyin edilmədi.'});}
});


app.get('/api/forum/users/:username',async(req,res)=>{
 const name=String(req.params.username||'').trim();if(!/^[A-Za-z0-9_]{3,24}$/.test(name))return res.status(400).json({error:'İstifadəçi adı yanlışdır.'});
 try{const result=await pool.query(`SELECT p.id,p.username,p.role,p.created_at,(SELECT faction_key FROM faction_members fm WHERE fm.player_id=p.id LIMIT 1) AS faction,(SELECT COUNT(*)::int FROM forum_topics ft WHERE ft.server_id=$2 AND ft.author_id=p.id) AS topics,(SELECT COUNT(*)::int FROM forum_replies fr JOIN forum_topics ft ON ft.id=fr.topic_id WHERE ft.server_id=$2 AND fr.author_id=p.id) AS replies,(SELECT COUNT(*)::int FROM forum_reactions rx WHERE rx.server_id=$2 AND rx.topic_id IN (SELECT id FROM forum_topics WHERE author_id=p.id)) AS reactions,(SELECT COALESCE(json_agg(json_build_object('key',badge_key,'label',label) ORDER BY created_at DESC),'[]'::json) FROM forum_badges fb WHERE fb.server_id=$2 AND fb.player_id=p.id) AS badges FROM players p WHERE lower(p.username)=lower($1) LIMIT 1`,[name,req.serverId]);if(!result.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});res.json({profile:result.rows[0]});}
 catch(error){console.error('forum profile failed',error.message);res.status(500).json({error:'Profil yüklənmədi.'});}
});
app.get('/api/forum/messages',requireAuth,async(req,res)=>{
 const name=String(req.query.with||'').trim();if(!/^[A-Za-z0-9_]{3,24}$/.test(name))return res.status(400).json({error:'Mesajlaşmaq üçün oyunçu seçin.'});
 try{const target=await pool.query('SELECT id,username FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});const id=target.rows[0].id;
 const messages=await pool.query(`SELECT m.id,m.sender_id,m.receiver_id,m.message,m.created_at,s.username AS sender_name,r.username AS receiver_name FROM private_messages m JOIN players s ON s.id=m.sender_id JOIN players r ON r.id=m.receiver_id WHERE (m.sender_id=$1 AND m.receiver_id=$2) OR (m.sender_id=$2 AND m.receiver_id=$1) ORDER BY m.created_at DESC LIMIT 100`,[req.player.sub,id]);res.json({with:target.rows[0].username,messages:messages.rows.reverse()});}
 catch(error){console.error('forum messages load failed',error.message);res.status(500).json({error:'Mesajlar yüklənmədi.'});}
});
app.post('/api/forum/messages',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const name=String(req.body?.to||'').trim(),message=String(req.body?.message||'').trim();if(!/^[A-Za-z0-9_]{3,24}$/.test(name)||message.length<1||message.length>500)return res.status(400).json({error:'Mesaj məlumatı yanlışdır.'});
 try{const target=await pool.query('SELECT id,username FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});if(String(target.rows[0].id)===String(req.player.sub))return res.status(400).json({error:'Özünə mesaj göndərə bilməzsən.'});
 if(await checkForumSanction(req,res))return;
 const blocked=await pool.query('SELECT 1 FROM forum_user_blocks WHERE server_id=$1 AND ((blocker_id=$2 AND blocked_id=$3) OR (blocker_id=$3 AND blocked_id=$2))',[req.serverId,req.player.sub,target.rows[0].id]);if(blocked.rowCount)return res.status(403).json({error:'Bu istifadəçi ilə mesajlaşma bloklanıb.'});
 const result=await pool.query('INSERT INTO private_messages(sender_id,receiver_id,message) VALUES($1,$2,$3) RETURNING id,sender_id,receiver_id,message,created_at',[req.player.sub,target.rows[0].id,message]);
 await pool.query('INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,NULL,$4,$5)',[req.serverId,target.rows[0].id,req.player.sub,'private_message','Sənə '+req.player.username+' tərəfindən yeni şəxsi mesaj gəldi.']);res.status(201).json({message:result.rows[0]});
 }catch(error){console.error('forum message send failed',error.message);res.status(500).json({error:'Mesaj göndərilmədi.'});}
});


app.get('/api/forum/events',async(req,res)=>{
 try{const result=await pool.query(`SELECT e.id,e.title,e.description,e.starts_at,e.location,e.created_at,COUNT(r.player_id)::int AS attendees,BOOL_OR(r.player_id=$2) AS attending FROM forum_events e LEFT JOIN forum_event_rsvps r ON r.event_id=e.id AND r.server_id=e.server_id WHERE e.server_id=$1 GROUP BY e.id ORDER BY e.starts_at ASC LIMIT 50`,[req.serverId,req.player?.sub||null]);res.json({events:result.rows});}
 catch(error){console.error('forum events failed',error.message);res.status(500).json({error:'Tədbirlər yüklənmədi.'});}
});
app.post('/api/forum/events',requireAuth,rateLimit({windowMs:60000,max:10}),async(req,res)=>{
 const title=String(req.body?.title||'').trim(),description=String(req.body?.description||'').trim(),location=String(req.body?.location||'Server').trim().slice(0,120),startsAt=new Date(req.body?.starts_at);
 if(title.length<5||title.length>120||description.length<10||description.length>3000||!Number.isFinite(startsAt.getTime()))return res.status(400).json({error:'Tədbir məlumatları yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Tədbir yaratmaq üçün admin səlahiyyəti lazımdır.'});const result=await pool.query('INSERT INTO forum_events(server_id,title,description,starts_at,location,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[req.serverId,title,description,startsAt.toISOString(),location,req.player.sub]);res.status(201).json({event:result.rows[0]});}
 catch(error){console.error('event create failed',error.message);res.status(500).json({error:'Tədbir yaradılmadı.'});}
});
app.post('/api/forum/events/:id/rsvp',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Tədbir ID yanlışdır.'});
 try{const exists=await pool.query('SELECT id FROM forum_events WHERE id=$1 AND server_id=$2',[id,req.serverId]);if(!exists.rowCount)return res.status(404).json({error:'Tədbir tapılmadı.'});const prior=await pool.query('SELECT 1 FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2',[id,req.player.sub]);if(prior.rowCount)await pool.query('DELETE FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2',[id,req.player.sub]);else await pool.query('INSERT INTO forum_event_rsvps(event_id,server_id,player_id) VALUES($1,$2,$3)',[id,req.serverId,req.player.sub]);res.json({attending:!prior.rowCount});}
 catch(error){console.error('event rsvp failed',error.message);res.status(500).json({error:'Qeydiyyat dəyişdirilmədi.'});}
});
app.get('/api/forum/stats',async(req,res)=>{
 try{const [players,topics,events]=await Promise.all([pool.query('SELECT COUNT(*)::int AS count FROM players'),pool.query('SELECT COUNT(*)::int AS count FROM forum_topics WHERE server_id=$1',[req.serverId]),pool.query('SELECT COUNT(*)::int AS count FROM forum_events WHERE server_id=$1 AND starts_at>=NOW()',[req.serverId])]);res.json({server:req.serverId,online:[...clients.values()].filter(p=>p.serverId===req.serverId).length,players:players.rows[0].count,topics:topics.rows[0].count,upcomingEvents:events.rows[0].count});}
 catch(error){console.error('forum stats failed',error.message);res.status(500).json({error:'Statistika yüklənmədi.'});}
});
app.post('/api/forum/users/:username/badges',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const name=String(req.params.username||''),key=String(req.body?.badge_key||''),label=String(req.body?.label||'').trim().slice(0,48);
 if(!/^[A-Za-z0-9_]{3,24}$/.test(name)||!['vip','premium','helper','veteran','event_winner','verified'].includes(key)||label.length<2)return res.status(400).json({error:'Badge məlumatları yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Badge vermək üçün admin səlahiyyəti lazımdır.'});const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});await pool.query('INSERT INTO forum_badges(server_id,player_id,badge_key,label,assigned_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(server_id,player_id,badge_key) DO UPDATE SET label=EXCLUDED.label,assigned_by=EXCLUDED.assigned_by',[req.serverId,target.rows[0].id,key,label,req.player.sub]);res.json({ok:true});}
 catch(error){console.error('badge assign failed',error.message);res.status(500).json({error:'Badge verilmədi.'});}
});


app.post('/api/forum/reports',requireAuth,rateLimit({windowMs:60000,max:8}),async(req,res)=>{
 const topicId=req.body?.topic_id?Number(req.body.topic_id):null,name=String(req.body?.username||'').trim(),reason=String(req.body?.reason||'').trim(),evidence=String(req.body?.evidence_url||'').trim();
 if(reason.length<10||reason.length>1000||evidence&&!/^https:\/\//i.test(evidence))return res.status(400).json({error:'Şikayət mətni və sübut linki yanlışdır.'});
 try{let targetId=null;if(name){const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Şikayət edilən oyunçu tapılmadı.'});targetId=target.rows[0].id;}if(topicId){const topic=await pool.query('SELECT id FROM forum_topics WHERE id=$1 AND server_id=$2',[topicId,req.serverId]);if(!topic.rowCount)return res.status(404).json({error:'Mövzu tapılmadı.'});}
 const result=await pool.query('INSERT INTO forum_reports(server_id,reporter_id,reported_player_id,topic_id,reason,evidence_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status,created_at',[req.serverId,req.player.sub,targetId,topicId,reason,evidence||null]);res.status(201).json({report:result.rows[0]});
 }catch(error){console.error('forum report failed',error.message);res.status(500).json({error:'Şikayət göndərilmədi.'});}
});
app.get('/api/forum/reports',requireAuth,async(req,res)=>{
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Şikayətləri yalnız adminlər görə bilər.'});const result=await pool.query(`SELECT r.id,r.reason,r.evidence_url,r.status,r.resolution_note,r.created_at,p.username AS reporter,t.title AS topic,reported.username AS reported_player,assigned.username AS assigned_admin FROM forum_reports r JOIN players p ON p.id=r.reporter_id LEFT JOIN forum_topics t ON t.id=r.topic_id LEFT JOIN players reported ON reported.id=r.reported_player_id LEFT JOIN players assigned ON assigned.id=r.assigned_to WHERE r.server_id=$1 ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'in_review' THEN 1 ELSE 2 END,r.created_at DESC LIMIT 100`,[req.serverId]);res.json({reports:result.rows});}
 catch(error){console.error('forum report queue failed',error.message);res.status(500).json({error:'Şikayət siyahısı yüklənmədi.'});}
});
app.patch('/api/forum/reports/:id',requireAuth,rateLimit({windowMs:60000,max:30}),async(req,res)=>{
 const id=Number(req.params.id),status=String(req.body?.status||''),note=String(req.body?.resolution_note||'').trim().slice(0,1000);
 if(!Number.isSafeInteger(id)||id<1||!['open','in_review','resolved','rejected'].includes(status))return res.status(400).json({error:'Şikayət statusu yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Şikayət idarəetmə səlahiyyəti yoxdur.'});const result=await pool.query("UPDATE forum_reports SET status=$3,resolution_note=$4,resolved_at=CASE WHEN $3 IN ('resolved','rejected') THEN NOW() ELSE NULL END,assigned_to=$5 WHERE id=$1 AND server_id=$2 RETURNING id,status",[id,req.serverId,status,note||null,req.player.sub]);if(!result.rowCount)return res.status(404).json({error:'Şikayət tapılmadı.'});await auditAdmin(req.player.sub,null,'forum_report',{reportId:id,status},req.serverId);res.json({report:result.rows[0]});}
 catch(error){console.error('forum report update failed',error.message);res.status(500).json({error:'Şikayət yenilənmədi.'});}
});
app.get('/api/forum/users/:username/block',requireAuth,async(req,res)=>{
 const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[req.params.username]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});const result=await pool.query('SELECT 1 FROM forum_user_blocks WHERE server_id=$1 AND blocker_id=$2 AND blocked_id=$3',[req.serverId,req.player.sub,target.rows[0].id]);res.json({blocked:!!result.rowCount});
});
app.post('/api/forum/users/:username/block',requireAuth,rateLimit({windowMs:60000,max:20}),async(req,res)=>{
 const name=String(req.params.username||'');try{const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});if(String(target.rows[0].id)===String(req.player.sub))return res.status(400).json({error:'Özünü bloklaya bilməzsən.'});await pool.query('INSERT INTO forum_user_blocks(server_id,blocker_id,blocked_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[req.serverId,req.player.sub,target.rows[0].id]);res.json({blocked:true});}
 catch(error){console.error('forum block failed',error.message);res.status(500).json({error:'Oyunçu bloklanmadı.'});}
});
app.delete('/api/forum/users/:username/block',requireAuth,async(req,res)=>{
 try{const result=await pool.query('DELETE FROM forum_user_blocks b USING players p WHERE b.server_id=$1 AND b.blocker_id=$2 AND b.blocked_id=p.id AND lower(p.username)=lower($3)',[req.serverId,req.player.sub,req.params.username]);res.json({blocked:false,removed:result.rowCount});}
 catch(error){console.error('forum unblock failed',error.message);res.status(500).json({error:'Blok götürülmədi.'});}
});


app.post('/api/forum/users/:username/sanctions',requireAuth,rateLimit({windowMs:60000,max:20}),async(req,res)=>{
 const name=String(req.params.username||''),reason=String(req.body?.reason||'').trim().slice(0,500),hours=req.body?.hours===null?null:Number(req.body?.hours);
 if(reason.length<5||(hours!==null&&(!Number.isFinite(hours)||hours<1||hours>8760)))return res.status(400).json({error:'Məhdudiyyət müddəti və səbəbi yanlışdır.'});
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Forum məhdudiyyəti tətbiq etmək üçün admin səlahiyyəti lazımdır.'});const target=await pool.query('SELECT id FROM players WHERE lower(username)=lower($1)',[name]);if(!target.rowCount)return res.status(404).json({error:'Oyunçu tapılmadı.'});if(String(target.rows[0].id)===String(req.player.sub))return res.status(400).json({error:'Öz hesabına məhdudiyyət tətbiq edə bilməzsən.'});const expires=hours===null?null:new Date(Date.now()+hours*3600000).toISOString();await pool.query('INSERT INTO forum_sanctions(server_id,player_id,reason,created_by,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(server_id,player_id) DO UPDATE SET reason=EXCLUDED.reason,created_by=EXCLUDED.created_by,created_at=NOW(),expires_at=EXCLUDED.expires_at',[req.serverId,target.rows[0].id,reason,req.player.sub,expires]);await auditAdmin(req.player.sub,target.rows[0].id,'forum_sanction',{reason,hours},req.serverId);res.json({ok:true,expires_at:expires});}
 catch(error){console.error('forum sanction failed',error.message);res.status(500).json({error:'Forum məhdudiyyəti tətbiq edilmədi.'});}
});
app.delete('/api/forum/users/:username/sanctions',requireAuth,async(req,res)=>{
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Forum məhdudiyyətini yalnız admin götürə bilər.'});const result=await pool.query('DELETE FROM forum_sanctions s USING players p WHERE s.server_id=$1 AND s.player_id=p.id AND lower(p.username)=lower($2) RETURNING s.player_id',[req.serverId,req.params.username]);if(!result.rowCount)return res.status(404).json({error:'Aktiv forum məhdudiyyəti tapılmadı.'});await auditAdmin(req.player.sub,result.rows[0].player_id,'forum_unsanction',{},req.serverId);res.json({ok:true});}
 catch(error){console.error('forum unsanction failed',error.message);res.status(500).json({error:'Məhdudiyyət götürülmədi.'});}
});
app.get('/api/forum/staff/audit',requireAuth,async(req,res)=>{
 try{const actor=await forumActor(req);if(!actor.isAdmin)return res.status(403).json({error:'Audit tarixçəsini yalnız adminlər görə bilər.'});const result=await pool.query('SELECT l.id,l.action,l.details,l.created_at,a.username AS actor,t.username AS target FROM admin_action_logs l LEFT JOIN players a ON a.id=l.actor_id LEFT JOIN players t ON t.id=l.target_id WHERE l.server_id=$1 AND l.action LIKE $2 ORDER BY l.created_at DESC LIMIT 100',[req.serverId,'forum_%']);res.json({entries:result.rows});}
 catch(error){console.error('forum audit failed',error.message);res.status(500).json({error:'Audit tarixçəsi yüklənmədi.'});}
});

server.listen(PORT, '0.0.0.0', () => console.log(`AZ Life RP server listening on ${PORT}`));

async function shutdown(signal) {
  console.log(`${signal} received, shutting down...`);
  clearInterval(heartbeat);
  for (const ws of wss.clients) ws.close(1001, 'Server restarting');
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', error => console.error('unhandledRejection', error?.message || error));
