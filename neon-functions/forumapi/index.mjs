import pg from "pg";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";

const { Pool } = pg;
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
  ssl: { rejectUnauthorized: false }
}) : null;

pool?.on("error", (error) => console.error("PostgreSQL idle client error:", error.message));

const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS || [
  "https://azerplife.cc.cd", "https://www.azerplife.cc.cd", "https://forum.azerplife.cc.cd"
].join(",")).split(",").map(value => value.trim()).filter(Boolean));
const TURNSTILE_ALLOWED_HOSTNAMES = new Set((process.env.TURNSTILE_ALLOWED_HOSTNAMES ||
  "azerplife.cc.cd,www.azerplife.cc.cd,forum.azerplife.cc.cd")
  .split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
const corsHeaders = {
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization,x-game-server",
  "access-control-max-age": "600",
  "content-type": "application/json; charset=utf-8"
};
const ADMIN_ROLES = new Set([
  "Project Management", "Curator of the Project", "Deputy Curator of the Project",
  "Technical Administrator", "Chief Administrator", "Deputy Chief Administrator",
  "Senior Administrator", "Server Administrator", "Junior Administrator", "Admin Assistent"
]);
const CATEGORIES = new Set(["general","admin-application","leader-application","player-complaint","admin-complaint","technical"]);
const TECHNICAL_PRIVATE_ROLES = new Set(["Technical Administrator","Deputy Chief Administrator","Chief Administrator","Curator of the Project","Deputy Curator of the Project","Project Management"]);
const canViewTechnical = role => TECHNICAL_PRIVATE_ROLES.has(String(role || ""));
const STATUS = new Set(["pending_review","on_consideration","approved","rejected","important","interesting"]);
let rateLimitTablePromise = null;
let rateLimitCleanupCounter = 0;

function corsHeadersFor(request) {
  const headers = new Headers(corsHeaders);
  const origin = request?.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
  }
  return headers;
}
function response(status, body, request, extraHeaders = {}) {
  const headers = corsHeadersFor(request);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status, headers });
}
function fail(status, message) { return { status, body: { error: message } }; }
function clean(value, max = 500) { return String(value ?? "").trim().slice(0, max); }
function validId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
async function ensureRateLimitTable() {
  if (!rateLimitTablePromise) {
    rateLimitTablePromise = pool.query(`
      CREATE TABLE IF NOT EXISTS api_rate_limits (
        bucket VARCHAR(80) NOT NULL,
        key_hash CHAR(64) NOT NULL,
        window_started_at TIMESTAMPTZ NOT NULL,
        hit_count INTEGER NOT NULL CHECK (hit_count > 0),
        PRIMARY KEY (bucket, key_hash)
      )
    `).catch(error => { rateLimitTablePromise = null; throw error; });
  }
  return rateLimitTablePromise;
}
function clientIp(request) {
  const parts = (request.headers.get("x-forwarded-for") || "").split(",").map(v => v.trim()).filter(Boolean);
  return (parts.at(-1) || "unknown").slice(0, 64);
}
async function limited(bucket, key, max, windowMs) {
  await ensureRateLimitTable();
  const keyHash = createHash("sha256").update(String(key)).digest("hex");
  const result = await pool.query(`
    INSERT INTO api_rate_limits (bucket, key_hash, window_started_at, hit_count)
    VALUES ($1, $2, NOW(), 1)
    ON CONFLICT (bucket, key_hash) DO UPDATE SET
      hit_count = CASE
        WHEN api_rate_limits.window_started_at <= NOW() - ($3::double precision * INTERVAL '1 millisecond') THEN 1
        ELSE api_rate_limits.hit_count + 1
      END,
      window_started_at = CASE
        WHEN api_rate_limits.window_started_at <= NOW() - ($3::double precision * INTERVAL '1 millisecond') THEN NOW()
        ELSE api_rate_limits.window_started_at
      END
    RETURNING hit_count, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
      window_started_at + ($3::double precision * INTERVAL '1 millisecond') - NOW()
    ))))::integer AS retry_after
  `, [bucket, keyHash, windowMs]);
  if (++rateLimitCleanupCounter % 1000 === 0) {
    void pool.query("DELETE FROM api_rate_limits WHERE window_started_at < NOW() - INTERVAL '2 days'").catch(() => {});
  }
  const row = result.rows[0];
  return { blocked: row.hit_count > max, retryAfter: row.retry_after };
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

  return result.success === true && typeof result.hostname === "string" &&
    TURNSTILE_ALLOWED_HOSTNAMES.has(result.hostname.toLowerCase());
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
  const respond = (status, body, extraHeaders = {}) => response(status, body, request, extraHeaders);
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    const origin = request.headers.get("origin");
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeadersFor(request) });
  }
  if (!pool) return respond(503, { ok: false, service: "AZ Life RP Forum API", database: "missing_DATABASE_URL" });

  const serverId = String(request.headers.get("x-game-server") || "az1").toLowerCase();
  if (!["az1","tr1"].includes(serverId)) return respond(400, { error: "Server seçimi yanlışdır." });

  try {
    if (url.pathname === "/" || url.pathname === "/health") {
      const result = await pool.query("SELECT current_database() AS database,current_schema() AS schema,NOW() AS server_time");
      return respond(200, { ok: true, service: "AZ Life RP Forum API", runtime: "nodejs24", database: "connected",
        databaseName: result.rows[0].database, schema: result.rows[0].schema, server: serverId, serverTime: result.rows[0].server_time });
    }

    if (url.pathname === "/api/auth/register" && request.method === "POST") {
      if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) return respond(503, { error: "Giriş xidməti hələ konfiqurasiya edilməyib." });
      const body = await readBody(request);
      const turnstileToken = body.turnstileToken || body["cf-turnstile-response"];
      if (!await verifyTurnstile(turnstileToken, request))
        return respond(403, { error: "Robot yoxlaması uğursuz oldu. Yenidən yoxlayın." });
      const username = clean(body.username, 24);
      const password = String(body.password || "");
      if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return respond(400, { error: "İstifadəçi adı 3-24 simvol olmalıdır." });
      if (password.length < 8 || password.length > 72) return respond(400, { error: "Şifrə 8-72 simvol olmalıdır." });
      const registrationLimit = await limited("register", serverId + ":" + clientIp(request), 10, 3600000);
      if (registrationLimit.blocked) return respond(429, { error: "Bu şəbəkədən çox hesab yaradılıb. Sonra yenidən yoxlayın." },
        { "retry-after": String(registrationLimit.retryAfter) });
      const hash = await bcrypt.hash(password, 12);
      try {
        const result = await pool.query("INSERT INTO players(username,password_hash) VALUES($1,$2) RETURNING id,username", [username, hash]);
        const player = result.rows[0];
        await pool.query("INSERT INTO player_profiles(player_id) VALUES($1) ON CONFLICT(player_id) DO NOTHING", [player.id]);
        return respond(201, { token: signToken(player, serverId), player: { id: String(player.id), username: player.username } });
      } catch (error) {
        if (error.code === "23505") return respond(409, { error: "Bu istifadəçi adı artıq mövcuddur." });
        throw error;
      }
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) return respond(503, { error: "Giriş xidməti hələ konfiqurasiya edilməyib." });
      const body = await readBody(request);
      const turnstileToken = body.turnstileToken || body["cf-turnstile-response"];
      if (!await verifyTurnstile(turnstileToken, request))
        return respond(403, { error: "Robot yoxlaması uğursuz oldu. Yenidən yoxlayın." });
      const username = clean(body.username, 24);
      const password = String(body.password || "");
      if (!username || password.length > 72) return respond(401, { error: "İstifadəçi adı və ya şifrə yanlışdır." });
      const ip = clientIp(request);
      const loginLimits = [
        ["login-ip", serverId + ":" + ip, 120, 900000],
        ["login-ip-user", serverId + ":" + ip + ":" + username.toLowerCase(), 15, 900000],
        ["login-user", serverId + ":" + username.toLowerCase(), 100, 900000]
      ];
      for (const [bucket, key, max, windowMs] of loginLimits) {
        const limit = await limited(bucket, key, max, windowMs);
        if (limit.blocked) return respond(429, { error: "Çox sayda giriş cəhdi edildi. Bir az sonra yenidən yoxlayın." },
          { "retry-after": String(limit.retryAfter) });
      }
      const result = await pool.query("SELECT id,username,password_hash FROM players WHERE lower(username)=lower($1) ORDER BY id LIMIT 1", [username]);
      const player = result.rows[0];
      const dummy = "$2a$12$C6UzMDM.H6dfI/f/IKcEe.5f4h2nGQf6Qjz6x6s8u5hJ9x4gQq8aK";
      const ok = await bcrypt.compare(password, player?.password_hash || dummy).catch(() => false);
      if (!player || !ok) return respond(401, { error: "İstifadəçi adı və ya şifrə yanlışdır." });
      return respond(200, { token: signToken(player, serverId), player: { id: String(player.id), username: player.username } });
    }

    if (url.pathname === "/api/forum/topics" && request.method === "GET") {
      const category = clean(url.searchParams.get("category"), 32);
      const q = clean(url.searchParams.get("q"), 100);
      let role = "player";
      const authHeader = request.headers.get("authorization") || "";
      if (authHeader.startsWith("Bearer ")) {
        try { role = (await authenticate(request, serverId)).role || "player"; } catch { role = "player"; }
      }
      if (category === "technical" && !canViewTechnical(role)) return respond(403, { error: "Texniki dəstək mövzuları yalnız səlahiyyətli texniki və yuxarı rəhbərlik üçündür." });
      const params = [serverId];
      let where = "server_id=$1";
      if (!canViewTechnical(role)) where += " AND category <> 'technical'";
      if (category && category !== "all") { params.push(category); where += " AND category=$" + params.length; }
      if (q.length >= 2) { params.push("%" + q + "%"); where += " AND (title ILIKE $" + params.length + " OR body ILIKE $" + params.length + ")"; }
      const result = await pool.query("SELECT * FROM forum_topics WHERE " + where + " ORDER BY created_at DESC LIMIT 100", params);
      return respond(200, { topics: result.rows });
    }

    const topicMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)(?:\/(replies|reactions))?$/);
    if (topicMatch && request.method === "GET") {
      const topicId = validId(topicMatch[1]);
      if (!topicId) return respond(400, { error: "ID düzgün deyil." });
      const suffix = topicMatch[2];
      if (!suffix) {
        const r = await pool.query("SELECT * FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
        if (!r.rowCount) return respond(404, { error: "Mövzu tapılmadı." });
        let role = "player";
        const authHeader = request.headers.get("authorization") || "";
        if (authHeader.startsWith("Bearer ")) {
          try { role = (await authenticate(request, serverId)).role || "player"; } catch { role = "player"; }
        }
        if (r.rows[0].category === "technical" && !canViewTechnical(role)) return respond(404, { error: "Mövzu tapılmadı." });
        return respond(200, { topic: r.rows[0] });
      }
      const exists = await pool.query("SELECT category FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
      if (!exists.rowCount || (exists.rows[0].category === "technical" && !canViewTechnical((await authenticate(request, serverId)).role))) return respond(404, { error: "Mövzu tapılmadı." });
      if (suffix === "replies") {
        const r = await pool.query("SELECT * FROM forum_replies WHERE topic_id=$1 ORDER BY created_at", [topicId]);
        return respond(200, { replies: r.rows });
      }
      const r = await pool.query("SELECT reaction,COUNT(*)::int AS count FROM forum_reactions WHERE topic_id=$1 GROUP BY reaction", [topicId]);
      const counts = { helpful: 0, like: 0 };
      for (const row of r.rows) counts[row.reaction] = row.count;
      return respond(200, counts);
    }

    if (url.pathname === "/api/forum/topics" && request.method === "POST") {
      const player = await authenticate(request, serverId);
      const writeLimit = await limited("forum-write", serverId + ":" + player.id, 12, 60000);
      if (writeLimit.blocked) return respond(429, { error: "Çox tez-tez yazırsan. Bir dəqiqə gözlə." },
        { "retry-after": String(writeLimit.retryAfter) });
      await sanctionCheck(serverId, player.id);
      const body = await readBody(request);
      const category = clean(body.category, 32), title = clean(body.title, 120), content = clean(body.body, 5000);
      if (!CATEGORIES.has(category) || title.length < 5 || content.length < 10) return respond(400, { error: "Kateqoriya, başlıq və açıqlama düzgün doldurulmalıdır." });
      if (category === "technical" && !canViewTechnical(player.role)) return respond(403, { error: "Texniki dəstək mövzusu yaratmaq üçün texniki administrator və ya daha yüksək səlahiyyət tələb olunur." });
      const evidence = clean(body.evidence_url, 1000);
      if (evidence && !/^https:\/\//i.test(evidence)) return respond(400, { error: "Sübut linki HTTPS olmalıdır." });
      const status = ["admin-application","leader-application"].includes(category) ? "pending_review" : "pending_review";
      const r = await pool.query(`INSERT INTO forum_topics(server_id,author_id,author_name,category,title,body,status,target_username,evidence_url,application_type)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [serverId, player.id, player.username, category, title, content, status, clean(body.target_username,24) || null, evidence || null, clean(body.application_type,32) || null]);
      await audit(player, "topic_created", String(r.rows[0].id), { category, title });
      return respond(201, { topic: r.rows[0] });
    }

    const replyMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)\/replies$/);
    if (replyMatch && request.method === "POST") {
      const player = await authenticate(request, serverId);
      const writeLimit = await limited("forum-write", serverId + ":" + player.id, 12, 60000);
      if (writeLimit.blocked) return respond(429, { error: "Çox tez-tez yazırsan. Bir dəqiqə gözlə." },
        { "retry-after": String(writeLimit.retryAfter) });
      await sanctionCheck(serverId, player.id);
      const topicId = validId(replyMatch[1]);
      if (!topicId) return respond(400, { error: "ID düzgün deyil." });
      const body = await readBody(request);
      const content = clean(body.body, 3000);
      if (!content) return respond(400, { error: "Cavab boş ola bilməz." });
      const topic = await pool.query("SELECT id,author_id,is_locked FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
      if (!topic.rowCount) return respond(404, { error: "Mövzu tapılmadı." });
      if (topic.rows[0].is_locked) return respond(423, { error: "Bu mövzu kilidlənib." });
      const r = await pool.query("INSERT INTO forum_replies(topic_id,author_id,author_name,body) VALUES($1,$2,$3,$4) RETURNING *",
        [topicId, player.id, player.username, content]);
      if (String(topic.rows[0].author_id) !== String(player.id)) {
        await pool.query("INSERT INTO forum_notifications(server_id,player_id,actor_id,topic_id,kind,message) VALUES($1,$2,$3,$4,'reply',$5)",
          [serverId, topic.rows[0].author_id, player.id, topicId, player.username + " mövzuna cavab yazdı."]);
      }
      return respond(201, { reply: r.rows[0] });
    }

    const reactionMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)\/reactions$/);
    if (reactionMatch && request.method === "POST") {
      const player = await authenticate(request, serverId);
      const topicId = validId(reactionMatch[1]);
      const body = await readBody(request);
      const reaction = clean(body.reaction, 16);
      if (!topicId || !["helpful","like"].includes(reaction)) return respond(400, { error: "Reaksiya düzgün deyil." });
      const r = await pool.query("INSERT INTO forum_reactions(server_id,topic_id,player_id,reaction) SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM forum_topics WHERE id=$2 AND server_id=$1) ON CONFLICT DO NOTHING",
        [serverId, topicId, player.id, reaction]);
      return respond(200, { ok: true });
    }

    if (url.pathname === "/api/forum/me" && request.method === "GET") {
      const player = await authenticate(request, serverId);
      return respond(200, { role: player.role || "player" });
    }

    if (url.pathname === "/api/forum/stats" && request.method === "GET") {
      const [players, topics, events] = await Promise.all([
        pool.query("SELECT COUNT(*)::int AS n FROM players"),
        pool.query("SELECT COUNT(*)::int AS n FROM forum_topics WHERE server_id=$1", [serverId]),
        pool.query("SELECT COUNT(*)::int AS n FROM forum_events WHERE server_id=$1 AND starts_at>NOW()", [serverId])
      ]);
      return respond(200, { online: 0, players: players.rows[0].n, topics: topics.rows[0].n, upcomingEvents: events.rows[0].n });
    }

    if (url.pathname === "/api/forum/announcements" && request.method === "GET") {
      const r = await pool.query("SELECT * FROM forum_announcements WHERE server_id=$1 ORDER BY is_pinned DESC,created_at DESC LIMIT 30", [serverId]);
      return respond(200, { announcements: r.rows });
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
      return respond(200, { events: r.rows });
    }

    if (url.pathname === "/api/forum/notifications" && request.method === "GET") {
      const player = await authenticate(request, serverId);
      const r = await pool.query("SELECT * FROM forum_notifications WHERE server_id=$1 AND player_id=$2 ORDER BY created_at DESC LIMIT 50", [serverId, player.id]);
      return respond(200, { notifications: r.rows, unread: r.rows.filter(x => !x.is_read).length });
    }

    if (url.pathname === "/api/forum/notifications/read" && request.method === "PATCH") {
      const player = await authenticate(request, serverId);
      await pool.query("UPDATE forum_notifications SET is_read=TRUE WHERE server_id=$1 AND player_id=$2", [serverId, player.id]);
      return respond(200, { ok: true });
    }


    // Forum moderation, profiles, reports, events, messages and community endpoints.
    const topicPath = url.pathname.match(/^\/api\/forum\/topics\/(\d+)$/);
    const topicId = topicPath ? validId(topicPath[1]) : null;

    if (url.pathname === "/api/forum/search" && request.method === "GET") {
      const q = clean(url.searchParams.get("q"), 100);
      const category = clean(url.searchParams.get("category"), 32);
      if (q.length < 2) return respond(200, { topics: [] });
      let role = "player";
      const authHeader = request.headers.get("authorization") || "";
      if (authHeader.startsWith("Bearer ")) {
        try { role = (await authenticate(request, serverId)).role || "player"; } catch { role = "player"; }
      }
      if (category === "technical" && !canViewTechnical(role)) return respond(403, { error: "Texniki dəstək mövzuları yalnız səlahiyyətli heyət üçün açıqdır." });
      const params = [serverId, "%" + q + "%"];
      let where = "server_id=$1 AND (title ILIKE $2 OR body ILIKE $2)";
      if (!canViewTechnical(role)) where += " AND category <> 'technical'";
      if (category && category !== "all") { params.push(category); where += " AND category=$" + params.length; }
      const r = await pool.query("SELECT * FROM forum_topics WHERE " + where + " ORDER BY created_at DESC LIMIT 100", params);
      return respond(200, { topics: r.rows });
    }

    if (topicPath && topicId && request.method === "PATCH") {
      const player = await authenticate(request, serverId);
      const q = await pool.query("SELECT * FROM forum_topics WHERE id=$1 AND server_id=$2", [topicId, serverId]);
      if (!q.rowCount) return respond(404, { error: "Mövzu tapılmadı." });
      const t = q.rows[0];
      const leaders = new Set(["LSPD Leader of the Organization","EMS Leader of the Organization","News Leader of the Organization","LSPD Deputy Leader of the Organization","EMS Deputy Leader of the Organization","News Deputy Leader of the Organization"]);
      if (!ADMIN_ROLES.has(player.role) && !(leaders.has(player.role) && t.category === "leader-application"))
        return respond(403, { error: "Bu mövzunu idarə etməyə icazən yoxdur." });
      const body = await readBody(request);
      const status = clean(body.status, 32) || t.status;
      if (!["open","pending_review","on_consideration","approved","rejected","important","interesting"].includes(status))
        return respond(400, { error: "Status düzgün deyil." });
      const title = clean(body.title, 120) || t.title;
      const content = clean(body.body, 5000) || t.body;
      const locked = typeof body.is_locked === "boolean" ? body.is_locked : t.is_locked;
      const note = body.decision_note === undefined ? t.decision_note : clean(body.decision_note, 1000);
      const r = await pool.query("UPDATE forum_topics SET status=$2,title=$3,body=$4,is_locked=$5,decision_note=$6,updated_at=NOW() WHERE id=$1 AND server_id=$7 RETURNING *",
        [topicId,status,title,content,locked,note,serverId]);
      await audit(player,"topic_moderated",String(topicId),{status,is_locked:locked});
      return respond(200,{topic:r.rows[0]});
    }

    if (topicPath && topicId && request.method === "DELETE") {
      const player = await authenticate(request, serverId);
      await requireAdmin(player);
      const r = await pool.query("DELETE FROM forum_topics WHERE id=$1 AND server_id=$2 RETURNING id",[topicId,serverId]);
      if (!r.rowCount) return respond(404,{error:"Mövzu tapılmadı."});
      await audit(player,"topic_deleted",String(topicId));
      return respond(200,{ok:true});
    }

    const assignMatch = url.pathname.match(/^\/api\/forum\/topics\/(\d+)\/assign$/);
    if (assignMatch && request.method === "PATCH") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const id = validId(assignMatch[1]), body = await readBody(request), assignee = validId(body.assigned_to);
      if (!id || !assignee) return respond(400,{error:"Təyinat məlumatı yanlışdır."});
      const r = await pool.query("UPDATE forum_topics SET assigned_to=$2 WHERE id=$1 AND server_id=$3 RETURNING id",[id,assignee,serverId]);
      if (!r.rowCount) return respond(404,{error:"Mövzu tapılmadı."});
      await audit(player,"topic_assigned",String(id),{assigned_to:assignee});
      return respond(200,{ok:true});
    }

    if (url.pathname === "/api/forum/events" && request.method === "POST") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const body = await readBody(request), title = clean(body.title,120), description = clean(body.description,3000);
      const location = clean(body.location,160), starts = new Date(body.starts_at);
      if (title.length < 3 || !Number.isFinite(starts.getTime())) return respond(400,{error:"Tədbir məlumatları düzgün deyil."});
      const r = await pool.query("INSERT INTO forum_events(server_id,created_by,title,description,starts_at,location) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [serverId,player.id,title,description,starts.toISOString(),location]);
      await audit(player,"event_created",String(r.rows[0].id));
      return respond(201,{event:r.rows[0]});
    }

    const rsvpMatch = url.pathname.match(/^\/api\/forum\/events\/(\d+)\/rsvp$/);
    if (rsvpMatch && request.method === "POST") {
      const player = await authenticate(request,serverId), id = validId(rsvpMatch[1]);
      if (!id) return respond(400,{error:"ID düzgün deyil."});
      const event = await pool.query("SELECT id FROM forum_events WHERE id=$1 AND server_id=$2",[id,serverId]);
      if (!event.rowCount) return respond(404,{error:"Tədbir tapılmadı."});
      const exists = await pool.query("SELECT 1 FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2",[id,player.id]);
      if (exists.rowCount) await pool.query("DELETE FROM forum_event_rsvps WHERE event_id=$1 AND player_id=$2",[id,player.id]);
      else await pool.query("INSERT INTO forum_event_rsvps(event_id,player_id) VALUES($1,$2)",[id,player.id]);
      return respond(200,{attending:!exists.rowCount});
    }

    if (url.pathname === "/api/forum/announcements" && request.method === "POST") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const body = await readBody(request), title = clean(body.title,120), content = clean(body.body,3000);
      if (title.length < 3 || content.length < 3) return respond(400,{error:"Elan başlığı və mətni tələb olunur."});
      const r = await pool.query("INSERT INTO forum_announcements(server_id,author_id,author_name,title,body,is_pinned) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [serverId,player.id,player.username,title,content,Boolean(body.is_pinned)]);
      await audit(player,"announcement_created",String(r.rows[0].id));
      return respond(201,{announcement:r.rows[0]});
    }

    if (url.pathname === "/api/forum/reports" && request.method === "POST") {
      const player = await authenticate(request,serverId), body = await readBody(request);
      const reason = clean(body.reason,2000), evidence = clean(body.evidence_url,1000);
      if (reason.length < 10) return respond(400,{error:"Şikayət səbəbi ən azı 10 simvol olmalıdır."});
      if (evidence && !/^https:\/\//i.test(evidence)) return respond(400,{error:"Sübut linki HTTPS olmalıdır."});
      let reportedId = null;
      const reportedName = clean(body.username || body.target_username,24);
      if (reportedName) {
        const user = await pool.query("SELECT id FROM players WHERE lower(username)=lower($1)",[reportedName]);
        reportedId = user.rows[0]?.id || null;
      }
      const targetTopic = body.topic_id ? validId(body.topic_id) : null;
      if (body.topic_id && !targetTopic) return respond(400,{error:"Mövzu ID yanlışdır."});
      if (targetTopic) {
        const exists = await pool.query("SELECT 1 FROM forum_topics WHERE id=$1 AND server_id=$2",[targetTopic,serverId]);
        if (!exists.rowCount) return respond(404,{error:"Mövzu tapılmadı."});
      }
      const r = await pool.query("INSERT INTO forum_reports(server_id,reporter_id,reported_player_id,topic_id,reason,evidence_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [serverId,player.id,reportedId,targetTopic,reason,evidence||null]);
      await audit(player,"report_created",String(r.rows[0].id));
      return respond(201,{report:r.rows[0]});
    }

    if (url.pathname === "/api/forum/reports" && request.method === "GET") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const r = await pool.query(`SELECT r.*,p.username AS reporter,u.username AS reported_username,t.title AS topic
        FROM forum_reports r JOIN players p ON p.id=r.reporter_id
        LEFT JOIN players u ON u.id=r.reported_player_id
        LEFT JOIN forum_topics t ON t.id=r.topic_id
        WHERE r.server_id=$1 ORDER BY r.created_at DESC LIMIT 100`,[serverId]);
      return respond(200,{reports:r.rows});
    }

    const reportMatch = url.pathname.match(/^\/api\/forum\/reports\/(\d+)$/);
    if (reportMatch && request.method === "PATCH") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const id = validId(reportMatch[1]), body = await readBody(request), status = clean(body.status,24);
      if (!id || !["open","in_review","resolved","rejected"].includes(status)) return respond(400,{error:"Status düzgün deyil."});
      const r = await pool.query("UPDATE forum_reports SET status=$1 WHERE id=$2 AND server_id=$3 RETURNING id",[status,id,serverId]);
      if (!r.rowCount) return respond(404,{error:"Şikayət tapılmadı."});
      await audit(player,"report_updated",String(id),{status});
      return respond(200,{ok:true});
    }

    if (url.pathname === "/api/forum/staff/overview" && request.method === "GET") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const [staff,queue] = await Promise.all([
        pool.query("SELECT id,username,role FROM players WHERE role<>'player' ORDER BY username"),
        pool.query("SELECT id,title,category,status,assigned_to,author_name FROM forum_topics WHERE server_id=$1 AND status IN ('pending_review','open') ORDER BY created_at LIMIT 50",[serverId])
      ]);
      return respond(200,{server:serverId,staff:staff.rows,queue:queue.rows});
    }

    if (url.pathname === "/api/forum/staff/audit" && request.method === "GET") {
      const player = await authenticate(request,serverId); await requireAdmin(player);
      const r = await pool.query("SELECT a.*,p.username AS actor FROM forum_audit a LEFT JOIN players p ON p.id=a.actor_id ORDER BY a.created_at DESC LIMIT 100");
      return respond(200,{entries:r.rows});
    }

    if (url.pathname === "/api/forum/contributors" && request.method === "GET") {
      const r = await pool.query(`SELECT p.username,
        (SELECT COUNT(*)::int FROM forum_topics t WHERE t.author_id=p.id AND t.server_id=$1 AND t.created_at>NOW()-INTERVAL '30 days') +
        (SELECT COUNT(*)::int FROM forum_replies x JOIN forum_topics t ON t.id=x.topic_id WHERE x.author_id=p.id AND t.server_id=$1 AND x.created_at>NOW()-INTERVAL '30 days') AS posts
        FROM players p WHERE
        EXISTS(SELECT 1 FROM forum_topics t WHERE t.author_id=p.id AND t.server_id=$1 AND t.created_at>NOW()-INTERVAL '30 days')
        OR EXISTS(SELECT 1 FROM forum_replies x JOIN forum_topics t ON t.id=x.topic_id WHERE x.author_id=p.id AND t.server_id=$1 AND x.created_at>NOW()-INTERVAL '30 days')
        ORDER BY posts DESC,p.username LIMIT 10`,[serverId]);
      return respond(200,{contributors:r.rows});
    }

    const userMatch = url.pathname.match(/^\/api\/forum\/users\/([^/]+)(?:\/(block|sanctions|badges))?$/);
    if (userMatch) {
      const name = decodeURIComponent(userMatch[1]).slice(0,24), action = userMatch[2] || "";
      const found = await pool.query("SELECT id,username FROM players WHERE lower(username)=lower($1)",[name]);
      if (!found.rowCount) return respond(404,{error:"Oyunçu tapılmadı."});
      const target = found.rows[0];
      if (!action && request.method === "GET") {
        const r = await pool.query(`SELECT p.id,p.username,p.role,p.created_at,
          (SELECT COUNT(*)::int FROM forum_topics t WHERE t.author_id=p.id AND t.server_id=$2) AS topics,
          (SELECT COUNT(*)::int FROM forum_replies x JOIN forum_topics t ON t.id=x.topic_id WHERE x.author_id=p.id AND t.server_id=$2) AS replies,
          (SELECT COUNT(*)::int FROM forum_reactions x JOIN forum_topics t ON t.id=x.topic_id WHERE x.player_id=p.id AND t.server_id=$2) AS reactions,
          f.faction_key AS faction FROM players p LEFT JOIN faction_members f ON f.player_id=p.id
          WHERE p.id=$1`,[target.id,serverId]);
        const badges = await pool.query("SELECT badge_key,label FROM forum_badges WHERE player_id=$1",[target.id]);
        return respond(200,{profile:{...r.rows[0],badges:badges.rows}});
      }
      if (action === "block") {
        const player = await authenticate(request,serverId);
        if (request.method === "GET") {
          const r = await pool.query("SELECT 1 FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2",[player.id,target.id]);
          return respond(200,{blocked:!!r.rowCount});
        }
        if (request.method === "POST") {
          if (String(target.id)===String(player.id)) return respond(400,{error:"Özünü bloklaya bilməzsən."});
          await pool.query("INSERT INTO forum_blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[player.id,target.id]);
          return respond(200,{blocked:true});
        }
        if (request.method === "DELETE") {
          await pool.query("DELETE FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2",[player.id,target.id]);
          return respond(200,{blocked:false});
        }
      }
      if (action === "sanctions") {
        const player = await authenticate(request,serverId); await requireAdmin(player);
        if (request.method === "POST") {
          const body = await readBody(request), hours = body.hours === null ? null : Number(body.hours), reason = clean(body.reason,500);
          if (reason.length < 3 || (hours !== null && (!Number.isFinite(hours) || hours < 1 || hours > 8760)))
            return respond(400,{error:"Məhdudiyyət məlumatı yanlışdır."});
          await pool.query(`INSERT INTO forum_sanctions(player_id,reason,expires_at,created_by) VALUES($1,$2,$3,$4)
            ON CONFLICT(player_id) DO UPDATE SET reason=EXCLUDED.reason,expires_at=EXCLUDED.expires_at,created_by=EXCLUDED.created_by,created_at=NOW()`,
            [target.id,reason,hours===null?null:new Date(Date.now()+hours*3600000),player.id]);
          await audit(player,"user_sanctioned",name,{hours,reason});
          return respond(200,{ok:true});
        }
        if (request.method === "DELETE") {
          await pool.query("DELETE FROM forum_sanctions WHERE player_id=$1",[target.id]);
          await audit(player,"user_unsanctioned",name);
          return respond(200,{ok:true});
        }
      }
      if (action === "badges" && request.method === "POST") {
        const player = await authenticate(request,serverId); await requireAdmin(player);
        const body = await readBody(request), key = clean(body.badge_key,40), label = clean(body.label,48);
        if (!/^[a-z_]+$/.test(key) || !label) return respond(400,{error:"Badge məlumatı yanlışdır."});
        await pool.query("INSERT INTO forum_badges(player_id,badge_key,label) VALUES($1,$2,$3) ON CONFLICT(player_id,badge_key) DO UPDATE SET label=EXCLUDED.label",[target.id,key,label]);
        await audit(player,"badge_granted",name,{key,label});
        return respond(200,{ok:true});
      }
    }

    if (url.pathname === "/api/forum/messages" && request.method === "GET") {
      const player = await authenticate(request,serverId), name = clean(url.searchParams.get("with"),24);
      const target = await pool.query("SELECT id FROM players WHERE lower(username)=lower($1)",[name]);
      if (!target.rowCount) return respond(404,{error:"İstifadəçi tapılmadı."});
      const blocked = await pool.query("SELECT 1 FROM forum_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)",[player.id,target.rows[0].id]);
      if (blocked.rowCount) return respond(403,{error:"Bu istifadəçi ilə mesajlaşma mümkün deyil."});
      const r = await pool.query(`SELECT m.*,p.username AS sender_name FROM forum_messages m
        JOIN players p ON p.id=m.sender_id
        WHERE (m.sender_id=$1 AND m.receiver_id=$2) OR (m.sender_id=$2 AND m.receiver_id=$1)
        ORDER BY m.created_at LIMIT 100`,[player.id,target.rows[0].id]);
      return respond(200,{messages:r.rows});
    }

    if (url.pathname === "/api/forum/messages" && request.method === "POST") {
      const player = await authenticate(request,serverId); await sanctionCheck(serverId,player.id);
      const body = await readBody(request), targetName = clean(body.to,24), message = clean(body.message,500);
      const target = await pool.query("SELECT id FROM players WHERE lower(username)=lower($1)",[targetName]);
      if (!target.rowCount || !message) return respond(400,{error:"Mesaj və alıcı düzgün deyil."});
      const blocked = await pool.query("SELECT 1 FROM forum_blocks WHERE blocker_id=$1 AND blocked_id=$2",[target.rows[0].id,player.id]);
      if (blocked.rowCount) return respond(403,{error:"Bu istifadəçi mesaj qəbul etmir."});
      await pool.query("INSERT INTO forum_messages(sender_id,receiver_id,message) VALUES($1,$2,$3)",[player.id,target.rows[0].id,message]);
      return respond(201,{ok:true});
    }

    return respond(404, { error: "Not found" });
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("Forum API request failed:", error?.message || error);
    return respond(status, { error: status === 500 ? "Daxili server xətası." : error.message });
  }
}
