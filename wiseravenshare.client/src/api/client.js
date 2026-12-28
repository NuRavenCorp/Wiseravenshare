const ACCESS_TOKEN_KEY = "wiseravenshare_access_token";

const getApiBaseUrl = () => {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (configured) {
    const trimmed = configured.replace(/\/$/, "");
    if (typeof window !== "undefined") {
      try {
        const configuredUrl = new URL(trimmed);
        const configuredHost = configuredUrl.hostname.toLowerCase();
        const currentHost = window.location.hostname.toLowerCase();

        // Same-origin: configured host matches browser host — no prefix needed.
        if (configuredHost === currentHost) {
          return "";
        }

        // Internal/localhost hostnames that are unreachable from the browser — use same-origin.
        const isInternalHost =
          configuredHost.endsWith(".digitaloceanspaces.com") ||
          configuredHost === "localhost" ||
          configuredHost === "127.0.0.1" ||
          configuredHost === "0.0.0.0";
        if (isInternalHost) {
          return "";
        }

        // Legacy: wiseravenshare.com configured but running on wise-ravens.com
        const isCrossProjectRedirect =
          (configuredHost === "wiseravenshare.com" || configuredHost.endsWith(".wiseravenshare.com")) &&
          (currentHost === "wise-ravens.com" || currentHost.endsWith(".wise-ravens.com"));
        if (isCrossProjectRedirect && configuredHost !== "api.wiseravenshare.com") {
          return "";
        }
      } catch {
        return "";
      }
    }

    return trimmed;
  }

  if (typeof window !== "undefined" && window.location.port === "5173") {
    return "http://localhost:5242";
  }

  return "";
};

const API_BASE_URL = getApiBaseUrl();
const AUTH_ROUTE_PATHS = new Set(["/login", "/register"]);
const NURAVEN_LLM_API_BASE = (import.meta.env.VITE_NURAVEN_LLM_API_URL || "https://wise-ravens.com/api").replace(/\/+$/, "");
const KNOWLEDGE_SYNC_ENTITIES = new Set([
  "Post",
  "Comment",
  "Profile",
  "UserProfile",
  "Podcast",
  "LibraryItem",
  "Article",
  "MediaItem",
]);

const REFRESH_TOKEN_KEY = "wiseravenshare_refresh_token";

let inMemoryToken = null;

const readStoredToken = () => {
  if (typeof window === "undefined" || !window.localStorage) {
    return inMemoryToken;
  }

  return window.localStorage.getItem(ACCESS_TOKEN_KEY) || window.localStorage.getItem("token");
};

const readStoredRefreshToken = () => {
  if (typeof window === "undefined" || !window.localStorage) return null;
  return window.localStorage.getItem(REFRESH_TOKEN_KEY) || null;
};

const writeStoredRefreshToken = (token) => {
  if (typeof window === "undefined" || !window.localStorage) return;
  if (token) {
    window.localStorage.setItem(REFRESH_TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  }
};

const readNuRavenToken = () => {
  if (typeof window === "undefined" || !window.localStorage) {
    return inMemoryToken;
  }
  return (
    window.localStorage.getItem("nr_token") ||
    window.localStorage.getItem(ACCESS_TOKEN_KEY) ||
    window.localStorage.getItem("token")
  );
};

const writeStoredToken = (token) => {
  inMemoryToken = token || null;
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }

  if (token) {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, token);
    window.localStorage.setItem("token", token);
  } else {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
    window.localStorage.removeItem("token");
    writeStoredRefreshToken(null);
  }
};

export const resolveApiUrl = (path) => `${API_BASE_URL}${path}`;
export const resolveMediaUrl = (url) => {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  let cleanPath = url.startsWith("/") ? url : `/${url}`;
  if (cleanPath.startsWith("/avatar_")) {
    cleanPath = `/uploads/avatars${cleanPath}`;
  }
  return `${API_BASE_URL}${cleanPath}`;
};
const buildUrl = resolveApiUrl;

const parseResponseBody = async (response) => {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json();
  }

  const text = await response.text();
  return text ? { message: text } : null;
};

let refreshInFlightPromise = null;
let refreshFailedUntil = 0;

const isAuthRouteRequest = (path = "") =>
  typeof path === "string" && path.toLowerCase().startsWith("/api/auth/");

const refreshAccessToken = async () => {
  if (Date.now() < refreshFailedUntil) {
    return false;
  }

  if (refreshInFlightPromise) {
    return refreshInFlightPromise;
  }

  refreshInFlightPromise = (async () => {
    const storedRefreshToken = readStoredRefreshToken();
    try {
      const response = await fetch(buildUrl("/api/auth/refresh-token"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(storedRefreshToken ? { refreshToken: storedRefreshToken } : {}),
      });
      if (!response.ok) {
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          writeStoredToken(null);
          // Definitive auth failure — back off briefly to avoid hammering the endpoint.
          refreshFailedUntil = Date.now() + 15_000;
        } else {
          // Server/network error — shorter back-off so a transient hiccup doesn't
          // lock the user out of the planner for 2 minutes.
          refreshFailedUntil = Date.now() + 10_000;
        }
        return false;
      }

      const data = await parseResponseBody(response);
      const newToken = data?.token || data?.access_token;
      if (!newToken) {
        refreshFailedUntil = Date.now() + 15_000;
        return false;
      }

      refreshFailedUntil = 0;
      writeStoredToken(newToken);
      const newRefreshToken = data?.refreshToken || data?.refresh_token;
      if (newRefreshToken) {
        writeStoredRefreshToken(newRefreshToken);
      }
      return true;
    } catch {
      // Network / fetch error — short back-off.
      refreshFailedUntil = Date.now() + 10_000;
      return false;
    } finally {
      refreshInFlightPromise = null;
    }
  })();

  return refreshInFlightPromise;
};

const requestJson = async (path, options = {}) => {
  const { omitAuth = false, __retryAuth = false, ...fetchOptions } = options;
  const token = readStoredToken();
  const isFormData = typeof FormData !== "undefined" && fetchOptions.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(fetchOptions.headers || {}),
  };

  if (token && !omitAuth) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(buildUrl(path), {
    credentials: "include",
    ...fetchOptions,
    headers,
  });

  if (
    response.status === 401 &&
    token &&
    !omitAuth &&
    !__retryAuth &&
    !isAuthRouteRequest(path) &&
    (await refreshAccessToken())
  ) {
    return requestJson(path, { ...options, __retryAuth: true });
  }

  const data = await parseResponseBody(response);
  if (!response.ok) {
    const error = new Error(data?.message || `Request failed with status ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
};

const ANON_CLIENT_ID_KEY = "wiseravenshare_anon_client_id";

export const getOrCreateClientAnonId = () => {
  if (typeof window === "undefined" || !window.localStorage) {
    return "00000000-0000-0000-0000-000000000001";
  }
  let id = window.localStorage.getItem(ANON_CLIENT_ID_KEY);
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : "10000000-1000-4000-8000-100000000001";
    try {
      window.localStorage.setItem(ANON_CLIENT_ID_KEY, id);
    } catch {}
  }
  return id;
};

const request = async (path, options = {}) => {
  const { omitAuth = false, __retryAuth = false, ...fetchOptions } = options;
  const token = readStoredToken();
  const isFormData = typeof FormData !== "undefined" && fetchOptions.body instanceof FormData;
  const anonId = getOrCreateClientAnonId();
  const headers = {
    "X-Anonymous-User": anonId,
    ...(isFormData ? {} : {}),
    ...(fetchOptions.headers || {}),
  };

  if (token && !omitAuth) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(buildUrl(path), {
    credentials: "include",
    ...fetchOptions,
    headers,
  });

  if (
    response.status === 401 &&
    token &&
    !omitAuth &&
    !__retryAuth &&
    !isAuthRouteRequest(path) &&
    (await refreshAccessToken())
  ) {
    return request(path, { ...options, __retryAuth: true });
  }

  const data = await parseResponseBody(response);
  if (!response.ok) {
    const error = new Error(data?.message || `Request failed with status ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
};

const requestBlob = async (path, options = {}) => {
  const { omitAuth = false, __retryAuth = false, ...fetchOptions } = options;
  const token = readStoredToken();
  const headers = { Accept: "audio/mpeg, application/json;q=0.9, */*;q=0.8", ...(fetchOptions.headers || {}) };
  if (token && !omitAuth) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(buildUrl(path), { credentials: "include", ...fetchOptions, headers });
  if (
    response.status === 401 &&
    token &&
    !omitAuth &&
    !__retryAuth &&
    !isAuthRouteRequest(path) &&
    (await refreshAccessToken())
  ) {
    return requestBlob(path, { ...options, __retryAuth: true });
  }
  if (!response.ok) {
    const data = await parseResponseBody(response);
    const error = new Error(data?.message || `Request failed with status ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return response.blob();
};

const queueKnowledgeIngest = ({ entityName, action, record }) => {
  if (!KNOWLEDGE_SYNC_ENTITIES.has(String(entityName))) {
    return;
  }

  const token = readNuRavenToken();
  if (!token || !record) {
    return;
  }

  const id = record.id || record.Id || "unknown";
  const title = `WiseRavenShare ${entityName} ${action} ${id}`;
  const content = JSON.stringify(
    {
      entity: entityName,
      action,
      capturedAt: new Date().toISOString(),
      payload: record,
    },
    null,
    2
  );

  void fetch(`${NURAVEN_LLM_API_BASE}/assistant/knowledge/ingest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title,
      content,
      source: "wiseravenshare_entity_sync",
      sourceUrl: typeof window !== "undefined" ? `${window.location.origin}` : null,
      category: "wiseravenshare_data",
      tags: ["wiseravenshare", "entity", String(entityName).toLowerCase(), String(action).toLowerCase()],
      note: "Automatic knowledge sync from WiseRavenShare",
    }),
  }).catch(() => {});
};

const normalizeSameOriginPath = (candidateUrl, origin) => {
  if (candidateUrl.origin !== origin) {
    return "/";
  }

  const path = `${candidateUrl.pathname}${candidateUrl.search}${candidateUrl.hash}`;
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    return "/";
  }

  return path || "/";
};

const sanitizeReturnToForLogin = (rawTarget, depth = 0) => {
  if (typeof window === "undefined") {
    return "/";
  }

  if (depth > 6) {
    return "/";
  }

  try {
    const origin = window.location.origin;
    const target = new URL(rawTarget || window.location.href, origin);
    const normalizedPathname = target.pathname.toLowerCase().replace(/\/+$/, "") || "/";

    if (AUTH_ROUTE_PATHS.has(normalizedPathname)) {
      const nested = target.searchParams.get("returnTo");
      return nested ? sanitizeReturnToForLogin(nested, depth + 1) : "/";
    }

    target.searchParams.delete("returnTo");
    target.searchParams.delete("from_url");
    return normalizeSameOriginPath(target, origin);
  } catch {
    return "/";
  }
};

const uploadViaMediaController = async (
  file,
  {
    destinationFolder = "",
    title = "",
    description = "",
    publishToYouTube = false,
    publishToTikTok = false,
    publishToFacebook = false,
    youtubeChannelOrEmail = "",
    tiktokUsername = "",
    facebookPageOrProfile = "",
  } = {}
) => {
  if (!file) {
    throw new Error("No file provided for upload.");
  }

  const body = new FormData();
  body.append("file", file);
  body.append("destinationFolder", destinationFolder);
  body.append("title", title || file.name?.replace(/\.[^/.]+$/, "") || "Upload");
  body.append("description", description || "");
  body.append("publishToYouTube", publishToYouTube ? "true" : "false");
  body.append("publishToTikTok", publishToTikTok ? "true" : "false");
  body.append("publishToFacebook", publishToFacebook ? "true" : "false");
  body.append("YouTubeChannelOrEmail", youtubeChannelOrEmail || "");
  body.append("TikTokUsername", tiktokUsername || "");
  body.append("FacebookPageOrProfile", facebookPageOrProfile || "");

  const data = await request("/api/media/upload", { method: "POST", body });
  const mediaUrl = data?.mediaUrl || data?.filePath || data?.file?.mediaUrl || "";

  return {
    ...data,
    mediaUrl,
    file_url: mediaUrl,
    file_uri: mediaUrl,
  };
};

const resolveUploadedMediaUrl = (payload) => {
  if (!payload || typeof payload !== "object") return "";
  return (
    payload.mediaUrl ||
    payload.media_url ||
    payload.filePath ||
    payload.file_path ||
    payload.file?.mediaUrl ||
    payload.file?.media_url ||
    payload.file_url ||
    payload.file_uri ||
    payload.videoUrl ||
    payload.video_url ||
    payload.video?.videoUrl ||
    payload.video?.video_url ||
    payload.video?.mediaUrl ||
    payload.video?.media_url ||
    payload.source ||
    payload.source_url ||
    ""
  );
};

const FUNCTION_ROUTE_ALIASES = {
  SocialCrossPost: "social-cross-posts",
  ListMusicAnalyses: "list-music-analysis",
};

const toKebabCase = (value = "") =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();

const invokeFunction = async (name, payload = {}) => {
  const routeCandidates = Array.from(
    new Set([
      FUNCTION_ROUTE_ALIASES[name] || "",
      toKebabCase(name),
      name,
    ].filter(Boolean))
  );

  let lastError = null;
  for (const route of routeCandidates) {
    try {
      const data = await requestJson(`/api/functions/${encodeURIComponent(route)}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return { data };
    } catch (error) {
      lastError = error;
      const conversationId = payload.conversationId ?? payload.conversation_id;
      if (
        toKebabCase(name) === "send-message" &&
        conversationId &&
        error?.status >= 500
      ) {
        const created = await requestJson("/api/entities/Message", {
          method: "POST",
          body: JSON.stringify({
            conversation_id: conversationId,
            content: payload.content ?? payload.message ?? payload.body ?? payload.text,
            parent_message_id: payload.parentMessageId ?? payload.parent_message_id,
          }),
        });
        return { data: created };
      }
      if (error?.status !== 404) {
        throw error;
      }
    }
  }

  throw lastError || new Error(`Function '${name}' is unavailable.`);
};

const entityClient = (entityName) => ({
  async filter(query = {}, options = {}) {
    const data = await requestJson(`/api/entities/${encodeURIComponent(entityName)}/filter`, {
      method: "POST",
      body: JSON.stringify({ query, options }),
    });
    if (Array.isArray(data)) {
      return { items: data };
    }
    return data || { items: [] };
  },
  async count(query = {}) {
    const data = await requestJson(`/api/entities/${encodeURIComponent(entityName)}/count`, {
      method: "POST",
      body: JSON.stringify({ query }),
    });
    if (typeof data === "number") {
      return data;
    }
    return data?.count ?? data?.total ?? 0;
  },
  async aggregate(options = {}) {
    return requestJson(`/api/entities/${encodeURIComponent(entityName)}/aggregate`, {
      method: "POST",
      body: JSON.stringify(options),
    });
  },
  async get(id) {
    return requestJson(`/api/entities/${encodeURIComponent(entityName)}/${encodeURIComponent(id)}`, {
      method: "GET",
    });
  },
  async create(payload) {
    if (String(entityName || "").toLowerCase() === "post") {
      const createdPost = await requestJson("/api/posts", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      queueKnowledgeIngest({ entityName: "Post", action: "create", record: createdPost });
      return createdPost;
    }
    const created = await requestJson(`/api/entities/${encodeURIComponent(entityName)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    queueKnowledgeIngest({ entityName, action: "create", record: created });
    return created;
  },
  async update(id, payload) {
    const updated = await requestJson(`/api/entities/${encodeURIComponent(entityName)}/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    queueKnowledgeIngest({ entityName, action: "update", record: updated });
    return updated;
  },
  async updateMany(filter, update) {
    return requestJson(`/api/entities/${encodeURIComponent(entityName)}/bulk`, {
      method: "PATCH",
      body: JSON.stringify({ filter, update }),
    });
  },
  async delete(id) {
    return requestJson(`/api/entities/${encodeURIComponent(entityName)}/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
  subscribe(handler) {
    if (entityName !== "LiveStream" || typeof handler !== "function") {
      return () => {};
    }

    let disposed = false;
    const seen = new Map();

    const pump = async () => {
      if (disposed) return;
      try {
        const snapshot = await requestJson(`/api/entities/${encodeURIComponent(entityName)}/filter`, {
          method: "POST",
          body: JSON.stringify({ query: {}, options: { limit: 100, sort: "-updated_date" } }),
        });

        const items = Array.isArray(snapshot)
          ? snapshot
          : (Array.isArray(snapshot?.items) ? snapshot.items : []);

        for (const item of items) {
          const id = String(item?.id || "");
          if (!id) continue;
          const signature = [
            item?.status || "",
            item?.chunk_sequence || 0,
            item?.current_chunk_uri || "",
            item?.updated_date || "",
          ].join("|");
          const previous = seen.get(id);
          seen.set(id, signature);
          if (previous !== undefined && previous !== signature) {
            handler({ type: "update", data: item });
          }
        }
      } catch {
        // Keep polling silently; callers already handle missing updates.
      }
    };

    const interval = window.setInterval(pump, 3000);
    void pump();
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  },
});

const entityProxy = new Proxy(
  {},
  {
    get: (_, entityName) => entityClient(entityName),
  }
);

export const apiClient = {
  requestJson,
  /** Returns true when a JWT access token is currently stored in this browser session. */
  hasStoredToken() {
    return Boolean(readStoredToken());
  },
  podcastAudio: {
    convertForBrowser(trackId) {
      return requestBlob(`/api/ravensight/media/music/${encodeURIComponent(trackId)}/browser-compatible`, { method: "GET" });
    },
    /** Verify AssemblyAI API key connectivity (no audio needed). */
    warm(options = {}) {
      return requestJson("/api/podcast-audio/assemblyai/warm", {
        method: "POST",
        body: JSON.stringify({ speechModel: options.speechModel || "universal-3-5-pro" }),
      });
    },
    /**
     * Transcribe an uploaded file via AssemblyAI Sync API (sync.assemblyai.com).
     * No 120-second cap -- handles songs up to 20 minutes.
     * Returns { text, words[], word_count, transcript_id, audio_duration_seconds, ... }
     * words[i] = { word, start (s), end (s), confidence }  -- unaligned words filtered out.
     *
     * Options:
     *   speechModel       -- default "universal-3-5-pro"
     *   timestamps        -- default true (word-level, opt-in per docs)
     *   speakerLabels     -- default false
     *   extractAudioFirst -- default false; set true for karaoke (ffmpeg 16kHz mono WAV pre-pass)
     */
    transcribeFile(file, options = {}) {
      const body = new FormData();
      body.append("audioFile", file);
      body.append("speechModel", options.speechModel || "universal-3-5-pro");
      body.append("timestamps", String(options.timestamps ?? true));
      body.append("speakerLabels", String(options.speakerLabels ?? false));
      body.append("extractAudioFirst", String(options.extractAudioFirst ?? false));
      return requestJson("/api/podcast-audio/assemblyai/transcribe", { method: "POST", body });
    },
    /**
     * Transcribe a public audio/video URL via AssemblyAI Sync API.
     * The service downloads the URL locally then posts to sync.assemblyai.com.
     */
    transcribeUrl(audioUrl, options = {}) {
      return requestJson("/api/podcast-audio/assemblyai/transcribe-url", {
        method: "POST",
        body: JSON.stringify({
          audioUrl,
          speechModel: options.speechModel || "universal-3-5-pro",
          timestamps: options.timestamps ?? true,
          speakerLabels: options.speakerLabels ?? false,
          extractAudioFirst: options.extractAudioFirst ?? false,
        }),
      });
    },
    /**
     * Translate a completed transcript (separate from transcription).
     * Translation is NOT part of the Sync API. Returns translated_texts[lang].
     * Note: translated text does NOT carry word-level timing.
     */
    translateTranscript(transcriptId, targetLanguages = ["en"], formal = false) {
      return requestJson("/api/podcast-audio/assemblyai/translate", {
        method: "POST",
        body: JSON.stringify({ transcriptId, targetLanguages, formal }),
      });
    },
    // Legacy aliases kept for backward compat
    warmAssemblyAi: function(opts) { return this.warm(opts); },
    warmAssemblyAiSync: function(opts) { return this.warm(opts); },
    syncTranscribeFile: function(file, opts) { return this.transcribeFile(file, opts); },
    syncTranscribeUrl: function(url, opts) { return this.transcribeUrl(url, opts); },
  },
  posts: {
    feed(page = 1, pageSize = 20) {
      return requestJson(`/api/posts/feed?page=${page}&pageSize=${pageSize}`, { method: "GET" });
    },
    rankedFeed(viewerId, pageSize = 40, windowDays = 30) {
      const query = new URLSearchParams({
        viewer_id: String(viewerId || ""),
        page_size: String(pageSize),
        window_days: String(windowDays),
      });
      return requestJson(`/api/python-matrix/post/feed/ranked?${query.toString()}`, { method: "GET" });
    },
    createThread(payload) {
      return requestJson("/api/posts/threads", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    trending(count = 20) {
      return requestJson(`/api/posts/trending?count=${count}`, { method: "GET" });
    },
    userPosts(userId, page = 1, pageSize = 20) {
      return requestJson(`/api/posts/user/${encodeURIComponent(userId)}?page=${page}&pageSize=${pageSize}`, { method: "GET" });
    },
    like(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/like`, { method: "POST" });
    },
    unlike(postId) {
      const encodedId = encodeURIComponent(postId);
      return requestJson(`/api/posts/${encodedId}/like`, { method: "DELETE" }).catch((error) => {
        if (![400, 404, 405].includes(error?.status)) {
          throw error;
        }
        return requestJson(`/api/posts/${encodedId}/unlike`, { method: "POST" });
      });
    },
    repost(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/repost`, { method: "POST" });
    },
    unrepost(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/repost`, { method: "DELETE" });
    },
    share(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/share`, { method: "POST" });
    },
    delete(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}`, { method: "DELETE" });
    },
    comments(postId, page = 1, pageSize = 100) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/comments?page=${encodeURIComponent(String(page))}&pageSize=${encodeURIComponent(String(pageSize))}`, { method: "GET" });
    },
    addComment(postId, payload = {}) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/comments`, {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    likeComment(commentId) {
      return requestJson(`/api/posts/comments/${encodeURIComponent(commentId)}/like`, { method: "POST" });
    },
    unlikeComment(commentId) {
      const encodedId = encodeURIComponent(commentId);
      return requestJson(`/api/posts/comments/${encodedId}/like`, { method: "DELETE" }).catch((error) => {
        if (![400, 404, 405].includes(error?.status)) {
          throw error;
        }
        return requestJson(`/api/posts/comments/${encodedId}/unlike`, { method: "POST" });
      });
    },
    notInterested(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/not-interested`, { method: "POST" });
    },
    hideAuthor(postId) {
      return requestJson(`/api/posts/${encodeURIComponent(postId)}/hide-author`, { method: "POST" });
    },
  },
  auth: {
    setToken(token) {
      if (!token) {
        return;
      }
      writeStoredToken(token);
    },
    clearToken() {
      writeStoredToken(null);
    },
    async loginViaEmailPassword(identifier, password) {
      const loginIdentifier = String(identifier || "").trim();
      const data = await requestJson("/api/auth/login", {
        method: "POST",
        omitAuth: true,
        body: JSON.stringify({
          email: loginIdentifier,
          usernameOrEmail: loginIdentifier,
          password,
        }),
      });
      const token = data?.token || data?.access_token;
      if (token) {
        writeStoredToken(token);
      }
      const refreshToken = data?.refreshToken || data?.refresh_token;
      if (refreshToken) {
        writeStoredRefreshToken(refreshToken);
      }
      return {
        access_token: token,
        user: data?.user || null,
      };
    },
    async register(payload) {
      return requestJson("/api/auth/register", {
        method: "POST",
        omitAuth: true,
        body: JSON.stringify(payload),
      });
    },
    async checkUsername(handle) {
      if (!handle || handle.trim().length < 3) {
        return { available: false, suggestion: null, reason: "Too short" };
      }
      return requestJson(`/api/auth/check-username?handle=${encodeURIComponent(handle.trim())}`, {
        method: "GET",
      });
    },
    async me() {
      const verifyWithToken = async (token) => requestJson("/api/auth/verify", {
        method: "POST",
        body: JSON.stringify({ token }),
      });

      let token = readStoredToken();

      // No token stored — no point hitting the server.
      if (!token) {
        throw new Error("Not authenticated.");
      }

      let data = null;
      try {
        data = await verifyWithToken(token);
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) {
          // Access token is expired/invalid — attempt one silent refresh.
          const refreshed = await refreshAccessToken();
          if (refreshed) {
            token = readStoredToken();
            if (token) {
              // Throws if still invalid; callers handle that.
              data = await verifyWithToken(token);
            } else {
              throw new Error("Not authenticated.");
            }
          } else {
            throw error;
          }
        } else {
          throw error;
        }
      }

      const user = data?.user || null;
      if (!user) {
        return null;
      }

      const accessScope = typeof data?.accessScope === "string" ? data.accessScope : "";
      const teamRole = typeof data?.teamRole === "string" ? data.teamRole : "";
      const adminPassActive = data?.adminPassActive === true;
      const role = typeof user?.role === "string" ? user.role.toLowerCase() : "";
      const isAdmin = adminPassActive || accessScope.toLowerCase() === "admin" || role === "admin";

      return {
        ...user,
        accessScope,
        teamRole,
        adminPassActive,
        isAdmin,
      };
    },
    async isAuthenticated() {
      try {
        const user = await this.me();
        return Boolean(user);
      } catch {
        return false;
      }
    },
    async tryRefreshToken() {
      return refreshAccessToken();
    },
    redirectToLogin(nextUrl) {
      if (typeof window === "undefined") {
        return;
      }
      const returnTo = sanitizeReturnToForLogin(nextUrl);
      const loginUrl = new URL("/login", window.location.origin);
      if (returnTo !== "/") {
        loginUrl.searchParams.set("returnTo", returnTo);
      }

      const currentUrl = window.location.href;
      const nextLoginUrl = loginUrl.toString();
      if (currentUrl !== nextLoginUrl) {
        window.location.href = nextLoginUrl;
      }
    },
    async logout(redirectUrl) {
      try {
        await requestJson("/api/auth/logout", { method: "POST" });
      } finally {
        writeStoredToken(null);
      }
      if (typeof window !== "undefined" && redirectUrl) {
        window.location.href = redirectUrl;
      }
    },
    loginWithProvider(provider, fromUrl = "/") {
      if (typeof window === "undefined") {
        return;
      }
      const returnUrl = new URL(fromUrl, window.location.origin).toString();
      window.location.href = buildUrl(`/api/auth/oauth/${encodeURIComponent(provider)}/start?returnUrl=${encodeURIComponent(returnUrl)}`);
    },
    resetPasswordRequest(email) {
      return requestJson("/api/auth/reset-password-request", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },
    resetPassword({ resetToken, newPassword }) {
      return requestJson("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
    },
    changePassword({ currentPassword, newPassword }) {
      return requestJson("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    },
  },
  users: {
    getById(id) {
      return requestJson(`/api/users/${encodeURIComponent(id)}`, { method: "GET" });
    },
    updateProfile(id, payload) {
      return requestJson(`/api/users/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    },
    async uploadAvatar(id, file) {
      const formData = new FormData();
      formData.append("file", file);
      const targetId = id || "me";
      const normalizeUploadResponse = (payload, fallbackUrl = "") => {
        const avatarUrl = payload?.avatarUrl || payload?.avatar || payload?.filePath || payload?.mediaUrl || fallbackUrl || "";
        return {
          avatarUrl,
          avatar: avatarUrl,
          fileName: payload?.fileName || (avatarUrl ? avatarUrl.split("/").pop() : ""),
          saved: Boolean(payload?.saved ?? avatarUrl),
        };
      };

      try {
        const res = await requestJson(`/api/users/${encodeURIComponent(targetId)}/avatar`, {
          method: "POST",
          body: formData,
        });
        return normalizeUploadResponse(res);
      } catch (err) {
        if (!String(targetId).trim().toLowerCase().startsWith("me")) {
          try {
            const aliasRes = await requestJson("/api/users/avatar", {
              method: "POST",
              body: formData,
            });
            return normalizeUploadResponse(aliasRes);
          } catch {
            // Continue to auth-aware fallback below.
          }
        }

        if (readStoredToken()) {
          throw err;
        }

        // Guest fallback (no authenticated user to persist profile avatar against).
        const mediaRes = await uploadViaMediaController(file, {
          title: "avatar",
          destinationFolder: "avatars",
        });
        return normalizeUploadResponse(null, mediaRes?.mediaUrl || mediaRes?.filePath || mediaRes?.file_url || "");
      }
    },
    async getSavedAvatars(id = "me") {
      try {
        return await requestJson(`/api/users/${encodeURIComponent(id)}/avatars`, { method: "GET" });
      } catch {
        return [];
      }
    },
    async selectAvatar(id = "me", payload = {}) {
      return requestJson(`/api/users/${encodeURIComponent(id)}/avatar/select`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    async deleteAvatar(id = "me", fileName) {
      return requestJson(`/api/users/${encodeURIComponent(id)}/avatars/${encodeURIComponent(fileName)}`, {
        method: "DELETE",
      });
    },
  },
  app: {
    async getPublicSettings() {
      return {
        id: "wiseravenshare-local",
        public_settings: {},
      };
    },
  },
  pythonMatrix: {
    health() {
      return requestJson("/api/python-matrix/health", {
        method: "GET",
      });
    },
    databaseHealth() {
      return requestJson("/api/python-matrix/health/db", {
        method: "GET",
      });
    },
    history(limit = 10) {
      const query = new URLSearchParams({ limit: String(limit) });
      return requestJson(`/api/python-matrix/history?${query.toString()}`, {
        method: "GET",
      });
    },
    transpose(payload) {
      return requestJson("/api/python-matrix/transpose", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    multiply(payload) {
      return requestJson("/api/python-matrix/multiply", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    rankedPostFeed(viewerId, pageSize = 40, windowDays = 30) {
      const query = new URLSearchParams({
        viewer_id: String(viewerId || ""),
        page_size: String(pageSize),
        window_days: String(windowDays),
      });
      return requestJson(`/api/python-matrix/post/feed/ranked?${query.toString()}`, {
        method: "GET",
      });
    },
    engagementAction(payload) {
      return requestJson("/api/python-matrix/engagement/action", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    trackPartial(payload) {
      return requestJson("/api/python-matrix/engagement/partials/track", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    scorePost(payload) {
      return requestJson("/api/python-matrix/engagement/posts/score", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
  },
  live: {
    agoraToken(channelName, uid = 0, role = "publisher") {
      const query = new URLSearchParams({
        channelName: String(channelName || ""),
        uid: String(uid),
        role: String(role || "publisher"),
      });
      return requestJson(`/api/live/agora/token?${query.toString()}`, {
        method: "GET",
      });
    },
    active(limit = 20) {
      return requestJson(`/api/live/active?limit=${encodeURIComponent(limit)}`, { method: "GET" });
    },
    iceServers() {
      return requestJson("/api/live/ice-servers", { method: "GET" });
    },
    thumbnailUrl(streamId) {
      return `/api/live/${encodeURIComponent(streamId)}/thumbnail.jpg`;
    },
    start(streamId, payload = {}) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/start`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    presignSegment(streamId, payload = {}) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/segments/presign`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    confirmSegment(streamId, segmentIndex) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/segments/${encodeURIComponent(String(segmentIndex))}/confirm`, {
        method: "POST",
      });
    },
    end(streamId) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/end`, {
        method: "POST",
      });
    },
    delete(streamId) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}`, {
        method: "DELETE",
      });
    },
    feed(viewerId, limit = 50) {
      const query = new URLSearchParams({
        viewer_id: String(viewerId || ""),
        limit: String(limit),
      });
      return requestJson(`/api/live/feed?${query.toString()}`, {
        method: "GET",
      });
    },
    keep(streamId) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/keep`, {
        method: "POST",
      });
    },
    message(streamId, text) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/message`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
    },
    expiry(streamId, userId) {
      const query = new URLSearchParams({ user_id: String(userId || "") });
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/expiry?${query.toString()}`, {
        method: "GET",
      });
    },
    join(streamId) {
      return requestJson(`/api/live/${encodeURIComponent(streamId)}/join`, {
        method: "POST",
      });
    },
  },
  ravensightMedia: {
    backup() {
      return requestJson("/api/ravensight/media/backup", { method: "POST" });
    },
    uploadMedia(file, fields = {}) {
      if (!file) {
        throw new Error("No file provided for upload.");
      }

      const extension = file.name?.split(".").pop()?.toLowerCase() || "";
      const isVideo = file.type?.startsWith("video/")
        || ["mp4", "mov", "webm", "m4v", "avi", "mkv", "mpg", "mpeg", "3gp", "3g2", "ts", "m2ts", "hevc", "h264", "h265", "qt", "wmv"].includes(extension);
      const isMusic = file.type?.startsWith("audio/")
        || ["mp3", "wav", "m4a", "aac", "flac", "ogg", "wma", "aiff", "aif", "oga", "opus", "caf"].includes(extension);
      const isPhoto = file.type?.startsWith("image/")
        || ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tif", "tiff", "avif", "jfif"].includes(extension);

      if (isVideo) {
        return apiClient.ravensightMedia.uploadVideo(file, fields);
      }
      if (isMusic) {
        return apiClient.ravensightMedia.uploadMusic(file, fields);
      }
      if (isPhoto) {
        return apiClient.ravensightMedia.uploadPhoto(file, {
          ...fields,
          caption: fields.caption || fields.title || file.name?.replace(/\.[^/.]+$/, "") || "",
        });
      }

      return uploadViaMediaController(file, fields);
    },
    listMusic() {
      return requestJson("/api/ravensight/media/music", { method: "GET" });
    },
    streamMusic(trackId) {
      return requestBlob(`/api/ravensight/media/music/${encodeURIComponent(trackId)}/stream`, { method: "GET" });
    },
    uploadMusic(file, fields = {}) {
      const body = new FormData();
      body.append("file", file);
      body.append("File", file);
      body.append("title", fields.title || file.name.replace(/\.[^/.]+$/, ""));
      body.append("artist", fields.artist || "");
      body.append("album", fields.album || "");
      body.append("genre", fields.genre || "");
      body.append("destinationFolder", fields.destinationFolder || "my-library");
      if (fields.fingerprint) body.append("fingerprint", fields.fingerprint);
      return request("/api/ravensight/media/music/save", { method: "POST", body });
    },
    deleteMusic(trackId) {
      return requestJson(`/api/ravensight/media/music/${encodeURIComponent(trackId)}`, { method: "DELETE" });
    },
    updateMusicInfo(trackId, info = {}) {
      return requestJson(`/api/ravensight/media/music/${encodeURIComponent(trackId)}/info`, {
        method: "PATCH",
        body: JSON.stringify(info),
      });
    },
    listVideos() {
      return requestJson("/api/ravensight/media/videos", { method: "GET" });
    },
    uploadVideo(file, fields = {}) {
      const body = new FormData();
      body.append("file", file);
      body.append("File", file);
      body.append("title", fields.title || file.name.replace(/\.[^/.]+$/, ""));
      body.append("description", fields.description || "");
      body.append("destinationFolder", fields.destinationFolder || "my-library");
      body.append("privacy", fields.privacy || "unlisted");
      body.append("storageMode", fields.storageMode || "permanent");
      body.append("isPermanent", fields.isPermanent === false ? "false" : "true");
      return request("/api/ravensight/media/videos/save", { method: "POST", body }).then((data) => {
        const mediaUrl = resolveUploadedMediaUrl(data);
        return {
          ...data,
          mediaUrl,
          file_url: mediaUrl,
          file_uri: mediaUrl,
          file: {
            ...(data?.file || {}),
            mediaUrl: data?.file?.mediaUrl || mediaUrl,
          },
        };
      });
    },
    deleteVideo(videoId) {
      return requestJson(`/api/ravensight/media/videos/${encodeURIComponent(videoId)}`, { method: "DELETE" });
    },
    listPhotos(limit = 100) {
      return requestJson(`/api/ravensight/media/photos?limit=${encodeURIComponent(String(limit))}`, { method: "GET" });
    },
    uploadPhoto(file, fields = {}) {
      const body = new FormData();
      body.append("file", file);
      body.append("caption", fields.caption || file.name.replace(/\.[^/.]+$/, ""));
      body.append("destinationFolder", fields.destinationFolder || "");
      return request("/api/ravensight/media/photos/save", { method: "POST", body });
    },
    deletePhoto(photoId) {
      return requestJson(`/api/ravensight/media/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" });
    },
  },
  karaoke: {
    getCatalog({ genre, status, includeExternal = true, page = 1, pageSize = 60 } = {}) {
      const q = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (genre && String(genre).toLowerCase() !== "all") q.set("genre", genre);
      if (status) q.set("status", status);
      if (includeExternal) q.set("includeExternal", "true");
      return requestJson(`/api/karaoke/db-catalog?${q.toString()}`, { method: "GET" });
    },
    getGenres() {
      return requestJson("/api/karaoke/db-catalog/genres", { method: "GET" });
    },
    adminDbDump({ page = 1, pageSize = 200, includePlays = true, playsLimit = 200 } = {}) {
      const q = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        includePlays: includePlays ? "true" : "false",
        playsLimit: String(playsLimit),
      });
      return requestJson(`/api/karaoke/admin/db-dump?${q.toString()}`, { method: "GET" });
    },
    getLyrics({ artist, title, album, duration } = {}) {
      const q = new URLSearchParams();
      if (artist) q.set("artist", artist);
      if (title)  q.set("title",  title);
      if (album)  q.set("album",  album);
      if (duration) q.set("duration", String(duration));
      return requestJson(`/api/karaoke/lyrics?${q.toString()}`, { method: "GET" });
    },
    // ── Song file library (local bucket → future cloud) ──────────────────
    songs: {
      upload(file, { title, artist, album, genre, language, year, isPublic = false } = {}) {
        const body = new FormData();
        body.append("file", file);
        if (title)    body.append("title",    title);
        if (artist)   body.append("artist",   artist);
        if (album)    body.append("album",    album);
        if (genre)    body.append("genre",    genre);
        if (language) body.append("language", language);
        if (year)     body.append("year",     String(year));
        body.append("isPublic", isPublic ? "true" : "false");
        return requestJson("/api/karaoke/songs", { method: "POST", body });
      },
      list({ page = 1, pageSize = 40, includePublic = false } = {}) {
        const q = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
        if (includePublic) q.set("includePublic", "true");
        return requestJson(`/api/karaoke/songs?${q.toString()}`, { method: "GET" });
      },
      getById(id) {
        return requestJson(`/api/karaoke/songs/${encodeURIComponent(id)}`, { method: "GET" });
      },
      streamUrl(id) {
        return `/api/karaoke/songs/${encodeURIComponent(id)}/stream`;
      },
      update(id, payload) {
        return requestJson(`/api/karaoke/songs/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      },
      delete(id) {
        const encodedId = encodeURIComponent(id);
        return requestJson(`/api/karaoke/songs/${encodedId}`, { method: "DELETE" })
          .catch((error) => {
            if (![400, 404, 405].includes(error?.status)) throw error;
            return requestJson(`/api/karaoke/songs/${encodedId}/delete`, { method: "POST" });
          });
      },
      process(id) {
        return requestJson(`/api/karaoke/songs/${encodeURIComponent(id)}/process`, { method: "POST" });
      },
      processingStatus(id, jobId) {
        const q = jobId ? `?jobId=${encodeURIComponent(jobId)}` : "";
        return requestJson(`/api/karaoke/songs/${encodeURIComponent(id)}/processing-status${q}`, { method: "GET" });
      },
    },
    uploadPerformance(jobId, recording, {
      latencyOffsetMs = 0,
      pitchSemitones = 0,
      durationSeconds = 0,
      songTitle = "",
      artistName = "",
    } = {}) {
      const body = new FormData();
      body.append("recording", recording);
      body.append("latencyOffsetMs", String(latencyOffsetMs));
      body.append("pitchSemitones", String(pitchSemitones));
      body.append("durationSeconds", String(durationSeconds));
      if (songTitle) body.append("songTitle", songTitle);
      if (artistName) body.append("artistName", artistName);
      return requestJson(`/api/karaoke/${encodeURIComponent(jobId)}/performances`, {
        method: "POST",
        body,
      });
    },
    sharePerformance(payload = {}) {
      return requestJson("/api/karaoke/performances/share", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    recordPlay(trackId) {
      return requestJson(`/api/karaoke/db-catalog/${encodeURIComponent(trackId)}/play`, { method: "POST" });
    },
    issueStreamToken(payload = {}) {
      return requestJson("/api/karaoke/speech/stream-token", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    persistFinalizedTurn(payload) {
      return requestJson("/api/karaoke/speech/turns/finalized", {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    completePerformance(performanceId, payload) {
      return requestJson(`/api/karaoke/speech/performances/${encodeURIComponent(performanceId)}/complete`, {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    startPerformance(performanceId, payload) {
      return requestJson(`/api/karaoke/speech/performances/${encodeURIComponent(performanceId)}`, {
        method: "POST",
        body: JSON.stringify(payload || {}),
      });
    },
    getPerformances({ page = 1, pageSize = 20 } = {}) {
      return requestJson(`/api/performances?page=${page}&pageSize=${pageSize}`, { method: "GET" });
    },
    getPerformance(id) {
      return requestJson(`/api/performances/${encodeURIComponent(id)}`, { method: "GET" });
    },
    deletePerformance(id) {
      const encodedId = encodeURIComponent(id);
      return requestJson(`/api/performances/${encodedId}`, { method: "DELETE" }).catch((error) => {
        if (![400, 404, 405].includes(error?.status)) {
          throw error;
        }
        return requestJson(`/api/performances/${encodedId}/delete`, { method: "POST" });
      });
    },
    requestRecordingUploadTicket(performanceId, contentType = "audio/ogg;codecs=opus") {
      return requestJson(`/api/performances/${encodeURIComponent(performanceId)}/recording-upload-ticket`, {
        method: "POST",
        body: JSON.stringify({ contentType }),
      });
    },
    confirmRecording(performanceId) {
      return requestJson(`/api/performances/${encodeURIComponent(performanceId)}/recording-confirm`, {
        method: "POST",
      });
    },
    uploadRecordingBlob(sasUrl, blob, { onProgress, signal } = {}) {
      const NON_RETRYABLE = new Set([400, 401, 403, 404, 409, 422]);
      const MAX_RETRIES = 3;

      function attempt(retryIndex) {
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", sasUrl);
          xhr.setRequestHeader("x-ms-blob-type", "BlockBlob");
          xhr.setRequestHeader("x-ms-version", "2020-08-04");
          xhr.setRequestHeader("Content-Type", blob.type || "audio/ogg");

          if (onProgress) {
            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable) onProgress(e.loaded / e.total, retryIndex);
            };
          }

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
            } else {
              const err = new Error(`Upload failed: ${xhr.status}`);
              err.status = xhr.status;
              reject(err);
            }
          };
          xhr.onerror = () => reject(new Error("Network error during upload"));
          xhr.ontimeout = () => reject(new Error("Upload timed out"));

          if (signal) {
            signal.addEventListener("abort", () => {
              xhr.abort();
              reject(new DOMException("Upload aborted", "AbortError"));
            }, { once: true });
          }

          xhr.send(blob);
        });
      }

      async function run() {
        let lastError;
        for (let i = 0; i <= MAX_RETRIES; i++) {
          try {
            await attempt(i);
            return;
          } catch (err) {
            lastError = err;
            if (err.name === "AbortError") throw err;
            if (NON_RETRYABLE.has(err.status)) throw err;
            if (i < MAX_RETRIES) {
              await new Promise((res) => setTimeout(res, Math.min(1000 * Math.pow(2, i), 8000)));
            }
          }
        }
        throw lastError;
      }

      return run();
    },
  },
  radio: {
    getChannels() { return requestJson('/api/radio/channels', { method: 'GET' }); },
    getChannel(id) { return requestJson(`/api/radio/channels/${encodeURIComponent(id)}`, { method: 'GET' }); },
  },
  news: {
    getBulletin(params = {}) {
      const query = new URLSearchParams();
      if (params.region) {
        query.set("region", params.region);
      }
      if (params.topic) {
        query.set("topic", params.topic);
      }
      if (params.language) {
        query.set("language", params.language);
      }
      if (params.limit) {
        query.set("limit", String(params.limit));
      }
      if (Number.isFinite(params.offset) && params.offset > 0) {
        query.set("offset", String(params.offset));
      }

      const suffix = query.toString();
      return requestJson(`/api/news/bulletin${suffix ? `?${suffix}` : ""}`, {
        method: "GET",
      });
    },
    search(params = {}) {
      const query = new URLSearchParams();
      if (params.q) {
        query.set("q", params.q);
      }
      if (params.language) {
        query.set("language", params.language);
      }
      if (params.limit) {
        query.set("limit", String(params.limit));
      }

      const suffix = query.toString();
      return requestJson(`/api/news/search${suffix ? `?${suffix}` : ""}`, {
        method: "GET",
      });
    },
    trending(params = {}) {
      const query = new URLSearchParams();
      if (params.language) {
        query.set("language", params.language);
      }
      if (params.limit) {
        query.set("limit", String(params.limit));
      }

      const suffix = query.toString();
      return requestJson(`/api/news/trending${suffix ? `?${suffix}` : ""}`, {
        method: "GET",
      });
    },
  },
  accessGates: {
    getStatus() {
      return requestJson("/api/access-gates/status", { method: "GET" });
    },
    toggle(open, reason = "") {
      return requestJson("/api/access-gates/toggle", {
        method: "POST",
        body: JSON.stringify({ open, reason }),
      });
    },
    getAdminSummary() {
      return requestJson("/api/access-gates/admin-summary", { method: "GET" });
    },
    grantUser(identifier, reason = "") {
      return requestJson("/api/access-gates/grant-user", {
        method: "POST",
        body: JSON.stringify({ identifier, reason }),
      });
    },
    revokeUser(identifier, reason = "") {
      return requestJson("/api/access-gates/revoke-user", {
        method: "POST",
        body: JSON.stringify({ identifier, reason }),
      });
    },
    recordPayment(userId, email, planKey = "all_gates_unlocked") {
      return requestJson("/api/access-gates/record-payment", {
        method: "POST",
        body: JSON.stringify({ userId, email, planKey }),
      });
    },
  },
  payments: {
    getConfig() {
      return requestJson("/api/payments/config", {
        method: "GET",
      });
    },
    getCatalog() {
      return requestJson("/api/payments/catalog", {
        method: "GET",
      });
    },
    getHealth() {
      return requestJson("/api/payments/health", {
        method: "GET",
      });
    },
  },
  billing: {
    getSubscription() {
      return requestJson("/api/billing/subscription", {
        method: "GET",
      });
    },
    createCheckoutSession(payload) {
      return requestJson("/api/billing/checkout-session", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    createPortalSession(payload) {
      return requestJson("/api/billing/portal-session", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
  },
  admin: {
    getUserActivityFeed() {
      return requestJson("/api/admin/users/activity-feed", {
        method: "GET",
      });
    },
  },
  messages: {
    async send(payload) {
      if (payload.conversationId) {
        return requestJson("/api/entities/Message", {
          method: "POST",
          body: JSON.stringify({
            conversation_id: payload.conversationId,
            content: payload.content,
            parent_message_id: payload.parentMessageId,
          }),
        });
      }

      try {
        return await requestJson("/api/entities/DirectMessage", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      } catch (error) {
        if (error?.status !== 404 && error?.status !== 405) {
          throw error;
        }
        return await requestJson("/api/messages/direct", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
    },
    timeline(conversationId) {
      return requestJson(`/api/messages/${encodeURIComponent(conversationId)}`, {
        method: "GET",
      });
    },
    conversations() {
      return requestJson("/api/messages/conversations", { method: "GET" });
    },
    markRead(conversationId) {
      return requestJson(`/api/messages/conversations/${encodeURIComponent(conversationId)}/read`, {
        method: "POST",
      });
    },
    publishThread(messageId) {
      return requestJson(`/api/messages/${encodeURIComponent(messageId)}/publish-thread`, {
        method: "POST",
      });
    },
  },
  notifications: {
    list(page = 1, pageSize = 20, type = "") {
      const q = type ? `&type=${encodeURIComponent(type)}` : "";
      return requestJson(`/api/notifications?page=${page}&pageSize=${pageSize}${q}`, { method: "GET" });
    },
    unreadCount() {
      return requestJson("/api/notifications/count", { method: "GET" });
    },
    markRead(id) {
      return requestJson("/api/notifications/mark-read", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
    },
    markAllRead() {
      return requestJson("/api/notifications/mark-read", {
        method: "POST",
        body: JSON.stringify({ all: true }),
      });
    },
  },
  engagementBots: {
    status() {
      return requestJson("/api/engagement-bots/status", { method: "GET" });
    },
    trigger() {
      return requestJson("/api/engagement-bots/trigger", { method: "POST" });
    },
  },
  functions: {
    invoke: invokeFunction,
  },
  integrations: {
    Core: {
      UploadPublicFile: async ({ file, folder = "media", title = "", description = "" } = {}) =>
        uploadViaMediaController(file, {
          destinationFolder: folder,
          title,
          description,
        }),
      UploadPrivateFile: async ({ file, folder = "private", title = "", description = "" } = {}) =>
        uploadViaMediaController(file, {
          destinationFolder: folder,
          title,
          description,
        }),
    },
  },
  entities: entityProxy,
  connectors: {
    async connectAppUser(connectorId) {
      const data = await requestJson(`/api/connectors/${encodeURIComponent(connectorId)}/connect`, {
        method: "POST",
      });
      return data?.url || data?.connectUrl || "/settings";
    },
    async status(connectorId) {
      return requestJson(`/api/connectors/${encodeURIComponent(connectorId)}/status`, {
        method: "GET",
      });
    },
    async disconnectAppUser(connectorId) {
      return requestJson(`/api/connectors/${encodeURIComponent(connectorId)}/disconnect`, {
        method: "POST",
      });
    },
  },
  savedMedia: {
    async getLibrary(page = 1, pageSize = 100) {
      const query = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      return requestJson(`/api/SavedMedia/library?${query.toString()}`, { method: "GET" });
    },
    async save(payload) {
      return requestJson("/api/SavedMedia/save", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
  },
  // Follow counts, tally, and toggles
  follows: {
    tally() {
      return requestJson("/api/follow/tally", { method: "GET" });
    },
    following() {
      return requestJson("/api/follow/following", { method: "GET" });
    },
    followers(userId) {
      return requestJson(`/api/follow/followers/${encodeURIComponent(userId)}`, { method: "GET" });
    },
    status(userId) {
      return requestJson(`/api/follow/status/${encodeURIComponent(userId)}`, { method: "GET" });
    },
    toggle(userId, personaKey, targetUsername) {
      return requestJson("/api/follow/toggle", {
        method: "POST",
        body: JSON.stringify({
          targetUserId: userId,
          personaKey: personaKey || null,
          targetUsername: targetUsername || null,
        }),
      });
    },
  },
  // Social platform connect/disconnect via server OAuth flow
  social: {
    followStatus(userId) {
      return requestJson(`/api/follow/status/${encodeURIComponent(userId)}`, { method: "GET" });
    },
    toggleFollow(userId) {
      return requestJson("/api/follow/toggle", { method: "POST", body: JSON.stringify({ targetUserId: userId }) });
    },
    myBlocks() {
      return requestJson("/api/users/me/blocks", { method: "GET" });
    },
    getUser(userId) {
      return requestJson(`/api/users/${encodeURIComponent(userId)}`, { method: "GET" });
    },
    blockUser(userId) {
      return requestJson(`/api/users/${encodeURIComponent(userId)}/block`, { method: "POST" });
    },
    unblockUser(userId) {
      return requestJson(`/api/users/${encodeURIComponent(userId)}/block`, { method: "DELETE" });
    },
    getSocialConnectUrl(platform, userId, returnUrl) {
      const params = new URLSearchParams({
        user_id: userId,
        return_url: returnUrl,
      });
      return requestJson(`/api/auth/${encodeURIComponent(platform)}/start?${params.toString()}`, {
        method: "GET",
      });
    },
    getStatus(platform) {
      return requestJson(`/api/auth/${encodeURIComponent(platform)}/status`, {
        method: "GET",
      });
    },
    getAllPlatformStatuses() {
      return requestJson("/api/auth/platforms", { method: "GET" });
    },
    saveDetails(platform, userId, fields) {
      return requestJson(`/api/auth/${encodeURIComponent(platform)}/complete`, {
        method: "POST",
        body: JSON.stringify({ user_id: userId, fields }),
      });
    },
    disconnect(platform, userId) {
      return requestJson(`/api/auth/${encodeURIComponent(platform)}/disconnect`, {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
      });
    },
  },
  studio: {
    createProject(payload) { return requestJson('/api/studio-projects', { method: 'POST', body: JSON.stringify(payload) }); },
    getProjects() { return requestJson('/api/studio-projects', { method: 'GET' }); },
    getProject(id) { return requestJson(`/api/studio-projects/${id}`, { method: 'GET' }); },
    updateProject(id, payload) { return requestJson(`/api/studio-projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) }); },
    deleteProject(id) { return requestJson(`/api/studio-projects/${id}`, { method: 'DELETE' }); },
    createTrack(projectId, payload) { return requestJson(`/api/studio-projects/${projectId}/tracks`, { method: 'POST', body: JSON.stringify(payload) }); },
    updateTrack(projectId, trackId, payload) { return requestJson(`/api/studio-projects/${projectId}/tracks/${trackId}`, { method: 'PUT', body: JSON.stringify(payload) }); },
    deleteTrack(projectId, trackId) { return requestJson(`/api/studio-projects/${projectId}/tracks/${trackId}`, { method: 'DELETE' }); },
    uploadRecording(projectId, file, trackName) { const fd = new FormData(); fd.append('file', file); fd.append('trackName', trackName || 'Recording'); return request(`/api/studio-projects/${projectId}/upload-recording`, { method: 'POST', body: fd }); },
    getEditHistory(projectId) { return requestJson(`/api/studio-projects/${projectId}/history`, { method: 'GET' }); },
    undoEdit(projectId) { return requestJson(`/api/studio-projects/${projectId}/undo`, { method: 'POST' }); },
    redoEdit(projectId) { return requestJson(`/api/studio-projects/${projectId}/redo`, { method: 'POST' }); },
  },
  // Expose raw authenticated request for custom use
  requestJson,
  // Server-native post creation path (compat entities do not support Post.create).
  async createPost(payload) {
    const path = "/api/posts";
    const options = { method: "POST", body: JSON.stringify(payload) };
    let lastError = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await requestJson(path, options);
      } catch (error) {
        lastError = error;
        const message = String(error?.data?.message || error?.message || "");
        const transient =
          error?.status === 503 ||
          message.includes("Error code: 503") ||
          message.includes("via_upstream") ||
          message.toLowerCase().includes("timed out") ||
          message.toLowerCase().includes("temporarily unavailable");

        if (!transient || attempt === 3) {
          throw error;
        }

        await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
      }
    }

    throw lastError;
  },
};
