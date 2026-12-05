import { Client } from "pg";

type HyperdriveBinding = {
  connectionString: string;
};

type Env = {
  HYPERDRIVE?: HyperdriveBinding;
  D1_DB?: D1Database;
  ASSETS?: Fetcher;
  API_PROXY_ORIGIN?: string;
};

function isD1Route(url: URL): boolean {
  return url.pathname === "/api/db-test" || url.pathname === "/api/d1-test";
}

function isHyperdriveRoute(url: URL): boolean {
  return url.pathname === "/api/hyperdrive-test";
}

function isApiProxyRoute(url: URL): boolean {
  return url.pathname.startsWith("/api/");
}

function getApiProxyOrigin(env: Env): string {
  const configured = (env.API_PROXY_ORIGIN ?? "").trim();
  return configured || "https://wise-ravens.com";
}

async function proxyApiRequest(request: Request, url: URL, env: Env): Promise<Response> {
  const origin = getApiProxyOrigin(env);
  let upstreamBase: URL;
  try {
    upstreamBase = new URL(origin);
  } catch {
    return Response.json({ ok: false, error: "API proxy origin is invalid." }, { status: 500 });
  }

  const upstreamUrl = new URL(url.pathname + url.search, upstreamBase);
  const upstreamRequest = new Request(upstreamUrl.toString(), request);
  return fetch(upstreamRequest);
}

function isSpaNavigationRequest(request: Request): boolean {
  if (request.method !== "GET") {
    return false;
  }

  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (isD1Route(url)) {
      if (!env.D1_DB) {
        return Response.json({ ok: false, error: "D1 binding not configured." }, { status: 500 });
      }

      try {
        const tables = await env.D1_DB
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name LIMIT 100")
          .all<{ name: string }>();

        const users = await env.D1_DB
          .prepare("SELECT COUNT(*) AS count FROM \"app_data_Users\"")
          .first<{ count: number | string }>();

        return Response.json({
          ok: true,
          engine: "d1",
          tableCount: tables.results.length,
          users: Number(users?.count ?? 0),
          tables: tables.results,
        });
      } catch (error) {
        return Response.json(
          {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
          { status: 500 }
        );
      }
    }

    if (isHyperdriveRoute(url)) {
      if (!env.HYPERDRIVE) {
        return Response.json({ ok: false, error: "Hyperdrive binding not configured." }, { status: 500 });
      }

      const client = new Client({
        connectionString: env.HYPERDRIVE.connectionString,
      });

      await client.connect();
      try {
        const result = await client.query(
          "SELECT schemaname, tablename FROM pg_tables ORDER BY schemaname, tablename LIMIT 50"
        );
        return Response.json({
          ok: true,
          engine: "postgres-hyperdrive",
          count: result.rowCount ?? 0,
          tables: result.rows,
        });
      } catch (error) {
        return Response.json(
          {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
          { status: 500 }
        );
      } finally {
        await client.end();
      }
    }

    if (isApiProxyRoute(url)) {
      return proxyApiRequest(request, url, env);
    }

    if (env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status !== 404 || !isSpaNavigationRequest(request)) {
        return assetResponse;
      }

      const indexRequest = new Request(new URL("/index.html", url).toString(), request);
      return env.ASSETS.fetch(indexRequest);
    }

    return new Response("Not Found", { status: 404 });
  },
};
