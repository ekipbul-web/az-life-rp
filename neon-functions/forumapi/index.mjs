import pg from "pg";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl ? new Pool({
  connectionString: databaseUrl,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
  ssl: { rejectUnauthorized: false }
}) : null;

pool?.on("error", (error) => console.error("PostgreSQL idle client error:", error.message));

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization,x-game-server",
  "content-type": "application/json; charset=utf-8"
};

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

export default async function fetchHandler(request) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (url.pathname === "/" || url.pathname === "/health") {
    if (!pool) return response(503, { ok: false, service: "AZ Life RP Forum API", database: "missing_DATABASE_URL" });
    try {
      const result = await pool.query("SELECT current_database() AS database, current_schema() AS schema, NOW() AS server_time");
      return response(200, {
        ok: true,
        service: "AZ Life RP Forum API",
        runtime: "nodejs24",
        database: "connected",
        databaseName: result.rows[0].database,
        schema: result.rows[0].schema,
        serverTime: result.rows[0].server_time
      });
    } catch (error) {
      console.error("Database health check failed:", error.message);
      return response(503, { ok: false, service: "AZ Life RP Forum API", database: "connection_failed", error: "Database connection failed" });
    }
  }
  return response(404, { error: "Not found" });
}
