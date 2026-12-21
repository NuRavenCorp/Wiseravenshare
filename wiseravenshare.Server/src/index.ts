import { Client } from "pg";

type HyperdriveBinding = {
  connectionString: string;
};

type Env = {
  HYPERDRIVE?: HyperdriveBinding;
  D1_DB?: D1Database;
  ASSETS?: Fetcher;
  API_PROXY_ORIGIN?: string;
  OPENAI_API_KEY?: string;
};

function isD1Route(url: URL): boolean {
  return url.pathname === "/api/db-test" || url.pathname === "/api/d1-test";
}

function isHyperdriveRoute(url: URL): boolean {
  return url.pathname === "/api/hyperdrive-test";
}

function isUpstreamProxyRoute(url: URL): boolean {
  return url.pathname.startsWith("/api/") || url.pathname.startsWith("/uploads/");
}

function isRavenAssistantChatRoute(request: Request, url: URL): boolean {
  return request.method.toUpperCase() === "POST" && url.pathname === "/api/raven-assistant/chat";
}

function isLegacySendMessageRoute(request: Request, url: URL): boolean {
  return request.method.toUpperCase() === "POST" && url.pathname === "/api/functions/send-message";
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

async function readConversationSnapshot(
  request: Request,
  env: Env
): Promise<Map<string, string>> {
  const origin = getApiProxyOrigin(env);
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json",
  });
  const authorization = request.headers.get("authorization");
  const cookie = request.headers.get("cookie");
  if (authorization) headers.set("authorization", authorization);
  if (cookie) headers.set("cookie", cookie);

  try {
    const response = await fetch(new URL("/api/entities/Conversation/filter", origin), {
      method: "POST",
      headers,
      body: JSON.stringify({ query: {}, options: { sort: "-last_message_at", limit: 50 } }),
    });
    if (!response.ok) return new Map();

    const payload = (await response.json()) as { items?: Array<Record<string, unknown>> };
    return new Map(
      (payload.items ?? []).map((item) => [
        String(item.id ?? ""),
        String(item.last_message_at ?? item.updated_at ?? ""),
      ])
    );
  } catch {
    return new Map();
  }
}

async function handleLegacySendMessage(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const payload = await request.clone().json().catch(() => ({})) as Record<string, unknown>;
  const startedAt = Date.now() - 5000;
  const before = await readConversationSnapshot(request, env);
  const upstream = await proxyApiRequest(request, url, env);
  if (upstream.status < 500) return upstream;

  const after = await readConversationSnapshot(request, env);
  const content = String(payload.content ?? payload.message ?? payload.body ?? payload.text ?? "").trim();
  const candidateIds = [...after.entries()]
    .filter(([id, signature]) => id && before.get(id) !== signature)
    .map(([id]) => id);

  if (!content || candidateIds.length === 0) return upstream;

  const origin = getApiProxyOrigin(env);
  const headers = new Headers({ "content-type": "application/json", accept: "application/json" });
  const authorization = request.headers.get("authorization");
  const cookie = request.headers.get("cookie");
  if (authorization) headers.set("authorization", authorization);
  if (cookie) headers.set("cookie", cookie);

  for (const conversationId of candidateIds) {
    try {
      const response = await fetch(new URL("/api/entities/Message/filter", origin), {
        method: "POST",
        headers,
        body: JSON.stringify({
          query: { conversation_id: conversationId },
          options: { sort: "-created_date", limit: 10 },
        }),
      });
      if (!response.ok) continue;

      const payload = (await response.json()) as {
        items?: Array<{ id?: string; content?: string; conversation_id?: string; created_date?: string }>;
      };
      const message = (payload.items ?? []).find((item) => {
        const createdAt = Date.parse(String(item.created_date ?? ""));
        return (
          String(item.content ?? "").trim() === content &&
          Number.isFinite(createdAt) &&
          createdAt >= startedAt
        );
      });
      if (message) {
        return jsonResponse({
          message_id: message.id,
          conversation_id: conversationId,
          recovered: true,
        });
      }
    } catch {
      // Continue with the other changed conversation candidates.
    }
  }

  return upstream;
}

function looksLikeFallbackAnswer(answer: string): boolean {
  const normalized = answer.trim().toLowerCase();
  return (
    normalized.includes("warming up") ||
    normalized.includes("could not reach the assistant") ||
    normalized.includes("didn't get a reply")
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

async function buildOpenAiFallbackResponse(request: Request, env: Env): Promise<Response | null> {
  const apiKey = (env.OPENAI_API_KEY ?? "").trim();
  if (!apiKey) return null;

  let payload: any;
  try {
    // request is already a pre-cloned copy — read it directly
    payload = await request.json();
  } catch {
    return null;
  }

  const userMessage = String(payload?.Message ?? "").trim();
  if (!userMessage) return null;

  const history = Array.isArray(payload?.History) ? payload.History : [];
  const messages = [
    {
      role: "system",
      content:
        "You are RavenChat for WiseRavenShare. Be concise, practical, and creator-focused.",
    },
    ...history
      .filter((h: any) => h && typeof h.Content === "string")
      .slice(-12)
      .map((h: any) => ({
        role: String(h.Role || "user").toLowerCase() === "assistant" ? "assistant" : "user",
        content: String(h.Content),
      })),
    { role: "user", content: userMessage },
  ];

  const openAiResponse = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages,
      temperature: 0.3,
    }),
  });

  if (!openAiResponse.ok) {
    return null;
  }

  const json = (await openAiResponse.json()) as any;
  const answer = String(json?.choices?.[0]?.message?.content ?? "").trim();
  if (!answer) return null;

  const conversationId =
    String(payload?.ConversationId ?? "").trim() ||
    (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : Date.now().toString(36));

  return jsonResponse({
    answer,
    conversationId,
  });
}

async function handleRavenAssistantChat(request: Request, url: URL, env: Env): Promise<Response> {
  // Clone BEFORE the body is consumed by the upstream proxy
  const requestCloneForFallback = request.clone();

  const upstream = await proxyApiRequest(request, url, env);

  if (!upstream.ok) {
    const fallback = await buildOpenAiFallbackResponse(requestCloneForFallback, env);
    return fallback ?? upstream;
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return upstream;
  }

  let data: any;
  try {
    data = await upstream.clone().json();
  } catch {
    return upstream;
  }

  const answer = String(data?.answer ?? data?.Answer ?? "").trim();
  if (!answer || !looksLikeFallbackAnswer(answer)) {
    return upstream;
  }

  const fallback = await buildOpenAiFallbackResponse(requestCloneForFallback, env);
  return fallback ?? upstream;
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

    if (isRavenAssistantChatRoute(request, url)) {
      return handleRavenAssistantChat(request, url, env);
    }

    if (isLegacySendMessageRoute(request, url)) {
      return handleLegacySendMessage(request, url, env);
    }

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

    if (isUpstreamProxyRoute(url)) {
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
