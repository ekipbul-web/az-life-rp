import pg from "pg";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const { Pool } = pg;
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
  ssl: { rejectUnauthorized: false }
}) : null;

pool?.on("error", (error) => console.error("PostgreSQL idle client error:", error.message));

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization,x-game-server",
  "content-type": "application/json; charset=utf-8"
};
const ADMIN_ROLES = new Set([
  "Project Management", "Curator of the Project", "Deputy Curator of the Project",
  "Technical Administrator", "Chief Administrator", "Deputy Chief Administrator",
  "Senior Administrator", "Server Administrator", "Junior Administrator", "Admin Assistent"
]);
const CATEGORIES = new Set(["general","admin-application","leader-application","player-complaint","admin-complaint","technical"]);
const STATUS = new Set(["pending_review","on_consideration","approved","rejected","important","interesting"]);
const hits = new Map();

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function fail(status, message) { return { status, body: { error: message } }; }
function clean(value, max = 500) { return String(value ?? "").trim().slice(0, max); }
function validId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
function limited(key, max, windowMs) {
  const now = Date.now();
  const old = hits.get(key);
  if (!old || old.until <= now) { hits.set(key, { count: 1, until: now + windowMs }); return false; }
  old.count += 1;
  return old.count > max;
}
function signToken(player, serverId) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw Object.assign(new Error("JWT_SECRET is not configured"), { status: 503 });
  return jwt.sign({ sub: String(player.id), username: player.username, serverId }, secret, {
    expiresIn: "7d", issuer: "az-life-rp", algorithm: "HS256"
  });
}
async function readBody(request) {
  const text = await request.text();
  if (!text) return {};
  if (text.length > 32768) throw Object.assign(new Error("Sorğu çox böyükdür."), { status: 413 });
  try { return JSON.parse(text); } catch { throw Object.assign(new Error("Sorğunun JSON formatı yanlışdır."), { status: 400 }); }
}
async function verifyTurnstile(token, request) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) throw Object.assign(new Error("TURNSTILE_SECRET_KEY is not configured"), { status: 503 });
  if (typeof token !== "string" || !token.trim()) return false;

  const form = new URLSearchParams({ secret, response: token.trim() });
  const remoteIp = request.headers.get("cf-connecting-ip");
  if (remoteIp) form.set("remoteip", remoteIp);

  let result;
  try {
    const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(8000)
    });
    if (!check.ok) throw new Error("Cloudflare Siteverify returned HTTP " + check.status);
    result = await check.json();
  } catch (error) {
    console.error("Turnstile verification unavailable:", error?.message || error);
    throw Object.assign(new Error("Robot yoxlaması hazırda əlçatan deyil. Bir az sonra yenidən yoxlayın."), { status: 503 });
  }

  const allowedHostnames = (process.env.TURNSTILE_ALLOWED_HOSTNAMES || "forum.azerplife.cc.cd")
    .split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
  return result.success === true &&
    typeof result.hostname === "string" &&
    allowedHostnames.includes(result.hostname.toLowerCase());
}

async function authenticate(request, serverId) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw Object.assign(new Error("API auth configuration is incomplete."), { status: 503 });
  let payload;
  try { payload = jwt.verify(token, secret, { issuer: "az-life-rp", algorithms: ["HS256"] }); }
  catch { throw Object.assign(new Error("Sessiya etibarsızdır. Yenidən daxil olun."), { status: 401 }); }
  if (payload.serverId !== serverId) throw Object.assign(new Error("Server mismatch"), { status: 401 });
  const result = await pool.query("SELECT id,username,role FROM players WHERE id=$1", [payload.sub]);
  if (!result.rowCount) throw Object.assign(new Error("Hesab tapılmadı."), { status: 401 });
  const player = result.rows[0];
  return { ...player, id: String(player.id), serverId };
}
async function requireAdmin(player) {
  if (!ADMIN_ROLES.has(player.role)) throw Object.assign(new Error("İcazə yoxdur."), { status: 403 });
}
async function sanctionCheck(serverId, playerId) {
  const r = await pool.query("SELECT reason,expires_at FROM forum_sanctions WHERE server_id=$1 AND player_id=$2", [serverId, playerId]);
  const s = r.rows[0];
  if (s && (!s.expires_at || new Date(s.expires_at) > new Date())) {
    throw Object.assign(new Error("Forum istifadən məhdudlaşdırılıb: " + s.reason), { status: 403 });
  }
  if (s) await pool.query("DELETE FROM forum_sanctions WHERE server_id=$1 AND player_id=$2", [serverId, playerId]);
}
async function audit(player, action, target = null, details = {}) {
  await pool.query("INSERT INTO forum_audit(actor_id,action,target,details) VALUES($1,$2,$3,$4::jsonb)",
    [player.id, action, target, JSON.stringify(details)]);
}

export default async function fetchHandler(request) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (!pool) return response(503, { ok: false, service: "AZ Life RP Forum API", database: "missing_DATABASE_URL" });

  const serverId = String(request.headers.get("x-game-server") || "az1").toLowerCase();
  if (!["az1","tr1"].includes(serverId)) return response(400, { error: "Server seçimi yanlışdır." });

  try {
    if (url.pathname === "/" || url.pathname === "/health") {
      const result = await pool.query("SELECT current_database() AS database,current_schema() AS schema,NOW() AS server_time");
      return response(200, { ok: true, service: "AZ Life RP Forum API", runtime: "nodejs24", database: "connected",
        databaseName: result.rows[0].database, schema: result.rows[0].schema, server: serverId, serverTime: result.rows[0].server_time });
    }

    if (url.pathname === "/api/auth/register" && request.method === "POST") {
      if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) return response(503, { error: "Giriş xidməti hələ konfiqurasiya edilməyib." });
      const body = await readBody(request);
      const turnstileToken = body.turnstileToken || body["cf-turnstile-response"];
      if (!await verifyTurnstile(turnstileToken, request))
        return response(403, { error: "Robot yoxlaması uğursuz oldu. Yenidən yoxlayın." });
      const username = clean(body.username, 24);
      const password = String(body.password || "");
      if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return response(400, { error: "İstifadəçi adı 3-24 simvol olmalıdır." });
      if (password.length < 8 || password.length > 72) return response(400, { error: "Şifrə 8-72 simvol olmalıdır." });
      if (limited("register:" + serverId + ":" + (request.headers.get("x-forwarded-for") || "unknown"), 10, 3600000))
        return response(429, { error: "Bu şəbəkədən çox hesab yaradılıb. Sonra yenidən yoxlayın." });
      const hash = await bcrypt.hash(password, 12);
      try {
        const result = await pool.query("INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username", [username, hash]);
        const player = result.rows[0];
        await pool.query("INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING", [player.id]);
        return response(201, { token: signToken(player, serverId), player: { id: String(player.id), username: player.username } });
      } catch (error) {
        if (error.code === "23505") return response(409, { error: "Bu istifadəçi adı artıq mövcuddur." });
        throw error;
      }
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) return response(503, { error: "Giriş xidməti hələ konfiqurasiya edilməyib." });
      const body = await readBody(request);
      const turnstileToken = body.turnstileToken || body["cf-turnstile-response"];
      if (!await verifyTurnstile(turnstileToken, request))
        return response(403, { error: "Robot yoxlaması uğursuz oldu. Yenidən yoxlayın." });
      const username = clean(body.username, 24);
      const password = String(body.password || "");
      if (!username || password.length > 72) return response(401, { error: "İstifadəçi adı və ya şifrə yanlışdır." });
      const result = await pool.query("SELECT id,username,password_hash FROM players WHERE lower(username)=lower($1) ORDER BY id LIMIT 1", [username]);
      const player = result.rows[0];
      const dummy = "$2a$12$C6UzMDM.H6dfI/f/IKcEe.5f4h2nGQf6Qjz6x6s8u5hJ9x4gQq8aK";
      const ok = await bcrypt.compare(password, player?.password_hash || dummy).catch(() => false);
      if (!player || !ok) return response(401, { error: "İstifadəçi adı və ya şifrə yanlışdır." });
      return response(200, { token: signToken(player, serverId), player: { id: String(player.id), username: player.username } });
    }

    if (url.pathname === "/api/forum/topics" && request.method === "GET") {
      const category = clean(url.searchParams.get("category"), 32);
      const q = clean(url.searchParams.get("q"), 100);
      const params = [serverId];
      let where = "server_id=$1";
      if (category && category !== "all") { params.push(category); where += " AND category=$" + params.length; }
      if (q.length >= 2) { params.push("%" + q + "%"); where += " AND (title ILIKE $" + params.length + " OR body ILIKE $" + params.length + ")"; }
      const result = await pool.query("SELECT * FROM forum_topics WHERE " + where + " ORDER BY created_at DESC LIMIT 100", params);
      return response(200, { topics: result.rows });
    }

    const topicMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)(?:\/(replies|reactions))?$/);
    if (topicMatch && request.method === "GET") {
      const topicId = validId(topicMatch[1]);
      if (!topicId) return response(400, { error: "ID düzgün deyil." });
      const suffix = topicMatch[2];
      if (!suffix) {
        const r = await pool.query("SELECT * FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
        if (!r.rowCount) return response(404, { error: "Mövzu tapılmadı." });
        return response(200, { topic: r.rows[0] });
      }
      const exists = await pool.query("SELECT 1 FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
      if (!exists.rowCount) return response(404, { error: "Mövzu tapılmadı." });
      if (suffix === "replies") {
        const r = await pool.query("SELECT * FROM forum_replies WHERE topic_id=$1 ORDER BY created_at", [topicId]);
        return response(200, { replies: r.rows });
      }
      const r = await pool.query("SELECT reaction,COUNT(*)::int AS count FROM forum_reactions WHERE server_id=$1 AND topic_id=$2 GROUP BY reaction", [serverId, topicId]);
      const counts = { helpful: 0, like: 0 };
      for (const row of r.rows) counts[row.reaction] = row.count;
      return response(200, counts);
    }

    if (url.pathname === "/api/forum/topics" && request.method === "POST") {
      const player = await authenticate(request, serverId);
      if (limited("write:" + serverId + ":" + player.id, 12, 60000)) return response(429, { error: "Çox tez-tez yazırsan. Bir dəqiqə gözlə." });
      await sanctionCheck(serverId, player.id);
      const body = await readBody(request);
      const category = clean(body.category, 32), title = clean(body.title, 120), content = clean(body.body, 5000);
      if (!CATEGORIES.has(category) || title.length < 5 || content.length < 10) return response(400, { error: "Kateqoriya, başlıq və açıqlama düzgün doldurulmalıdır." });
      const evidence = clean(body.evidence_url, 1000);
      if (evidence && !/^https:\/\//i.test(evidence)) return response(400, { error: "Sübut linki HTTPS olmalıdır." });
      const status = ["admin-application","leader-application"].includes(category) ? "pending_review" : "pending_review";
      const r = await pool.query(`INSERT INTO forum_topics(server_id,author_id,author_name,category,title,body,status,target_username,evidence_url,application_type)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [serverId, player.id, player.username, category, title, content, status, clean(body.target_username,24) || null, evidence || null, clean(body.application_type,32) || null]);
      await audit(player, "topic_created", String(r.rows[0].id), { category, title });
      return response(201, { topic: r.rows[0] });
    }

    const replyMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)\/replies$/);
    if (replyMatch && request.method === "POST") {
      const player = await authenticate(request, serverId);
      if (limited("write:" + serverId + ":" + player.id, 12, 60000)) return response(429, { error: "Çox tez-tez yazırsan. Bir dəqiqə gözlə." });
      await sanctionCheck(serverId, player.id);
      const topicId = validId(replyMatch[1]);
      if (!topicId) return response(400, { error: "ID düzgün deyil." });
      const body = await readBody(request);
      const content = clean(body.body, 3000);
      if (!content) return response(400, { error: "Cavab boş ola bilməz." });
      const topic = await pool.query("SELECT id,author_id,is_locked FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
      if (!topic.rowCount) return response(404, { error: "Mövzu tapılmadı." });
      if (topic.rows[0].is_locked) return response(423, { error: "Bu mövzu kilidlənib." });
      const r = await pool.query("INSERT INTO forum_replies(topic_id,author_id,author_name,body) VALUES($1,$2,$3,$4) RETURNING *",
        [topicId, player.id, player.username, content]);
      if (String(topic.rows[0].author_id) !== String(player.id)) {
        await pool.query("INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,'reply',$5)",
          [serverId, topic.rows[0].author_id, player.id, topicId, player.username + " mövzuna cavab yazdı."]);
      }
      return response(201, { reply: r.rows[0] });
    }

    const reactionMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)\/reactions$/);
    if (reactionMatch && request.method === "POST") {
      const player = await authenticate(request, serverId);
      const topicId = validId(reactionMatch[1]);
      const body = await readBody(request);
      const reaction = clean(body.reaction, 16);
      if (!topicId || !["helpful","like"].includes(reaction)) return response(400, { error: "Reaksiya düzgün deyil." });
      const r = await pool.query("INSERT INTO forum_reactions(server_id,topic_id,player_id,reaction) SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM forum_topics WHERE id=$2 AND server_id=$1) ON CONFLICT DO NOTHING",
        [serverId, topicId, player.id, reaction]);
      return response(200, { ok: true });
    }

    if (url.pathname === "/api/forum/me" && request.method === "GET") {
      const player = await authenticate(request, serverId);
      return response(200, { role: player.role || "player" });
    }

    if (url.pathname === "/api/forum/stats" && request.method === "GET") {
      const [players, topics, events] = await Promise.all([
        pool.query("SELECT COUNT(*)::int AS n FROM players"),
        pool.query("SELECT COUNT(*)::int AS n FROM forum_topics WHERE server_id=$1", [serverId]),
        pool.query("SELECT COUNT(*)::int AS n FROM forum_events WHERE server_id=$1 AND starts_at>NOW()", [serverId])
      ]);
      return response(200, { online: 0, players: players.rows[0].n, topics: topics.rows[0].n, upcomingEvents: events.rows[0].n });
    }

    if (url.pathname === "/api/forum/announcements" && request.method === "GET") {
      const r = await pool.query("SELECT * FROM forum_announcements WHERE server_id=$1 ORDER BY is_pinned DESC,created_at DESC LIMIT 30", [serverId]);
      return response(200, { announcements: r.rows });
    }

    if (url.pathname === "/api/forum/events" && request.method === "GET") {
      const auth = request.headers.get("authorization") || "";
      let viewerId = null;
      if (auth.startsWith("Bearer ") && process.env.JWT_SECRET) {
        try {
          const payload = jwt.verify(auth.slice(7), process.env.JWT_SECRET, { issuer: "az-life-rp", algorithms: ["HS256"] });
          if (payload.serverId === serverId) viewerId = payload.sub;
        } catch {}
      }
      const r = await pool.query(`SELECT e.*,p.username AS author_name,COUNT(r.player_id)::int AS attendees,
        COALESCE(BOOL_OR(r.player_id=$1),false) AS attending FROM forum_events e
        LEFT JOIN players p ON p.id=e.created_by
        LEFT JOIN forum_event_rsvps r ON r.event_id=e.id AND r.server_id=e.server_id
        WHERE e.server_id=$2 AND e.starts_at>NOW()-INTERVAL '1 day'
        GROUP BY e.id,p.username ORDER BY e.starts_at LIMIT 30`, [viewerId, serverId]);
      return response(200, { events: r.rows });
    }

    if (url.pathname === "/api/forum/notifications" && request.method === "GET") {
      const player = await authenticate(request, serverId);
      const r = await pool.query("SELECT * FROM forum_notifications WHERE server_id=$1 AND player_id=$2 ORDER BY created_at DESC LIMIT 50", [serverId, player.id]);
      return response(200, { notifications: r.rows, unread: r.rows.filter(x => !x.is_read).length });
    }

    if (url.pathname === "/api/forum/notifications/read" && request.method === "PATCH") {
      const player = await authenticate(request, serverId);
      await pool.query("UPDATE forum_notifications SET is_read=TRUE WHERE server_id=$1 AND player_id=$2", [serverId, player.id]);
      return response(200, { ok: true });
    }

    return response(404, { error: "Not found" });
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("Forum API request failed:", error?.message || error);
    return response(status, { error: status === 500 ? "Daxili server xətası." : error.message });
  }
}
