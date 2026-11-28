import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { apiClient } from "@/api/client";
import { getPlayableUrl } from "@/lib/mediaUtils";
import { Loader2, Mic, Wand2, Upload, FileAudio2, Music2, ChevronDown, ChevronRight, Play, BookOpen, ExternalLink, Sliders, CheckCircle2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import KaraokePaywall from "@/components/media/KaraokePaywall";
import KaraokeTranscriber from "@/components/media/KaraokeTranscriber";
import KaraokeSingView from "@/components/media/KaraokeSingView";

function readAccessToken() {
  if (typeof window === "undefined" || !window.localStorage) return "";
  return window.localStorage.getItem("wiseravenshare_access_token")
    || window.localStorage.getItem("token")
    || "";
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toSeconds(value) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  // Some providers return milliseconds; normalize to seconds.
  return n > 1000 ? n / 1000 : n;
}

function toLrcTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(Math.floor(safe % 60)).padStart(2, "0");
  const cs = String(Math.floor((safe % 1) * 100)).padStart(2, "0");
  return `${mm}:${ss}.${cs}`;
}

/**
 * Group word timestamps into karaoke lines for synced playback/highlighting.
 */
function wordsToKaraokeLines(words = [], { maxWordsPerLine = 7, silenceGapSeconds = 1.5 } = {}) {
  if (!Array.isArray(words) || words.length === 0) return [];

  const normalized = words
    .map((w) => {
      const startSec = toSeconds(w?.start);
      const endSecRaw = toSeconds(w?.end);
      const text = String(w?.word || w?.text || "").trim();
      if (!text || !Number.isFinite(startSec)) return null;
      const endSec = Number.isFinite(endSecRaw) && endSecRaw > startSec ? endSecRaw : (startSec + 0.3);
      return { text, startSec, endSec };
    })
    .filter(Boolean)
    .sort((a, b) => a.startSec - b.startSec);

  if (normalized.length === 0) return [];

  const lines = [];
  let current = [normalized[0]];
  for (let i = 1; i < normalized.length; i += 1) {
    const word = normalized[i];
    const prev = normalized[i - 1];
    const gap = word.startSec - prev.endSec;
    if (current.length >= maxWordsPerLine || gap >= silenceGapSeconds) {
      lines.push(current);
      current = [word];
    } else {
      current.push(word);
    }
  }
  if (current.length > 0) lines.push(current);

  return lines.map((group) => ({
    start: Math.round(group[0].startSec * 1000),
    end: Math.round(group[group.length - 1].endSec * 1000),
    text: group.map((w) => w.text).join(" "),
    words: group.map((w) => ({
      text: w.text,
      word: w.text,
      start: Math.round(w.startSec * 1000),
      end: Math.round(w.endSec * 1000),
    })),
  }));
}

/**
 * Convert words[] to enhanced LRC with per-word timestamps:
 * [mm:ss.xx]<mm:ss.xx>word1 <mm:ss.xx>word2
 */
function wordsToLrc(words = [], opts = {}) {
  const karaokeLines = wordsToKaraokeLines(words, opts);
  if (karaokeLines.length === 0) return "";

  return karaokeLines
    .map((line) => {
      const lineTs = toLrcTimestamp(line.start / 1000);
      const wordPart = (line.words || [])
        .map((w) => `<${toLrcTimestamp((w.start || 0) / 1000)}>${w.text || w.word || ""}`)
        .join(" ");
      return `[${lineTs}]${wordPart}`.trim();
    })
    .join("\n");
}

/** Normalize any transcription response into { text, lrc, vtt, words, word_count, karaokeLines, vocals_isolated }. */
function normalizeTranscriptResult(result) {
  if (!result) return { text: "", lrc: "", vtt: "", words: [], word_count: 0, karaokeLines: null, vocals_isolated: false };
  const words = Array.isArray(result.words) ? result.words : [];
  const lrcFromWords = words.length > 0 ? wordsToLrc(words) : "";
  const lrc = lrcFromWords || result.lrc || "";
  const vtt = result.vtt || "";
  const text = result.text || result.lyrics || result.transcript || words.map((w) => w?.word || w?.text || "").join(" ").trim();
  const karaokeLinesFromWords = words.length > 0 ? wordsToKaraokeLines(words) : null;
  const karaokeLines = Array.isArray(result.karaoke_lines) && result.karaoke_lines.length > 0
    ? result.karaoke_lines
    : karaokeLinesFromWords;
  const parsedTrimOffset = Number(
    result.trim_offset
    ?? result.trimOffset
    ?? result.intro_trim_offset
    ?? result.introTrimOffset
    ?? 0
  );
  const trimOffsetSeconds = Number.isFinite(parsedTrimOffset) && parsedTrimOffset > 0
    ? parsedTrimOffset
    : 0;
  const instrumentalUrl = String(
    result.instrumental_url
    ?? result.instrumentalUrl
    ?? result.audio_url
    ?? result.audioUrl
    ?? result.audio
    ?? ""
  ).trim();
  return {
    text,
    lrc,
    vtt,
    words,
    word_count: result.word_count ?? words.length,
    karaokeLines,
    vocals_isolated: result.vocals_isolated ?? false,
    instrumental_url: instrumentalUrl,
    trim_offset: trimOffsetSeconds,
    transcript_id: result.transcript_id,
    language_code: result.language_code,
  };
}

// Detect a DigitalOcean/nginx HTML gateway error page instead of JSON.
function isHtml503(err) {
  const msg = String(err?.message || err?.data || "");
  return msg.includes("<!DOCTYPE") || msg.includes("<html") || msg.includes("via_upstream");
}

// If async submit fails for infra reasons (503/504, connection refused, gateway HTML),
// continue into sync + legacy fallback paths instead of aborting extraction.
function shouldFallbackFromAsync(err) {
  if (isHtml503(err)) return true;
  const status = Number(err?.status || 0);
  if ([400, 401, 403, 404, 405, 429, 500, 502, 503, 504].includes(status)) return true;
  const msg = String(err?.message || "").toLowerCase();
  return msg.includes("connection refused")
    || msg.includes("econnrefused")
    || msg.includes("timeout")
    || msg.includes("audio_url is invalid")
    || msg.includes("disallowed address")
    || msg.includes("assemblyai submit failed (400)");
}

function normalizeExtractionError(err, fallback = "Word extraction failed.") {
  const msg = String(err?.message || fallback);
  const lower = msg.toLowerCase();
  if (lower.includes("could not be found (404)") || lower.includes("source file may have been removed")) {
    return "Selected track URL returned 404 during extraction. If it still plays, refresh/reselect the track and retry.";
  }
  if (lower.includes("failed to load media")) {
    return "Selected track media could not be loaded. The file may be missing or unavailable; try another track or re-upload it.";
  }
  if (lower.includes("timed out at the network gateway") || lower.includes("job may still complete in the background")) {
    return "Word extraction is still processing on the server. Refresh shortly to load completed lyrics.";
  }
  if (isHtml503(err) || msg.includes("<!DOCTYPE") || msg.includes("<html")) {
    return "Word extraction timed out at the network gateway. Please try a shorter clip or retry in a few minutes.";
  }
  if (lower.includes("connection refused") || lower.includes("econnrefused") || lower.includes("localhost:8001")) {
    return "Transcription backend is currently offline (audio service not running). Please retry shortly.";
  }
  if (lower.includes("audio_url is invalid") || lower.includes("disallowed address")) {
    return "The audio source address could not be reached by the AI transcription service. Please try re-uploading the track.";
  }
  return msg;
}

// Poll an async transcription job until completion.
async function pollTranscribeJob(jobId, { intervalMs = 3000, maxMs = 600_000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await wait(intervalMs);
    const resp = await apiClient.requestJson(
      `/api/podcast-audio/assemblyai/transcribe/jobs/${encodeURIComponent(jobId)}`,
      { method: "GET" }
    );
    if (resp?.status === "completed") return resp.result;
    if (resp?.status === "failed") {
      const failureMessage = String(resp.error || "Transcription job failed.");
      const failure = new Error(failureMessage);
      const statusMatch = failureMessage.match(/\((\d{3})\)/);
      if (statusMatch) {
        failure.status = Number(statusMatch[1]);
      }
      throw failure;
    }
    // still queued/processing — keep polling
  }
  throw new Error("Transcription timed out after 10 minutes. Please try a shorter clip.");
}

async function transcribeFile(file) {
  // Primary path: submit async job → poll (avoids DO App Platform 30s timeout)
  try {
    const form = new FormData();
    form.append("audioFile", file);
    form.append("speechModel", "universal-3-5-pro");
    form.append("wordTimestamps", "true");
    form.append("extractAudioFirst", "true");
    const submission = await apiClient.requestJson(
      "/api/podcast-audio/assemblyai/transcribe/jobs",
      { method: "POST", body: form }
    );
    if (submission?.job_id) {
      const result = await pollTranscribeJob(submission.job_id);
      const hasContent = (result?.text || "").trim().length > 0 || (result?.words?.length || 0) > 0;
      if (hasContent) return result;
    }
  } catch (asyncErr) {
    if (!shouldFallbackFromAsync(asyncErr)) throw asyncErr;
  }

  let asyncGatewayError = null;

  // Sync fallback (only if async endpoint unavailable)
  try {
    const result = await apiClient.podcastAudio.transcribeFile(file, {
      extractAudioFirst: true,
      wordTimestamps: true,
    });
    const hasContent = (result?.text || "").trim().length > 0 || (result?.words?.length || 0) > 0;
    if (hasContent) return result;
  } catch (primaryError) {
    if (isHtml503(primaryError)) {
      asyncGatewayError = new Error(
        "Word extraction is taking longer than expected due to platform limits."
      );
    } else {
      const status = primaryError?.status;
      if (![404, 405, 429, 502, 503].includes(status)) throw primaryError;
    }
  }

  // Fallback: karaoke-speech microservice endpoints
  const endpoints = [
    "/api/karaoke/speech/transcribe/words",
    "/api/functions/words-karaoke",
    "/api/functions/WordsKaraoke",
    "/api/functions/transcribe-local-file",
    "/api/functions/TranscribeLocalFile",
    "/api/karaoke/speech/transcribe",
  ];

  let lastError = null;
  let preferredError = null;
  let rateLimitError = null;
  const attempts = [];
  for (const endpoint of endpoints) {
    let retry429 = 0;
    while (retry429 < 4) {
      const body = new FormData();
      body.append("audio", file);
      try {
        const result = await apiClient.requestJson(endpoint, { method: "POST", body, omitAuth: true });
        const transcript = (result?.lyrics || result?.text || result?.transcript || result?.lrc || "").toString().trim();
        const hasWordPayload = Array.isArray(result?.words) && result.words.length > 0;
        if (transcript.length > 0 || hasWordPayload) return result;
        lastError = new Error("Transcription returned empty output.");
        attempts.push(`${endpoint} -> empty`);
        break;
      } catch (error) {
        const status = error?.status;
        if (isHtml503(error)) { attempts.push(`${endpoint} -> html503`); break; }
        if (status === 429 && retry429 < 3) {
          retry429 += 1;
          attempts.push(`${endpoint} -> 429 (retry ${retry429})`);
          await wait(Math.min(750 * (2 ** (retry429 - 1)), 5000));
          continue;
        }
        lastError = error;
        const msg = String(error?.data?.message || error?.message || "").trim();
        attempts.push(`${endpoint} -> ${status ?? "ERR"}${msg ? ` (${msg})` : ""}`);
        if (status === 429 && !rateLimitError) {
          rateLimitError = error;
        } else if (!preferredError && ![404, 405, 429].includes(status)) {
          preferredError = error;
        }
        if (![400, 401, 403, 404, 405, 415, 422, 429, 500, 502, 503, 504].includes(status)) throw error;
        break;
      }
    }
  }

  const err = preferredError || rateLimitError || lastError || asyncGatewayError;
  if (err) {
    if (err?.status === 429 && !preferredError) {
      err.message = "Transcription providers are temporarily rate limited. Please retry in 20-30 seconds.";
      throw err;
    }
    const details = attempts.length ? ` Tried: ${attempts.join(", ")}` : "";
    err.message = `${err.message}${details}`;
  }
  throw err || new Error("Unable to transcribe file.");
}

async function transcribeUrl(url, fileName) {
  const extensionFromMime = (mime) => {
    const n = (mime || "").toLowerCase();
    if (n.includes("audio/mpeg")) return ".mp3";
    if (n.includes("audio/mp4")) return ".m4a";
    if (n.includes("video/mp4")) return ".mp4";
    if (n.includes("audio/wav")) return ".wav";
    if (n.includes("audio/ogg")) return ".ogg";
    if (n.includes("audio/webm") || n.includes("video/webm")) return ".webm";
    return "";
  };
  const normalizeFileName = (baseName, sourceUrl, mime) => {
    const rawName = (baseName || "karaoke-media").trim();
    if (/\.[a-z0-9]{2,8}$/i.test(rawName)) return rawName;
    let ext = "";
    try {
      const parsed = new URL(sourceUrl, window.location.origin);
      const match = (parsed.pathname || "").match(/\.[a-z0-9]{2,8}$/i);
      ext = match?.[0] || "";
    } catch { ext = ""; }
    if (!ext) ext = extensionFromMime(mime);
    return `${rawName}${ext || ".webm"}`;
  };
  const downloadSourceAsFile = async (sourceUrl, baseName) => {
    const trimmedUrl = String(sourceUrl || "").trim();
    if (!trimmedUrl) {
      throw new Error("Selected track media URL is empty.");
    }

    const lowerUrl = trimmedUrl.toLowerCase();
    const isLocalObjectUrl = lowerUrl.startsWith("blob:") || lowerUrl.startsWith("data:");
    let response;

    if (isLocalObjectUrl) {
      response = await fetch(trimmedUrl);
    } else {
      let credentials = "include";
      const headers = {};
      const token = (typeof window !== "undefined" && window.localStorage)
        ? (window.localStorage.getItem("wiseravenshare_access_token") || window.localStorage.getItem("token") || "")
        : "";
      try {
        const resolved = new URL(trimmedUrl, window.location.origin);
        if (resolved.origin !== window.location.origin && /^https?:$/i.test(resolved.protocol)) {
          credentials = "omit";
        } else if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      } catch {
        credentials = "include";
        if (token) headers.Authorization = `Bearer ${token}`;
      }

      response = await fetch(trimmedUrl, { credentials, headers, cache: "no-store" });
    }

    if (!response.ok) {
      const mediaError = new Error(
        response.status === 404
          ? "Selected track media could not be found (404). The source file may have been removed."
          : `Selected track media could not be loaded (${response.status}).`
      );
      mediaError.status = response.status;
      throw mediaError;
    }

    const blob = await response.blob();
    const normalizedName = normalizeFileName(baseName || "karaoke-media", trimmedUrl, blob.type);
    return new File([blob], normalizedName, { type: blob.type || "application/octet-stream" });
  };

  const normalizedUrl = String(url || "").trim();
  if (!normalizedUrl) {
    throw new Error("This item does not have a playable media URL.");
  }
  if (normalizedUrl.startsWith("blob:") || normalizedUrl.startsWith("data:")) {
    const file = await downloadSourceAsFile(normalizedUrl, fileName || "karaoke-media");
    return transcribeFile(file);
  }

  // Primary path: async job → poll (avoids DO App Platform 30s timeout)
  try {
    const submission = await apiClient.requestJson(
      "/api/podcast-audio/assemblyai/transcribe-url/jobs",
      {
        method: "POST",
        body: JSON.stringify({ audioUrl: url, speechModel: "universal-3-5-pro", wordTimestamps: true }),
      }
    );
    if (submission?.job_id) {
      const result = await pollTranscribeJob(submission.job_id);
      const hasContent = (result?.text || "").trim().length > 0 || (result?.words?.length || 0) > 0;
      if (hasContent) return result;
    }
  } catch (asyncErr) {
    if (!shouldFallbackFromAsync(asyncErr)) throw asyncErr;
  }

  // Sync fallback
  // Primary: AssemblyAI Sync API via /api/podcast-audio/assemblyai/transcribe-url
  try {
    const result = await apiClient.podcastAudio.transcribeUrl(url, {
      wordTimestamps: true,
    });
    const hasContent = (result?.text || "").trim().length > 0 || (result?.words?.length || 0) > 0;
    if (hasContent) return result;
  } catch (primaryError) {
    if (isHtml503(primaryError)) {
      // Continue to file-download fallback path instead of failing immediately.
    }
    else {
      const status = primaryError?.status;
      if (![400, 401, 403, 404, 405, 429, 500, 502, 503, 504].includes(status)) throw primaryError;
    }
  }

  // Fallback: download the file locally and send to old endpoints
  const file = await downloadSourceAsFile(normalizedUrl, fileName || "karaoke-media");
  return transcribeFile(file);
}


/** Extract displayable text from any transcription result shape. */
function extractTranscriptText(result) {
  if (!result) return "";
  // New structured format from /transcribe/words
  if (result.lrc) return result.lrc;
  if (result.words?.length) {
    return result.words.map((w) => w.word).join(" ").trim();
  }
  // Legacy plain text
  return (result.lyrics || result.text || result.transcript || "").toString().trim();
}

function parseLrcTimestamp(value = "") {
  const stamp = String(value || "").trim();
  const match = stamp.match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) return 0;
  const minutes = Number(match[1] || 0);
  const seconds = Number(match[2] || 0);
  const fractional = String(match[3] || "0").padEnd(3, "0").slice(0, 3);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return 0;
  return Math.max(0, (minutes * 60) + seconds + (Number(fractional) / 1000));
}

function parseLrcLines(lrcText = "") {
  const rows = String(lrcText || "").split(/\r?\n+/).map((row) => row.trim()).filter(Boolean);
  const parsed = [];
  for (const row of rows) {
    const lineStamp = row.match(/^\[(\d{1,2}:\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/);
    if (!lineStamp) continue;

    const timeSeconds = parseLrcTimestamp(lineStamp[1]);
    const body = String(lineStamp[2] || "").trim();
    if (!body) continue;

    const tokenMatches = [...body.matchAll(/<(\d{1,2}:\d{2}(?:\.\d{1,3})?)>([^<]+)/g)];
    if (tokenMatches.length > 0) {
      const tokens = tokenMatches
        .map((match, tokenIndex) => {
          const start = parseLrcTimestamp(match[1]);
          const text = String(match[2] || "").trim();
          if (!text) return null;
          const next = tokenMatches[tokenIndex + 1];
          const nextStart = next ? parseLrcTimestamp(next[1]) : start + 0.35;
          return {
            text,
            start,
            end: Math.max(start + 0.05, nextStart),
          };
        })
        .filter(Boolean);

      if (tokens.length > 0) {
        parsed.push({
          timeSeconds,
          text: tokens.map((token) => token.text).join(" "),
          tokens,
        });
        continue;
      }
    }

    parsed.push({ timeSeconds, text: body, tokens: [] });
  }
  return parsed.sort((a, b) => a.timeSeconds - b.timeSeconds);
}

export default function KaraokeExtractor({ currentUser, userLoading = false, onAuthRequired, onTrackSelected = null, defaultTab = "catalog", onOpenPlayer = null }) {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [lyrics, setLyrics] = useState("");
  const [lrc, setLrc] = useState("");
  const [vtt, setVtt] = useState("");
  const [karaokeLines, setKaraokeLines] = useState(null); // word-fill data (ms timestamps)
  const [wordCount, setWordCount] = useState(null);
  const [vocalsIsolated, setVocalsIsolated] = useState(false);
  const [error, setError] = useState("");
  const [libraryUploadFile, setLibraryUploadFile] = useState(null);
  const [localFile, setLocalFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // ── Catalog state ─────────────────────────────────────────────────────
  const [songUploadFile, setSongUploadFile] = useState(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadArtist, setUploadArtist] = useState("");
  const [uploadGenre, setUploadGenre] = useState("");
  const [uploadIsPublic, setUploadIsPublic] = useState(true);
  const [autoExtractLyrics, setAutoExtractLyrics] = useState(true);
  const [uploadSuccess, setUploadSuccess] = useState("");
  const [lastUploadedSong, setLastUploadedSong] = useState(null);
  const [lastUploadedSongFile, setLastUploadedSongFile] = useState(null);
  const [saveExtractedLoading, setSaveExtractedLoading] = useState(false);
  const [saveExtractedSuccess, setSaveExtractedSuccess] = useState("");

  const [activeTab, setActiveTab] = useState(defaultTab);
  useEffect(() => {
    if (defaultTab) setActiveTab(defaultTab);
  }, [defaultTab]);
  const [catalog, setCatalog] = useState([]);            // grouped array from API
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogGenres, setCatalogGenres] = useState([]);
  const [activeGenre, setActiveGenre] = useState("All");
  const [expandedGenres, setExpandedGenres] = useState({});
  const [catalogTrack, setCatalogTrack] = useState(null); // selected catalog track
  const [catalogPlaybackUrl, setCatalogPlaybackUrl] = useState("");
  const [catalogPlaybackLoading, setCatalogPlaybackLoading] = useState(false);
  const [catalogPlaybackError, setCatalogPlaybackError] = useState("");
  const [activeLyricIndex, setActiveLyricIndex] = useState(-1);
  const [activeLyricWordIndex, setActiveLyricWordIndex] = useState(-1);
  const [extractedInstrumentalUrl, setExtractedInstrumentalUrl] = useState("");
  const [extractedTrimOffset, setExtractedTrimOffset] = useState(0);
  const [audioDurationSeconds, setAudioDurationSeconds] = useState(0);
  const [singMode, setSingMode] = useState(false);   // true = full-screen singing stage
  const audioRef = useRef(null);

  const loadSources = useCallback(async () => {
    try {
      const [music, videos] = await Promise.all([
        apiClient.ravensightMedia.listMusic(),
        apiClient.ravensightMedia.listVideos(),
      ]);

      const normalizedMusic = (music || []).map((item) => ({
        id: `music:${item.id}`,
        sourceId: String(item.id || ""),
        kind: "music",
        title: item.title || item.name || "Untitled track",
        // Prefer the stable stream endpoint by track id for extraction/playback.
        url: item?.id ? `/api/ravensight/media/music/${encodeURIComponent(String(item.id))}/stream` : (item.mediaUrl || item.file_uri || ""),
        fallbackUrl: item.mediaUrl || item.file_uri || "",
      }));

      const normalizedVideos = (videos || []).map((item) => ({
        id: `video:${item.id}`,
        sourceId: String(item.id || ""),
        kind: "video",
        title: item.title || item.caption || item.fileName || "Untitled clip",
        url: item.mediaUrl || item.videoUrl || item.file_uri || "",
        fallbackUrl: item.file_uri || "",
      }));

      setSources([...normalizedVideos, ...normalizedMusic]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  // Load catalog from DB
  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const pageSize = 400;
      let page = 1;
      let total = Number.POSITIVE_INFINITY;
      const groupedMap = new Map();
      while (((page - 1) * pageSize) < total && page <= 8) {
        const catRes = await apiClient.karaoke.getCatalog({ page, pageSize, includeExternal: true });
        total = Number(catRes?.total || 0);
        for (const group of catRes?.grouped || []) {
          const key = group?.genre || "Other";
          const existing = groupedMap.get(key) || [];
          const merged = [...existing, ...(group?.tracks || [])];
          const deduped = Array.from(new Map(merged.map((t) => [String(t.id), t])).values());
          groupedMap.set(key, deduped);
        }
        if ((catRes?.items || []).length === 0) break;
        page += 1;
      }

      const grouped = Array.from(groupedMap.entries()).map(([genre, tracks]) => ({ genre, tracks }));
      const genreRes = await apiClient.karaoke.getGenres();
      const discoveredGenres = Array.from(new Set(grouped.map((g) => g.genre).filter(Boolean)));
      setCatalog(grouped);
      setCatalogGenres(["All", ...(genreRes?.genres || [])]);
      if (discoveredGenres.length > 0) {
        setCatalogGenres((prev) => {
          const merged = new Set([...(prev || ["All"]), ...discoveredGenres]);
          return ["All", ...Array.from(merged).filter((g) => g !== "All").sort((a, b) => a.localeCompare(b))];
        });
      }
    } catch {
      // catalog unavailable — graceful degradation
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => { loadCatalog(); }, [loadCatalog]);

  // Filter catalog by genre
  const filteredCatalog = useMemo(() => {
    if (activeGenre === "All") return catalog;
    return catalog.filter((g) => g.genre.toLowerCase().includes(activeGenre.toLowerCase()));
  }, [catalog, activeGenre]);

  const selectedSource = useMemo(
    () => sources.find((item) => item.id === selectedId) || null,
    [selectedId, sources]
  );

  const handleUploadSongToLibrary = async () => {
    if (!songUploadFile) return;
    setUploading(true);
    setError("");
    setUploadSuccess("");
    try {
      const songTitle = uploadTitle.trim() || songUploadFile.name.replace(/\.[^/.]+$/, "");
      const created = await apiClient.karaoke.songs.upload(songUploadFile, {
        title: songTitle,
        artist: uploadArtist.trim(),
        genre: uploadGenre.trim(),
        isPublic: uploadIsPublic,
      });

      if (autoExtractLyrics) {
        setExtracting(true);
        try {
          const result = await transcribeFile(songUploadFile);
          const normalized = normalizeTranscriptResult(result);
          if (normalized.lrc || normalized.text) {
            await apiClient.karaoke.songs.update(created.id, {
              lrcContent: normalized.lrc,
              plainLyrics: normalized.text,
            });
            created.lrcContent = normalized.lrc;
            created.plainLyrics = normalized.text;
          }
          if (normalized.karaokeLines) {
            created.karaokeLines = normalized.karaokeLines;
            setKaraokeLines(normalized.karaokeLines);
          }
          if (normalized.vtt) {
            created.vtt = normalized.vtt;
            setVtt(normalized.vtt);
          }
          setExtractedInstrumentalUrl(normalized.instrumental_url || "");
          setExtractedTrimOffset(Number(normalized.trim_offset || 0));
          if (normalized.lrc) setLrc(normalized.lrc);
          if (normalized.text) setLyrics(normalized.text);
          setLastUploadedSong({ ...created });
        } catch (transcribeErr) {
          console.warn("Auto-extraction failed, but song was uploaded", transcribeErr);
        } finally {
          setExtracting(false);
        }
      }

      setLastUploadedSongFile(songUploadFile);
      setLastUploadedSong(created);
      setUploadSuccess(`"${songTitle}" uploaded to your karaoke library!`);
      setSongUploadFile(null);
      setUploadTitle("");
      setUploadArtist("");
      setUploadGenre("");

      // Best-effort: kick off vocal separation + LRC extraction via karaoke engine.
      apiClient.karaoke.songs.process(created.id).catch((err) => {
        console.warn("[Karaoke] Vocal separation not available:", err?.message);
      });

      onTrackSelected?.(created);
    } catch (err) {
      setError(err?.message || "Song upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleLibraryUpload = async () => {
    if (!libraryUploadFile) return;
    setUploading(true);
    setError("");
    try {
      const isVideo = libraryUploadFile.type.startsWith("video/");
      await (isVideo
        ? apiClient.ravensightMedia.uploadVideo(libraryUploadFile, {
            title: libraryUploadFile.name.replace(/\.[^/.]+$/, ""),
            destinationFolder: "karaoke",
          })
        : apiClient.ravensightMedia.uploadMusic(libraryUploadFile, {
            title: libraryUploadFile.name.replace(/\.[^/.]+$/, ""),
            destinationFolder: "karaoke",
          }));
      setLibraryUploadFile(null);
      await loadSources();
    } catch (uploadError) {
      setError(uploadError?.message || "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const resolveSelectedSourceCandidates = useCallback(async (source) => {
    if (!source) return [];
    const candidates = new Set([source.url, source.fallbackUrl].filter(Boolean));

    if (source.kind === "music" && source.sourceId) {
      candidates.add(`/api/ravensight/media/music/${encodeURIComponent(String(source.sourceId))}/stream`);
      candidates.add(`/api/ravensight/media/music/${encodeURIComponent(String(source.sourceId))}/browser-compatible`);
    }

    try {
      if (source.kind === "music") {
        const music = await apiClient.ravensightMedia.listMusic();
        const match = (music || []).find((item) => String(item?.id || "") === String(source.sourceId || ""));
        if (match) {
          if (match.mediaUrl) candidates.add(match.mediaUrl);
          if (match.file_uri) candidates.add(match.file_uri);
          if (match.id) candidates.add(`/api/ravensight/media/music/${encodeURIComponent(String(match.id))}/stream`);
          if (match.id) candidates.add(`/api/ravensight/media/music/${encodeURIComponent(String(match.id))}/browser-compatible`);
        }
      } else if (source.kind === "video") {
        const videos = await apiClient.ravensightMedia.listVideos();
        const match = (videos || []).find((item) => String(item?.id || "") === String(source.sourceId || ""));
        if (match) {
          if (match.mediaUrl) candidates.add(match.mediaUrl);
          if (match.videoUrl) candidates.add(match.videoUrl);
          if (match.file_uri) candidates.add(match.file_uri);
        }
      }
    } catch {
      // Keep original candidates if refresh is unavailable.
    }

    return Array.from(candidates);
  }, []);


  const handleExtractSelected = async () => {
    if (!selectedSource) return;
    setExtracting(true);
    setError("");
    setLyrics("");
    try {
      const sourceCandidates = await resolveSelectedSourceCandidates(selectedSource);
      if (sourceCandidates.length === 0) {
        throw new Error("This item does not have a playable media URL.");
      }
      let result = null;
      let lastError = null;
      for (const sourceUrl of sourceCandidates) {
        try {
          const playableUrl = await getPlayableUrl(sourceUrl);
          if (!playableUrl) continue;
          result = await transcribeUrl(playableUrl, selectedSource.title);
          if (result) break;
        } catch (candidateError) {
          lastError = candidateError;
        }
      }
      if (!result) throw lastError || new Error("This item does not have a playable media URL.");
      const normalized = normalizeTranscriptResult(result);
      setLyrics(normalized.text);
      setLrc(normalized.lrc);
      setVtt(normalized.vtt);
      setKaraokeLines(normalized.karaokeLines);
      setWordCount(normalized.word_count);
      setVocalsIsolated(normalized.vocals_isolated);
      setExtractedInstrumentalUrl(normalized.instrumental_url || "");
      setExtractedTrimOffset(Number(normalized.trim_offset || 0));
    } catch (extractError) {
      setError(normalizeExtractionError(extractError));
    } finally {
      setExtracting(false);
    }
  };


  const handleSingExtracted = async () => {
    const songTitle = selectedSource?.title || (localFile ? localFile.name.replace(/\.[^/.]+$/, "") : "Extracted Song");
    const songArtist = selectedSource?.artist || "Custom";
    let audioUrl = "";
    if (extractedInstrumentalUrl) {
      audioUrl = await getPlayableUrl(extractedInstrumentalUrl) || extractedInstrumentalUrl;
    }
    if (localFile) {
      if (!audioUrl) audioUrl = URL.createObjectURL(localFile);
    } else if (selectedSource) {
      if (!audioUrl) {
        const candidates = await resolveSelectedSourceCandidates(selectedSource);
        for (const c of candidates) {
          const p = await getPlayableUrl(c);
          if (p) { audioUrl = p; break; }
        }
      }
    }
    const trackObj = {
      id: selectedSource?.id || "extracted-track",
      title: songTitle,
      artist: songArtist,
      genre: "Custom",
      lrcContent: lrc,
      plainLyrics: lyrics,
      karaokeLines,
      vtt,
      playbackStartOffset: Number(extractedTrimOffset || 0),
    };
    setCatalogTrack(trackObj);
    setCatalogPlaybackUrl(audioUrl);
    setSingMode(true);
  };

  const handleSaveExtractedToSongs = async () => {
    if (!lyrics && !lrc) return;
    setSaveExtractedLoading(true);
    setSaveExtractedSuccess("");
    setError("");
    try {
      const songTitle = selectedSource?.title || (localFile ? localFile.name.replace(/\.[^/.]+$/, "") : "Extracted Song");
      const songArtist = selectedSource?.artist || "Custom";
      let saved = null;

      if (localFile) {
        saved = await apiClient.karaoke.songs.upload(localFile, {
          title: songTitle,
          artist: songArtist,
          genre: "Custom",
          isPublic: false,
        });
        if (lrc || lyrics) {
          await apiClient.karaoke.songs.update(saved.id, {
            lrcContent: lrc,
            plainLyrics: lyrics,
          });
          saved.lrcContent = lrc;
          saved.plainLyrics = lyrics;
        }
      } else if (selectedSource) {
        if (selectedSource.sourceType === "karaoke" || selectedSource.kind === "song") {
          saved = await apiClient.karaoke.songs.update(selectedSource.id, {
            lrcContent: lrc,
            plainLyrics: lyrics,
          });
        } else {
          setSaveExtractedSuccess(`Lyrics extracted and ready for "${songTitle}"!`);
          return;
        }
      }

      if (saved) {
        if (karaokeLines) saved.karaokeLines = karaokeLines;
        if (vtt) saved.vtt = vtt;
        setSaveExtractedSuccess(`"${songTitle}" saved to your Karaoke Songs!`);
        onTrackSelected?.(saved);
      }
    } catch (saveErr) {
      setError(saveErr?.message || "Failed to save lyrics to song record.");
    } finally {
      setSaveExtractedLoading(false);
    }
  };
  const handleTranscribeLocal = async () => {
    if (!localFile) return;
    setExtracting(true);
    setError("");
    setLyrics("");
    try {
      const result = await transcribeFile(localFile);
      const normalized = normalizeTranscriptResult(result);
      setLyrics(normalized.text);
      setLrc(normalized.lrc);
      setVtt(normalized.vtt);
      setKaraokeLines(normalized.karaokeLines);
      setWordCount(normalized.word_count);
      setVocalsIsolated(normalized.vocals_isolated);
      setExtractedInstrumentalUrl(normalized.instrumental_url || "");
      setExtractedTrimOffset(Number(normalized.trim_offset || 0));
    } catch (extractError) {
      setError(normalizeExtractionError(extractError));
    } finally {
      setExtracting(false);
    }
  };


  // Catalog tracks are selected for singing directly.
  // Word extraction is reserved for uploaded/local songs.
  const timedLyrics = useMemo(() => {
    const fromLrc = parseLrcLines(lrc);
    if (fromLrc.length > 0) return fromLrc;

    const lines = String(lyrics || "")
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return [];

    const duration = Number(audioDurationSeconds || catalogTrack?.durationSeconds || 0);
    if (!Number.isFinite(duration) || duration <= 0) {
      return lines.map((text, index) => {
        const words = text.split(/\s+/).filter(Boolean);
        return {
          timeSeconds: index * 3,
          text,
          tokens: words.map((word, wordIndex) => ({
            text: word,
            start: (index * 3) + (wordIndex * (3 / Math.max(words.length, 1))),
            end: (index * 3) + ((wordIndex + 1) * (3 / Math.max(words.length, 1))),
          })),
        };
      });
    }

    const step = duration / Math.max(lines.length, 1);
    return lines.map((text, index) => {
      const lineStart = index * step;
      const lineEnd = (index + 1) * step;
      const words = text.split(/\s+/).filter(Boolean);
      return {
        timeSeconds: lineStart,
        text,
        tokens: words.map((word, wordIndex) => {
          const start = lineStart + (wordIndex * ((lineEnd - lineStart) / Math.max(words.length, 1)));
          const end = lineStart + ((wordIndex + 1) * ((lineEnd - lineStart) / Math.max(words.length, 1)));
          return { text: word, start, end };
        }),
      };
    });
  }, [lrc, lyrics, audioDurationSeconds, catalogTrack?.durationSeconds]);

  const handleSelectCatalogTrack = async (track) => {
    setCatalogTrack(track);
    onTrackSelected?.(track);
    setError("");
    setCatalogPlaybackError("");
    setCatalogPlaybackUrl("");
    setActiveLyricIndex(-1);
    setActiveLyricWordIndex(-1);
    setExtractedInstrumentalUrl("");
    setExtractedTrimOffset(0);
    setAudioDurationSeconds(0);
    setSingMode(false);

    // Record a play for DB-backed tracks only.
    if (track?.sourceType !== "external") {
      apiClient.karaoke.recordPlay(track.id).catch(() => {});
    }

    const lrcContent  = track.lrcContent  || track.lrc_content  || "";
    const plainLyrics = track.plainLyrics || track.plain_lyrics || track.lyrics || "";
    const lrcUrl      = track.lrcUrl      || track.lrc_url      || "";

    let resolvedLrc   = lrcContent;
    let resolvedPlain = plainLyrics;

    // Priority 1: use inline data from catalog
    // Priority 2: fetch from lrcUrl stored on track
    if (!resolvedLrc && lrcUrl) {
      try {
        const response = await fetch(lrcUrl, { credentials: "include" });
        if (response.ok) {
          const fetched = await response.text();
          if (fetched?.trim()) resolvedLrc = fetched;
        }
      } catch { /* non-fatal */ }
    }

    // Priority 3: on-demand LRCLib lookup via server proxy
    if (!resolvedLrc && !resolvedPlain && track.artist && track.title) {
      try {
        const lrcRes = await apiClient.karaoke.getLyrics({
          artist: track.artist,
          title:  track.title,
          album:  track.album || undefined,
          duration: track.durationSeconds || undefined,
        });
        if (lrcRes?.found) {
          resolvedLrc   = lrcRes.lrc         || "";
          resolvedPlain = lrcRes.plainLyrics  || "";
        }
      } catch { /* non-fatal — sing view will show "no lyrics" gracefully */ }
    }

    setLrc(resolvedLrc);
    setLyrics(resolvedLrc || resolvedPlain);
    setWordCount(null);
    setVocalsIsolated(false);

    const audioUrl = track.instrumentalUrl || track.sourceUrl || "";
    if (!audioUrl) {
      setCatalogPlaybackError("No instrumental audio is available for this track yet — it may still be processing.");
      return;
    }

    setCatalogPlaybackLoading(true);
    try {
      const playableUrl = await getPlayableUrl(audioUrl);
      if (!playableUrl) {
        setCatalogPlaybackError("Instrumental audio is not available yet for this track.");
        return;
      }
      setCatalogPlaybackUrl(playableUrl);
      setSingMode(true);
    } catch {
      setCatalogPlaybackError("Could not load instrumental audio for this track.");
    } finally {
      setCatalogPlaybackLoading(false);
    }
  };

  if (loading && catalogLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
      </div>
    );
  }

  // ── Singing stage: full-screen, replaces catalog ─────────────────────────
  if (singMode && catalogTrack) {
    return (
      <KaraokeSingView
        track={catalogTrack}
        playbackUrl={catalogPlaybackUrl}
        playbackStartOffset={Number(catalogTrack?.playbackStartOffset || 0)}
        timedLyrics={timedLyrics}
        karaokeLines={karaokeLines}
        vtt={vtt}
        lyrics={lyrics}
        currentUser={currentUser}
        onOpenStudioPlayer={onOpenPlayer}
        onBack={() => {
          setSingMode(false);
          setCatalogPlaybackUrl("");
          setActiveLyricIndex(-1);
          setActiveLyricWordIndex(-1);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <KaraokePaywall currentUser={currentUser} userLoading={userLoading} onAuthRequired={onAuthRequired}>

        {/* ── Tab switcher ───────────────────────────────────────────── */}
        <div className="flex gap-1 border-b border-border mb-2">
          {[
            { id: "catalog", label: "Song Catalog", icon: Music2 },
            { id: "upload",  label: "Upload Song",  icon: Upload },
            { id: "library", label: "Media Library", icon: Mic },
            { id: "local",   label: "Local File",   icon: FileAudio2 },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-2 px-4 py-2 text-sm border-b-2 transition-colors -mb-px ${
                activeTab === id
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </div>

        {/* ── Tab: Song Catalog ──────────────────────────────────────── */}
        {activeTab === "catalog" && (
          <div className="space-y-4">
            {/* Genre chips — clicking scrolls to that genre section */}
            <div className="flex flex-wrap gap-2">
              {catalogGenres.map((g) => (
                <button
                  key={g}
                  onClick={() => {
                    setActiveGenre(g);
                    if (g === "All") {
                      document.getElementById("karaoke-catalog-top")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    } else {
                      document.getElementById(`genre-section-${g.replace(/[^a-z0-9]/gi, "-")}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    activeGenre === g
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {catalogLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="w-5 h-5 animate-spin text-primary" />
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="text-center py-10 text-sm text-muted-foreground">
                No songs found for "{activeGenre}".
              </div>
            ) : (
              <div id="karaoke-catalog-top" className="space-y-3">
                {/* Always render all groups sorted by genre; selected genre stays highlighted */}
                {(activeGenre === "All" ? catalog : filteredCatalog)
                  .slice()
                  .sort((a, b) => a.genre.localeCompare(b.genre))
                  .map((group) => {
                  const sectionId = `genre-section-${group.genre.replace(/[^a-z0-9]/gi, "-")}`;
                  const isActive  = activeGenre === "All" || activeGenre === group.genre || group.genre.toLowerCase().includes(activeGenre.toLowerCase());
                  const isOpen    = expandedGenres[group.genre] !== false; // default open
                  return (
                    <div
                      key={group.genre}
                      id={sectionId}
                      className={`rounded-xl border overflow-hidden transition-colors ${
                        isActive && activeGenre !== "All"
                          ? "border-primary/40"
                          : "border-border"
                      }`}
                    >
                      {/* Genre header */}
                      <button
                        onClick={() => setExpandedGenres((e) => ({ ...e, [group.genre]: !isOpen }))}
                        className={`w-full flex items-center justify-between px-4 py-2.5 transition-colors text-left ${
                          isActive && activeGenre !== "All"
                            ? "bg-primary/10 hover:bg-primary/15"
                            : "bg-secondary/30 hover:bg-secondary/50"
                        }`}
                      >
                        <span className="text-sm font-semibold text-foreground">{group.genre}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">{group.tracks.length} track{group.tracks.length !== 1 ? "s" : ""}</span>
                          {isOpen ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                        </div>
                      </button>

                      {/* Track list */}
                      {isOpen && (
                        <div className="divide-y divide-border">
                          {group.tracks.map((track) => {
                            const isSelected = catalogTrack?.id === track.id;
                            const isReady    = track.status === "Ready";
                            const hasAudio   = Boolean(track.instrumentalUrl || track.sourceUrl);
                            return (
                              <div
                                key={track.id}
                                className={`flex items-center gap-3 px-4 py-2.5 transition-colors ${
                                  isSelected ? "bg-primary/10" : "hover:bg-secondary/20"
                                }`}
                              >
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium text-foreground truncate">{track.title}</p>
                                  <p className="text-xs text-muted-foreground truncate">
                                    {track.artist}
                                    {track.year ? ` · ${track.year}` : ""}
                                    {" · "}
                                    {track.source ? `${track.source} · ` : ""}
                                    <span className={`capitalize ${isReady ? "text-green-500" : "text-muted-foreground"}`}>
                                      {track.status?.toLowerCase()}
                                    </span>
                                    {track.license ? ` · ${track.license.replace("Lyrics via LRCLIB (fair-use display only)", "Lyrics only")}` : ""}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {/* LRC / lyrics already available */}
                                  {(track.lrcContent || track.plainLyrics) && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-accent/20 text-accent">
                                      <BookOpen className="inline w-2.5 h-2.5 mr-0.5" />Lyrics
                                    </span>
                                  )}
                                  {/* Source link */}
                                  {track.sourceUrl && (
                                    <a
                                      href={track.sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="text-muted-foreground hover:text-foreground"
                                      title="View source"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                  )}
                                  {/* Select/Start singing button */}
                                  <Button
                                    size="sm"
                                    variant={isSelected ? "default" : "outline"}
                                    disabled={!hasAudio || (catalogPlaybackLoading && isSelected)}
                                    onClick={() => handleSelectCatalogTrack(track)}
                                    title={!hasAudio ? "No instrumental/source audio available yet" : "Start singing"}
                                  >
                                    {catalogPlaybackLoading && isSelected
                                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      : <Play className="w-3.5 h-3.5" />}
                                    {catalogPlaybackLoading && isSelected ? "Loading…" : "Start Singing"}
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Tab: My Library ────────────────────────────────────────── */}
        {activeTab === "upload" && (
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Upload className="w-5 h-5 text-primary" />
              <div>
                <h3 className="text-sm font-semibold text-foreground">Upload Song to Karaoke Library</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Upload your song audio (MP3, WAV, M4A, FLAC, OGG) to sing and score.
                </p>
              </div>
            </div>

            {uploadSuccess && (
              <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-3.5 space-y-2 text-xs text-green-400">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
                  <span className="font-medium">{uploadSuccess}</span>
                </div>
                {lastUploadedSong && (
                  <div className="flex items-center gap-2 pt-1 flex-wrap">
                    <Button
                      size="sm"
                      onClick={() => {
                        setCatalogTrack(lastUploadedSong);
                        setCatalogPlaybackUrl(lastUploadedSong.audioUrl || (lastUploadedSongFile ? URL.createObjectURL(lastUploadedSongFile) : ""));
                        setKaraokeLines(lastUploadedSong.karaokeLines || null);
                        setVtt(lastUploadedSong.vtt || "");
                        setSingMode(true);
                      }}
                      className="h-7 text-xs bg-green-600 hover:bg-green-700 text-white"
                    >
                      <Mic className="w-3.5 h-3.5 mr-1" /> Sing on Stage Now
                    </Button>
                    {onOpenPlayer && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenPlayer(lastUploadedSong)}
                        className="h-7 text-xs border-green-500/40 text-green-300 hover:bg-green-500/20"
                      >
                        <Sliders className="w-3.5 h-3.5 mr-1" /> Open Studio Player
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Audio File</label>
                <Input
                  type="file"
                  accept="audio/*,video/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSongUploadFile(f);
                    if (f && !uploadTitle) {
                      setUploadTitle(f.name.replace(/\.[^/.]+$/, ""));
                    }
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">Song Title</label>
                  <Input
                    placeholder="e.g. Bohemian Rhapsody"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">Artist</label>
                  <Input
                    placeholder="e.g. Queen"
                    value={uploadArtist}
                    onChange={(e) => setUploadArtist(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Genre</label>
                <Input
                  placeholder="e.g. Rock, Pop, R&B, Ballad"
                  value={uploadGenre}
                  onChange={(e) => setUploadGenre(e.target.value)}
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoExtractLyrics}
                    onChange={(e) => setAutoExtractLyrics(e.target.checked)}
                    className="rounded border-border text-primary focus:ring-primary h-4 w-4"
                  />
                  <span>Auto-extract lyrics with AI (AssemblyAI)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uploadIsPublic}
                    onChange={(e) => setUploadIsPublic(e.target.checked)}
                    className="rounded border-border text-primary focus:ring-primary h-4 w-4"
                  />
                  <span>Share with community</span>
                </label>
              </div>

              <div className="pt-2">
                <Button
                  onClick={handleUploadSongToLibrary}
                  disabled={!songUploadFile || uploading || extracting}
                  className="w-full sm:w-auto"
                >
                  {uploading || extracting ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  ) : (
                    <Upload className="w-4 h-4 mr-2" />
                  )}
                  {uploading
                    ? "Uploading song..."
                    : extracting
                    ? "Extracting lyrics with AI (1-2 min)..."
                    : "Upload & Save Song"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "library" && (
          <>
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-accent" />
            <span className="text-sm font-medium text-foreground">Upload from PC</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Upload an audio or video file into the library, then extract words from it.
          </p>
          <div className="flex flex-col gap-2">
            <Input
              type="file"
              accept="audio/*,video/*"
              onChange={(e) => setLibraryUploadFile(e.target.files?.[0] || null)}
            />
            <Button onClick={handleLibraryUpload} disabled={!libraryUploadFile || uploading}>
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {uploading ? "Uploading..." : "Upload to Library"}
            </Button>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-accent" />
            <span className="text-sm font-medium text-foreground">Library word extraction</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Pick any music or video already stored in Ravensight and turn it into words.
          </p>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          >
            <option value="">Select a media source...</option>
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.kind === "video" ? "Video" : "Music"} · {source.title}
              </option>
            ))}
          </select>
          <Button onClick={handleExtractSelected} disabled={!selectedSource || extracting}>
            {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
            {extracting ? "Extracting… (may take 1-3 min)" : "Extract Words"}
          </Button>
        </div>
          </>
        )}

        {/* ── Tab: Local File ────────────────────────────────────────── */}
        {activeTab === "local" && (
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <FileAudio2 className="w-4 h-4 text-accent" />
            <span className="text-sm font-medium text-foreground">Direct local transcription</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Transcribe a file immediately without waiting for the upload to finish.
            Vocals are isolated automatically before transcription for best accuracy.
          </p>
          <div className="flex flex-col gap-2">
            <Input
              type="file"
              accept="audio/*,video/*"
              onChange={(e) => setLocalFile(e.target.files?.[0] || null)}
            />
            <Button onClick={handleTranscribeLocal} disabled={!localFile || extracting}>
              {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              {extracting ? "Transcribing… (may take 1-3 min)" : "Transcribe Local File"}
            </Button>
          </div>
        </div>
        )}

        {extracting && (
          <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            Submitted to background transcription. This takes 1–3 minutes — please keep the page open.
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        {/* Selected catalog track info */}
        {catalogTrack && (
          <div className="rounded-lg border border-border bg-secondary/20 p-4">
            <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Selected track</p>
            <p className="text-sm font-medium text-foreground mt-1">{catalogTrack.artist} — {catalogTrack.title}</p>
            <p className="text-xs text-muted-foreground">
              {catalogTrack.genre}{catalogTrack.year ? ` · ${catalogTrack.year}` : ""}
              {" · "}{catalogTrack.license}
            </p>
          </div>
        )}

        {catalogTrack && (
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3">
            <p className="text-xs uppercase tracking-[0.2em] text-primary">Karaoke stage</p>
            {catalogPlaybackLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading instrumental...
              </div>
            ) : catalogPlaybackUrl ? (
              <audio
                ref={audioRef}
                className="w-full"
                controls
                autoPlay
                src={catalogPlaybackUrl}
                onLoadedMetadata={(event) => {
                  const duration = Number(event.currentTarget.duration || 0);
                  setAudioDurationSeconds(Number.isFinite(duration) ? duration : 0);
                }}
                onTimeUpdate={(event) => {
                  if (!timedLyrics.length) return;
                  const currentTime = event.currentTarget.currentTime || 0;
                  let nextIndex = -1;
                  for (let i = 0; i < timedLyrics.length; i += 1) {
                    if (currentTime >= timedLyrics[i].timeSeconds) nextIndex = i;
                    else break;
                  }
                  setActiveLyricIndex(nextIndex);
                  if (nextIndex < 0) {
                    setActiveLyricWordIndex(-1);
                    return;
                  }
                  const tokens = Array.isArray(timedLyrics[nextIndex]?.tokens) ? timedLyrics[nextIndex].tokens : [];
                  if (tokens.length === 0) {
                    setActiveLyricWordIndex(-1);
                    return;
                  }
                  let nextWordIndex = -1;
                  for (let i = 0; i < tokens.length; i += 1) {
                    if (currentTime >= tokens[i].start) nextWordIndex = i;
                    if (currentTime >= tokens[i].start && currentTime <= tokens[i].end) {
                      nextWordIndex = i;
                      break;
                    }
                  }
                  setActiveLyricWordIndex(nextWordIndex);
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                Choose a track with instrumental/source audio to start playback.
              </p>
            )}
            {catalogPlaybackError && <p className="text-sm text-destructive">{catalogPlaybackError}</p>}

            {(timedLyrics.length > 0 || lyrics) && (
              <div className="rounded-md border border-border bg-card p-3 max-h-64 overflow-y-auto">
                {timedLyrics.length > 0 ? (
                  <div className="space-y-1">
                    {timedLyrics.map((line, index) => (
                      <p
                        key={`${line.timeSeconds}-${index}`}
                        className={index === activeLyricIndex ? "text-sm text-primary font-medium" : "text-sm text-foreground/80"}
                      >
                        {index === activeLyricIndex && Array.isArray(line.tokens) && line.tokens.length > 0
                          ? line.tokens.map((token, tokenIndex) => (
                            <span
                              key={`${index}-${tokenIndex}-${token.text}`}
                              className={tokenIndex <= activeLyricWordIndex ? "text-primary" : "text-foreground/75"}
                            >
                              {token.text}{" "}
                            </span>
                          ))
                          : line.text}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{lyrics}</p>
                )}
              </div>
            )}
          </div>
        )}

        {selectedSource && !catalogTrack && (
          <div className="rounded-lg border border-border bg-secondary/20 p-4">
            <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Selected source</p>
            <p className="text-sm font-medium text-foreground mt-1">{selectedSource.title}</p>
            <p className="text-xs text-muted-foreground">
              {selectedSource.kind === "video" ? "Video clip" : "Music track"}
            </p>
          </div>
        )}

        <KaraokeTranscriber
          sessionId={catalogTrack?.id || selectedSource?.id || undefined}
          songMetadata={
            catalogTrack
              ? {
                  trackId: catalogTrack.id,
                  language: catalogTrack.language || "",
                  languageCodes: catalogTrack.language ? [catalogTrack.language] : [],
                }
              : null
          }
        />

        {lyrics && (
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <p className="text-xs font-medium text-accent">Extracted words</p>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {vocalsIsolated && (
                  <span className="flex items-center gap-1 text-green-500">
                    <Mic className="w-3 h-3" /> Vocals isolated
                  </span>
                )}
                {wordCount !== null && (
                  <span>{wordCount} words</span>
                )}
              </div>
            </div>

            {saveExtractedSuccess && (
              <div className="flex items-center gap-2 rounded-md border border-green-500/30 bg-green-500/10 px-3 py-1.5 text-xs text-green-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{saveExtractedSuccess}</span>
              </div>
            )}

            {/* Action buttons to consume the extracted lyrics immediately */}
            <div className="flex items-center gap-2 flex-wrap pt-1 border-b border-border/50 pb-3">
              <Button
                size="sm"
                onClick={handleSingExtracted}
                className="h-8 text-xs bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Mic className="w-3.5 h-3.5 mr-1.5" /> Sing on Stage (Word-by-Word)
              </Button>

              {onOpenPlayer && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const songTitle = selectedSource?.title || (localFile ? localFile.name.replace(/\.[^/.]+$/, "") : "Extracted Song");
                    const songArtist = selectedSource?.artist || "Custom";
                    const audioUrl = localFile ? URL.createObjectURL(localFile) : (selectedSource?.url || "");
                    onOpenPlayer({
                      id: selectedSource?.id || "extracted-track",
                      title: songTitle,
                      artist: songArtist,
                      audioUrl,
                      karaokeLines,
                      vtt,
                      lrcContent: lrc,
                      plainLyrics: lyrics,
                    });
                  }}
                  className="h-8 text-xs"
                >
                  <Sliders className="w-3.5 h-3.5 mr-1.5" /> Studio Player (EQ & Waveform)
                </Button>
              )}

              <Button
                size="sm"
                variant="secondary"
                disabled={saveExtractedLoading}
                onClick={handleSaveExtractedToSongs}
                className="h-8 text-xs"
              >
                {saveExtractedLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                ) : (
                  <Save className="w-3.5 h-3.5 mr-1.5" />
                )}
                Save to My Songs
              </Button>
            </div>
            {lrc && (
              <details className="group">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  LRC timed lyrics
                </summary>
                <div className="max-h-48 overflow-y-auto mt-2">
                  <pre className="text-xs text-foreground font-mono whitespace-pre-wrap">{lrc}</pre>
                </div>
              </details>
            )}
            <div className="max-h-64 overflow-y-auto">
              <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{lyrics}</p>
            </div>
          </div>
        )}
      </KaraokePaywall>
    </div>
  );
}
