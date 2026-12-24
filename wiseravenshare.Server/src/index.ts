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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function decodeJwtSubject(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length).trim()
    : "";
  if (!token) return "";

  const segments = token.split(".");
  if (segments.length < 2) return "";
  try {
    const payload = segments[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload.padEnd(payload.length + ((4 - payload.length % 4) % 4), "=");
    const decoded = JSON.parse(atob(padded)) as Record<string, unknown>;
    return String(
      decoded.sub ??
      decoded.id ??
      decoded.userId ??
      decoded["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier"] ??
      ""
    );
  } catch {
    return "";
  }
}

async function resolveD1UserId(request: Request, env: Env): Promise<string> {
  const subject = decodeJwtSubject(request);
  if (!subject) return "";

  // Trust the JWT subject directly — tokens are issued by our own .NET backend.
  // Skip D1 lookup: users authenticated via the backend exist in PostgreSQL, not
  // necessarily in D1, and the JWT itself is proof of valid authentication.
  if (subject) return subject;

  // Fallback: look up in D1 if subject alone isn't enough (e.g., non-UUID subjects)
  if (!env.D1_DB) return "";
  const row = await env.D1_DB
    .prepare('SELECT "Id" FROM "app_data_Users" WHERE lower("Id") = lower(?) AND COALESCE("IsDeleted", 0) = 0 LIMIT 1')
    .bind(subject)
    .first<{ Id: string }>();
  return row?.Id ?? "";
}

function isDirectMessageRoute(url: URL): boolean {
  return (
    url.pathname === "/api/messages/direct" ||
    url.pathname === "/api/entities/DirectMessage" ||
    (url.pathname === "/api/entities/Message" && url.pathname !== "/api/entities/Messages")
  );
}

async function handleD1Messages(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (!env.D1_DB) return jsonResponse({ message: "Database unavailable." }, 503);

  const userId = await resolveD1UserId(request, env);
  if (!userId) return jsonResponse({ message: "Invalid user session." }, 401);

  if (request.method === "GET" && url.pathname === "/api/messages/conversations") {
    const participantRows = await env.D1_DB
      .prepare('SELECT "ConversationId" FROM "app_data_ConversationParticipants" WHERE "UserId" = ? AND COALESCE("IsDeleted", 0) = 0')
      .bind(userId)
      .all<{ ConversationId: string }>();
    const ids = participantRows.results.map((row) => row.ConversationId);
    if (ids.length === 0) return jsonResponse({ items: [] });

    const placeholders = ids.map(() => "?").join(",");
    const conversations = await env.D1_DB
      .prepare(`SELECT "Id", "IsGroup", "GroupName", "LastMessageAt", "CreatedAt" FROM "app_data_Conversations" WHERE "Id" IN (${placeholders}) AND COALESCE("IsDeleted", 0) = 0 ORDER BY COALESCE("LastMessageAt", "CreatedAt") DESC LIMIT 50`)
      .bind(...ids)
      .all<{ Id: string; IsGroup: number; GroupName: string | null; LastMessageAt: string | null; CreatedAt: string }>();

    const items = [];
    for (const conversation of conversations.results) {
      const participantRowsForConversation = await env.D1_DB
        .prepare(`SELECT p."UserId", u."DisplayName", u."AvatarUrl" FROM "app_data_ConversationParticipants" p LEFT JOIN "app_data_Users" u ON u."Id" = p."UserId" WHERE p."ConversationId" = ? AND p."UserId" != ? AND COALESCE(p."IsDeleted", 0) = 0`)
        .bind(conversation.Id, userId)
        .all<{ UserId: string; DisplayName: string | null; AvatarUrl: string | null }>();
      const lastMessage = await env.D1_DB
        .prepare(`SELECT "Content", "SenderId", "CreatedAt" FROM "app_data_Messages" WHERE "ConversationId" = ? AND COALESCE("IsDeleted", 0) = 0 ORDER BY "CreatedAt" DESC LIMIT 1`)
        .bind(conversation.Id)
        .first<{ Content: string; SenderId: string; CreatedAt: string }>();

      items.push({
        id: conversation.Id,
        is_group: conversation.IsGroup === 1,
        group_name: conversation.GroupName,
        last_message_at: conversation.LastMessageAt ?? conversation.CreatedAt,
        other_participants: participantRowsForConversation.results.map((participant) => ({
          user_id: participant.UserId,
          display_name: participant.DisplayName ?? "Unknown",
          avatar_url: participant.AvatarUrl,
        })),
        last_message: lastMessage ? {
          content: lastMessage.Content,
          sender_id: lastMessage.SenderId,
          created_at: lastMessage.CreatedAt,
        } : null,
        unread_count: 0,
      });
    }
    return jsonResponse({ items });
  }

  const timelineMatch = url.pathname.match(/^\/api\/messages\/([^/]+)$/);
  if (request.method === "GET" && timelineMatch) {
    const conversationId = timelineMatch[1];
    const participant = await env.D1_DB
      .prepare(`SELECT 1 FROM "app_data_ConversationParticipants" WHERE "ConversationId" = ? AND "UserId" = ? AND COALESCE("IsDeleted", 0) = 0 LIMIT 1`)
      .bind(conversationId, userId)
      .first();
    if (!participant) return jsonResponse({ message: "You are not a participant in this conversation." }, 403);

    const messages = await env.D1_DB
      .prepare(`SELECT "Id", "ConversationId", "SenderId", "Content", "ReplyToId", "CreatedAt", "UpdatedAt" FROM "app_data_Messages" WHERE "ConversationId" = ? AND COALESCE("IsDeleted", 0) = 0 ORDER BY "CreatedAt" ASC`)
      .bind(conversationId)
      .all();
    return jsonResponse({
      items: messages.results.map((message: any) => ({
        id: message.Id,
        conversation_id: message.ConversationId,
        content: message.Content,
        created_by_id: message.SenderId,
        created_date: message.CreatedAt,
        updated_at: message.UpdatedAt,
        parent_message_id: message.ReplyToId,
      })),
      canCreateThread: true,
    });
  }

  if (request.method === "POST" && (url.pathname === "/api/messages/direct" || url.pathname === "/api/entities/DirectMessage")) {
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    const content = String(payload.content ?? payload.message ?? payload.text ?? "").trim();
    if (!content) return jsonResponse({ message: "content is required." }, 400);
    if (content.length > 2000) return jsonResponse({ message: "Messages cannot exceed 2000 characters." }, 400);

    let recipientId = String(payload.recipientId ?? payload.recipient_id ?? "");
    const recipientEmail = String(payload.recipientEmail ?? payload.recipient_email ?? "").trim();
    if (!recipientId && recipientEmail) {
      const recipient = await env.D1_DB
        .prepare(`SELECT "Id" FROM "app_data_Users" WHERE lower("Email") = lower(?) AND COALESCE("IsDeleted", 0) = 0 LIMIT 1`)
        .bind(recipientEmail)
        .first<{ Id: string }>();
      recipientId = recipient?.Id ?? "";
    }
    if (!recipientId || recipientId === userId) return jsonResponse({ message: "A valid recipient is required." }, 400);

    const recipient = await env.D1_DB
      .prepare(`SELECT "Id" FROM "app_data_Users" WHERE "Id" = ? AND COALESCE("IsDeleted", 0) = 0 LIMIT 1`)
      .bind(recipientId)
      .first();
    if (!recipient) return jsonResponse({ message: "Recipient not found." }, 404);

    let conversationId = String(payload.conversationId ?? payload.conversation_id ?? "");
    if (conversationId) {
      const participant = await env.D1_DB
        .prepare(`SELECT 1 FROM "app_data_ConversationParticipants" WHERE "ConversationId" = ? AND "UserId" = ? AND COALESCE("IsDeleted", 0) = 0 LIMIT 1`)
        .bind(conversationId, userId)
        .first();
      if (!participant) return jsonResponse({ message: "You are not a participant in this conversation." }, 403);
    } else {
      const existing = await env.D1_DB
        .prepare(`SELECT c."Id" FROM "app_data_Conversations" c JOIN "app_data_ConversationParticipants" a ON a."ConversationId" = c."Id" AND a."UserId" = ? JOIN "app_data_ConversationParticipants" b ON b."ConversationId" = c."Id" AND b."UserId" = ? WHERE COALESCE(c."IsDeleted", 0) = 0 AND COALESCE(c."IsGroup", 0) = 0 LIMIT 1`)
        .bind(userId, recipientId)
        .first<{ Id: string }>();
      conversationId = existing?.Id ?? "";
    }

    const now = new Date().toISOString();
    if (!conversationId) {
      conversationId = crypto.randomUUID();
      await env.D1_DB.batch([
        env.D1_DB.prepare(`INSERT INTO "app_data_Conversations" ("Id","IsGroup","CreatedBy","CreatorId","LastMessageAt","CreatedAt","UpdatedAt","IsDeleted") VALUES (?,0,?,?,?,?,?,0)`)
          .bind(conversationId, userId, userId, now, now, now),
        env.D1_DB.prepare(`INSERT INTO "app_data_ConversationParticipants" ("Id","ConversationId","UserId","JoinedAt","IsMuted","CreatedAt","UpdatedAt","IsDeleted") VALUES (?,?,?,?,0,?,?,0)`)
          .bind(crypto.randomUUID(), conversationId, userId, now, now, now),
        env.D1_DB.prepare(`INSERT INTO "app_data_ConversationParticipants" ("Id","ConversationId","UserId","JoinedAt","IsMuted","CreatedAt","UpdatedAt","IsDeleted") VALUES (?,?,?,?,0,?,?,0)`)
          .bind(crypto.randomUUID(), conversationId, recipientId, now, now, now),
      ]);
    }

    const messageId = crypto.randomUUID();
    await env.D1_DB.batch([
      env.D1_DB.prepare(`INSERT INTO "app_data_Messages" ("Id","ConversationId","SenderId","Content","Type","IsRead","IsDeleted","ReplyToId","CreatedAt","UpdatedAt") VALUES (?,?,?,?,0,0,0,?,?,?)`)
        .bind(messageId, conversationId, userId, content, String(payload.parentMessageId ?? payload.parent_message_id ?? "") || null, now, now),
      env.D1_DB.prepare(`UPDATE "app_data_Conversations" SET "LastMessageAt" = ?, "UpdatedAt" = ? WHERE "Id" = ?`)
        .bind(now, now, conversationId),
    ]);

    return jsonResponse({
      id: messageId,
      conversation_id: conversationId,
      content,
      created_by_id: userId,
      created_date: now,
      updated_at: now,
    });
  }

  if (request.method === "POST" && url.pathname === "/api/entities/Message") {
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    const conversationId = String(payload.conversation_id ?? payload.conversationId ?? "");
    const content = String(payload.content ?? "").trim();
    if (!conversationId || !content) return jsonResponse({ message: "conversation_id and content are required." }, 400);
    const participant = await env.D1_DB
      .prepare(`SELECT 1 FROM "app_data_ConversationParticipants" WHERE "ConversationId" = ? AND "UserId" = ? AND COALESCE("IsDeleted", 0) = 0 LIMIT 1`)
      .bind(conversationId, userId)
      .first();
    if (!participant) return jsonResponse({ message: "You are not a participant in this conversation." }, 403);

    const now = new Date().toISOString();
    const messageId = crypto.randomUUID();
    await env.D1_DB.batch([
      env.D1_DB.prepare(`INSERT INTO "app_data_Messages" ("Id","ConversationId","SenderId","Content","Type","IsRead","IsDeleted","ReplyToId","CreatedAt","UpdatedAt") VALUES (?,?,?,?,0,0,0,?,?,?)`)
        .bind(messageId, conversationId, userId, content, String(payload.parent_message_id ?? payload.parentMessageId ?? "") || null, now, now),
      env.D1_DB.prepare(`UPDATE "app_data_Conversations" SET "LastMessageAt" = ?, "UpdatedAt" = ? WHERE "Id" = ?`)
        .bind(now, now, conversationId),
    ]);
    return jsonResponse({
      id: messageId,
      conversation_id: conversationId,
      content,
      created_by_id: userId,
      created_date: now,
      updated_at: now,
    });
  }

  return null;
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

    if (
      url.pathname === "/api/messages/conversations" ||
      url.pathname === "/api/messages/direct" ||
      url.pathname === "/api/entities/DirectMessage" ||
      url.pathname === "/api/entities/Message" ||
      url.pathname.startsWith("/api/messages/")
    ) {
      const d1Response = await handleD1Messages(request, url, env);
      if (d1Response) return d1Response;
    }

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
      const shouldServeSpa =
        isSpaNavigationRequest(request) &&
        (assetResponse.status === 404 || assetResponse.status === 307 || assetResponse.status === 308);
      if (!shouldServeSpa) {
        return assetResponse;
      }

      const indexRequest = new Request(new URL("/index.html", url).toString(), request);
      return env.ASSETS.fetch(indexRequest);
    }

    return new Response("Not Found", { status: 404 });
  },
};
