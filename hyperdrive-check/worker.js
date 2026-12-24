import { Client } from "pg";

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createWorker(ClientClass = Client) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname !== "/db-check") return json({ error: "not_found" }, 404);
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
      if (!env.DB_CHECK_TOKEN || !safeEqual(request.headers.get("authorization") || "", `Bearer ${env.DB_CHECK_TOKEN}`)) {
        return json({ error: "unauthorized" }, 401);
      }
      if (!env.HYPERDRIVE?.connectionString) return json({ error: "hyperdrive_not_configured" }, 503);

      const client = new ClientClass({
        connectionString: env.HYPERDRIVE.connectionString,
        connectionTimeoutMillis: 8000,
        query_timeout: 8000,
        statement_timeout: 8000
      });

      try {
        await client.connect();
        const result = await client.query("SELECT 1 AS ok");
        if (result.rows[0]?.ok !== 1) {
          return json({ success: false, error: "unexpected_database_result" }, 502);
        }
        return json({ success: true, database: "reachable", query: "SELECT 1" });
      } catch {
        return json({ success: false, error: "database_connection_failed" }, 502);
      } finally {
        try { await client.end(); } catch { /* connection may already be closed */ }
      }
    }
  };
}

export default createWorker();
