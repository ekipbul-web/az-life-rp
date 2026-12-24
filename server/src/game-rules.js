// Saf (yan təsirsiz) oyun qaydaları: test edilə bilər, həm REST, həm də realtime qatı istifadə edir.

export const MAP_BOUNDS = { minX: -140, maxX: 140, minZ: -152, maxZ: 140 };

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

export function isMovementPlausible(previous, next, elapsedSeconds, maxSpeed) {
  if (!previous || !next || ![previous.x, previous.z, next.x, next.z, elapsedSeconds, maxSpeed].every(Number.isFinite)) return false;
  if (elapsedSeconds <= 0 || maxSpeed <= 0) return false;
  return Math.hypot(next.x - previous.x, next.z - previous.z) / elapsedSeconds <= maxSpeed;
}
export function isNearPosition(position, target, radius) {
  return Boolean(position && target && [position.x, position.z, target.x, target.z, radius].every(Number.isFinite) &&
    radius >= 0 && Math.hypot(position.x - target.x, position.z - target.z) <= radius);
}
export function isInsideMap(x, z) {
  return Number.isFinite(x) && Number.isFinite(z) && x >= MAP_BOUNDS.minX && x <= MAP_BOUNDS.maxX && z >= MAP_BOUNDS.minZ && z <= MAP_BOUNDS.maxZ;
}

// ---------- xəritə nöqtələri (src/world.js içindəki LOTS ilə eyni koordinatlar) ----------
export const POIS = {
  cayxana: { x: -94, z: -106, r: 6 },
  market: { x: -94, z: -28, r: 6 },
  civic: { x: -16, z: -28, r: 6 },
  bank: { x: 16, z: -28, r: 6 },
  hospital: { x: -16, z: 28, r: 8 },
  gas: { x: 62, z: -12.8, r: 10 },
  taxi: { x: 94, z: 28, r: 8 },
  courier: { x: -16, z: 50, r: 8 },
  home: { x: -62, z: 50, r: 6 },
  dealer: { x: 78, z: -106, r: 10 },
  police: { x: 62, z: 50, r: 18 },
  news: { x: 94, z: 50, r: 8 },
  tower: { x: 0, z: -60.5, r: 6 }
};

/** Fraksiyanın baza nöqtəsi (növbəyə başlamaq üçün oraya getmək lazımdır). */
export const FACTION_BASE = { police: 'police', ems: 'hospital', news: 'news' };
export const UNIFORM_FACTIONS = Object.keys(FACTION_BASE);

export const FACTIONS = {
  police: { name: 'LSPD · Bakı Polisi', job: 'Polis', icon: '🚔', description: 'Şəhər patrulu və ictimai təhlükəsizlik.' },
  ems: { name: 'EMS / Təcili yardım', job: 'Həkim', icon: '🚑', description: 'Tibbi yardım və xəstəxana çağırışları.' },
  mechanic: { name: 'Mexaniklər', job: 'Mexanik', icon: '🔧', description: 'Avtomobil texniki xidməti (/offer repair).' },
  taxi: { name: 'Taksi xidməti', job: 'Taksi', icon: '🚕', description: 'Sərnişin daşıma və şəhər xidməti.' },
  courier: { name: 'Kuryer xidməti', job: 'Kuryer', icon: '📦', description: 'Şəhər daxili çatdırılma.' },
  news: { name: 'News · Media', job: 'Xəbər', icon: '📰', description: 'Xəbərlər, reportajlar və media.' }
};
export const FACTION_JOBS = Object.fromEntries(Object.entries(FACTIONS).map(([k, v]) => [k, v.job]));
export const JOB_NAMES = ['İşsiz', ...new Set(Object.values(FACTION_JOBS))];

// ---------- missiyalar ----------
// Hər peşə üçün ardıcıl addımlar (3-lük silsilələr). Koordinatlar real POI-lərə və səkilərə uyğundur.
export const MISSION_ROUTES = {
  Polis: [
    { title: 'Qız Qalası meydanında patrul et', x: 0, z: -49 },
    { title: 'Nərimanov prospektini yoxla', x: 39, z: 0 },
    { title: 'Polis bölməsinə hesabat ver', x: POIS.police.x, z: POIS.police.z },
    { title: 'Dənizkənarı Bulvarda patrul et', x: 0, z: -128 },
    { title: 'Azadlıq prospektində yol nəzarəti', x: -39, z: 39 },
    { title: 'Polis bölməsinə qayıt', x: POIS.police.x, z: POIS.police.z },
    { title: 'Nizami küçəsində yol hərəkətinə nəzarət et', x: -39, z: -39 },
    { title: 'Avtosalon ətrafını yoxla', x: 39, z: -117 },
    { title: 'Polis bölməsinə hesabat ver', x: 62, z: 50 }
  ],
  Həkim: [
    { title: 'Təcili yardım çağırışını qəbul et', x: POIS.hospital.x, z: POIS.hospital.z },
    { title: 'Mərkəzi meydanda xəstəyə yardım göstər', x: 0, z: -49 },
    { title: 'Xəstəni xəstəxanaya çatdır', x: POIS.hospital.x, z: POIS.hospital.z },
    { title: 'Çağırışı qəbul et', x: POIS.hospital.x, z: POIS.hospital.z },
    { title: 'Bulvarda huşunu itirən şəxsə yardım et', x: 40, z: -128 },
    { title: 'Xəstəni xəstəxanaya çatdır', x: POIS.hospital.x, z: POIS.hospital.z },
    { title: 'Avtosalon yaxınlığında çağırışa get', x: 39, z: -117 },
    { title: 'Marketin qarşısında ilk yardım göstər', x: -94, z: -28 },
    { title: 'Xəstəxanaya qayıt', x: -16, z: 28 }
  ],
  Xəbər: [
    { title: 'Kanaldan tapşırıq al', x: POIS.news.x, z: POIS.news.z },
    { title: 'Qız Qalası önündə reportaj çək', x: 0, z: -49 },
    { title: 'Studiyaya materialı çatdır', x: POIS.news.x, z: POIS.news.z },
    { title: 'Tapşırıq al', x: POIS.news.x, z: POIS.news.z },
    { title: 'Bulvarda canlı yayım hazırla', x: -40, z: -128 },
    { title: 'Studiyaya qayıt', x: POIS.news.x, z: POIS.news.z },
    { title: 'Bankın qarşısından reportaj hazırla', x: 16, z: -28 },
    { title: 'Polis bölməsindən müsahibə al', x: 62, z: 50 },
    { title: 'Studiyaya qayıt', x: 94, z: 50 }
  ]
};
export const MISSION_RADIUS = 10;
export const MISSION_COOLDOWN_SECONDS = 35;
/** Ani sıçrayış (teleport) edən oyunçu bu müddət ərzində gəlir/duty əməliyyatı apara bilməz. */
export const TELEPORT_PENALTY_MS = 30_000;

export function missionPayout(progress) {
  return 100 + (Number(progress) === 2 ? 150 : 0);
}
export function missionForStep(job, step) {
  const route = MISSION_ROUTES[job];
  if (!route?.length) return null;
  const index = (((Math.trunc(Number(step)) || 0) % route.length) + route.length) % route.length;
  return { mission: route[index], index, total: route.length };
}

// ---------- iş gəlirləri (taksi / kuryer) ----------
export const JOB_RULES = {
  taxi: { minDistance: 100, maxDistance: 320, cooldown: 20, fare: (d) => Math.round(7 + d * 0.11), dailyCap: 4000 },
  route: { minDistance: 50, maxDistance: 120, cooldown: 4, fare: (d) => Math.round(10 + d * 0.15), dailyCap: 3000 },
  courier: { minDistance: 8, maxDistance: 300, cooldown: 8, fare: (d) => Math.round(12 + d * 0.17), dailyCap: 3000 }
};
export function jobFare(kind, from, to) {
  const rule = JOB_RULES[kind];
  if (!rule || !from || !to) return null;
  const distance = Math.hypot(num(from.x, NaN) - num(to.x, NaN), num(from.z, NaN) - num(to.z, NaN));
  if (!Number.isFinite(distance) || distance < rule.minDistance || distance > rule.maxDistance) return null;
  return { distance, fare: rule.fare(distance) };
}

// ---------- avtomobillər ----------
export const VEHICLES = {
  modern: { name: 'Modern Sedan', price: 3500 },
  wedge: { name: 'Klassik Coupe', price: 2800 }
};
export const FUEL_PRICE_PER_PERCENT = 3; // 100% = 300 ₼
export const FUEL_PERCENT_PER_METER = 0.0063; // ≈ 16 km / tam çən
export function refillCost(currentFuel) {
  return Math.ceil((100 - clamp(num(currentFuel, 100), 0, 100)) * FUEL_PRICE_PER_PERCENT);
}

// ---------- alışlar ----------
export const RP_PURCHASES = {
  water: { price: 1, effects: { thirst: 35 } }, bread: { price: 2, effects: { hunger: 25 } },
  sandwich: { price: 4, effects: { hunger: 45 } }, cola: { price: 2, effects: { thirst: 25, energy: 6 } },
  chocolate: { price: 2, effects: { hunger: 10, energy: 10 } }, energy_drink: { price: 3, effects: { energy: 35, thirst: 10 } },
  tea: { price: 2, effects: { thirst: 25, energy: 12 } }, shekerbura: { price: 3, effects: { hunger: 20, energy: 8 } },
  dushbara: { price: 8, effects: { hunger: 60 } }, plov: { price: 9, effects: { hunger: 75 } }, kebab: { price: 11, effects: { hunger: 80, energy: 5 } },
  apple: { price: 1, effects: { hunger: 12, thirst: 8 } }, ayran: { price: 2, effects: { thirst: 40 } }, qutab: { price: 4, effects: { hunger: 40 } },
  treatment: { price: 25, effects: { health: 100 } }, license: { price: 60, effects: {} }
};
export const RESPAWN_FEE = 40;

// ---------- görünüş (look) ----------
export const GENDERS = ['male', 'female'];
export const HAIR_STYLES = ['short', 'ponytail', 'bob', 'long', 'bun'];
const HEX = /^#[0-9a-f]{6}$/i;
export function sanitizeLook(raw, { uniform = null } = {}) {
  const look = raw && typeof raw === 'object' ? raw : {};
  const gender = GENDERS.includes(look.gender) ? look.gender : 'male';
  const style = HAIR_STYLES.includes(look.hairStyle) ? look.hairStyle : (gender === 'female' ? 'long' : 'short');
  return {
    gender,
    skin: clamp(Math.trunc(num(look.skin)), 0, 3),
    hair: clamp(Math.trunc(num(look.hair)), 0, 3),
    hairStyle: gender === 'male' ? 'short' : (style === 'short' ? 'long' : style),
    shirt: HEX.test(look.shirt) ? look.shirt : '#1e3a8a',
    pants: HEX.test(look.pants) ? look.pants : '#1f2937',
    jacket: Boolean(look.jacket),
    hat: ['cap', 'beanie', 'fedora'].includes(look.hat) ? look.hat : 'none',
    glasses: ['sun', 'clear'].includes(look.glasses) ? look.glasses : 'none',
    beard: Boolean(look.beard),
    shoes: HEX.test(look.shoes) ? look.shoes : '#15151a',
    // Üniforma YALNIZ serverdən gəlir: istifadəçi özü polis/EMS geyimi iddia edə bilməz.
    uniform: UNIFORM_FACTIONS.includes(uniform) ? uniform : null
  };
}
export function sanitizePersonName(value) {
  return String(value ?? '').replace(/[^\p{L}\p{M}\s'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}
export function sanitizeChatText(value, max = 120) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
export const CHAT_FILTER = /(?<![\p{L}\p{N}])(fuck|shit|bitch|asshole|bastard|orospu|sik|gotveren|qəhbə)(?![\p{L}\p{N}])/iu;

// ---------- rütbələr ----------
export const ADMIN_RANKS = [
  'Project Management', 'Curator of the Project', 'Deputy Curator of the Project', 'Technical Administrator',
  'Chief Administrator', 'Deputy Chief Administrator', 'Senior Administrator', 'Server Administrator',
  'Junior Administrator', 'Admin Assistent'
];
export const ORG_ROLES = [
  'LSPD Leader of the Organization', 'EMS Leader of the Organization', 'News Leader of the Organization',
  'LSPD Deputy Leader of the Organization', 'EMS Deputy Leader of the Organization', 'News Deputy Leader of the Organization'
];
export const ADMIN_PERMISSIONS = {
  'Project Management': ['*'],
  'Curator of the Project': ['admin.users.view', 'admin.roles.assign', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.*', 'admin.announce', 'admin.audit.view', 'admin.server.manage'],
  'Deputy Curator of the Project': ['admin.users.view', 'admin.roles.assign.lower', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.*', 'admin.announce', 'admin.audit.view'],
  'Technical Administrator': ['admin.users.view', 'admin.roles.assign.lower', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.*', 'admin.announce', 'admin.audit.view', 'admin.server.manage'],
  'Chief Administrator': ['admin.users.view', 'admin.roles.assign.lower', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.*', 'admin.announce', 'admin.audit.view'],
  'Deputy Chief Administrator': ['admin.users.view', 'admin.roles.assign.lower', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.*', 'admin.announce', 'admin.audit.view'],
  'Senior Administrator': ['admin.users.view', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.mute', 'admin.moderation.kick', 'admin.moderation.freeze', 'admin.announce'],
  'Server Administrator': ['admin.users.view', 'admin.reports.manage', 'admin.factions.manage', 'admin.moderation.mute', 'admin.moderation.kick', 'admin.moderation.freeze'],
  'Junior Administrator': ['admin.users.view', 'admin.reports.manage', 'admin.moderation.mute'],
  'Admin Assistent': ['admin.users.view', 'admin.reports.manage']
};
export const roleLevel = (role) => ADMIN_RANKS.indexOf(role) + 1;
export const isAdminRole = (role) => roleLevel(role) > 0;
export const canModerateRole = (actorRole, targetRole) => !isAdminRole(targetRole) || roleLevel(actorRole) < roleLevel(targetRole);
export function hasPermission(role, permission) {
  const list = ADMIN_PERMISSIONS[role] || [];
  return list.includes('*') || list.includes(permission) || list.includes(permission.split('.').slice(0, 2).join('.') + '.*');
}

// ---------- can / aclıq: server həqiqət mənbəyidir ----------
const VITALS = ['health', 'hunger', 'thirst', 'energy'];
const pct = (v) => clamp(num(v, 100), 0, 100);
/** Keçən vaxta görə azalma (ən çox 5 dəqiqə: oflayn oyunçu ac qalmır). */
export function decayVitals(state = {}, now = Date.now()) {
  const dt = clamp((now - num(state.vitalsAt, now)) / 1000, 0, 300);
  const v = { hunger: pct(pct(state.hunger) - dt * 0.05), thirst: pct(pct(state.thirst) - dt * 0.07), energy: pct(pct(state.energy) - dt * 0.035) };
  const starving = !v.hunger || !v.thirst || !v.energy;
  const fed = v.hunger > 50 && v.thirst > 50 && v.energy > 30;
  v.health = pct(pct(state.health) + dt * (starving ? -0.6 : fed ? 0.12 : 0));
  if (state.downedAt) v.health = 0;
  return { ...v, vitalsAt: now };
}
/** Client dəyəri yalnız AZALDA bilər. */
export function reconcileVitals(stored, reported = {}, now = Date.now()) {
  const v = decayVitals(stored, now);
  for (const k of VITALS) v[k] = Math.min(v[k], clamp(num(reported[k], v[k]), 0, 100));
  return v;
}
export function addEffects(stored, effects = {}, now = Date.now()) {
  const v = decayVitals(stored, now);
  for (const k of VITALS) v[k] = pct(v[k] + num(effects?.[k], 0));
  if (stored?.downedAt && v.health > 0) v.downedAt = 0;
  return v;
}

/** Xəstəxanaya qayıtmaq üçün qalan saniyə (EMS növbədədirsə 3 dəqiqə). */
export function respawnWaitLeft(downedAt, hasEms, now = Date.now()) {
  return Math.max(0, Math.ceil((hasEms ? 180 : 20) - (now - downedAt) / 1000));
}

// ---------- peşələr (src/world.js ilə eyni koordinatlar) ----------
export const WORK = {
  fishing: { name: 'Balıqçılıq', x: -70, z: -136, pay: 14, cooldown: 12 },
  mining: { name: 'Mədənçilik', x: -130, z: 100, pay: 18, cooldown: 15 },
  lumber: { name: 'Odunçuluq', x: 130, z: 100, pay: 16, cooldown: 14 },
  farming: { name: 'Əkinçilik', x: 0, z: 125, pay: 12, cooldown: 10 },
  truck: { name: 'Tır sürücüsü', pay: 40, cooldown: 8, drive: true, stops: [[39, -117], [-39, 39], [39, 0]] },
  bus: { name: 'Avtobus sürücüsü', pay: 25, cooldown: 6, drive: true, stops: [[-39, -39], [0, -49], [-40, -128], [40, -128]] },
  garbage: { name: 'Zibil yığımı', pay: 15, cooldown: 5, stops: [[0, -128], [39, -117], [39, 0], [0, -49]] }
};
export const WORK_DAILY_CAP = 3000;
export const workLevel = (xp) => Math.min(10, 1 + Math.floor(Math.sqrt(num(xp, 0) / 50)));
/** Bir iş dövrü: gözləmə və gündəlik limit serverdə yoxlanır. */
export function doWork(skills = {}, job, now = Date.now()) {
  const spec = Object.hasOwn(WORK, job) ? WORK[job] : null;
  if (!spec) return { error: 'Belə peşə yoxdur.' };
  const left = Math.ceil((spec.cooldown * 1000 - (now - num(skills.lastAt, 0))) / 1000);
  if (left > 0) return { error: `${left} saniyə gözlə.` };
  const day = new Date(now).toISOString().slice(0, 10);
  const earned = skills.day === day ? num(skills.earned, 0) : 0;
  if (earned >= WORK_DAILY_CAP) return { error: 'Gündəlik qazanc limitinə çatdın.' };
  const xp = num(skills[job], 0) + 10;
  const level = workLevel(xp);
  const pay = Math.min(WORK_DAILY_CAP - earned, Math.round(spec.pay * (1 + 0.1 * (level - 1))));
  const route = spec.stops ? { ...skills.route, [job]: (num(skills.route?.[job], 0) + 1) % spec.stops.length } : skills.route;
  return { pay, level, next: spec.stops ? route[job] + 1 : null, skills: { ...skills, ...(route && { route }), [job]: xp, lastAt: now, day, earned: earned + pay } };
}
export function workSpot(skills, job) {
  const spec = WORK[job];
  if (!spec.stops) return spec;
  const [x, z] = spec.stops[num(skills?.route?.[job], 0) % spec.stops.length];
  return { x, z };
}
export const HOUSES = { 1: 8000, 2: 12000, 3: 18000, 4: 25000, 5: 40000, 6: 75000 };
export const houseDoor = (id) => ({ x: [-75, -50, -25, 25, 50, 75][id - 1], z: 117 });
