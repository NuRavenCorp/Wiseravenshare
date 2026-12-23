import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import { apiClient } from "@/api/client";
import { useDirectMessage } from "@/hooks/useDirectMessage";
import {
  Send,
  Loader2,
  MessageSquare,
  ArrowLeft,
  Reply,
  X,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";

// ── helpers ───────────────────────────────────────────────────────────────────

function getInitials(name) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function Avatar({ name, avatarUrl, size = 8 }) {
  const cls = `w-${size} h-${size} rounded-full flex items-center justify-center text-xs font-semibold shrink-0`;
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [avatarUrl]);

  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className={`${cls} object-cover`}
        onError={() => setFailed(true)}
      />
    );
  }
  const colours = [
    "bg-purple-500/80 text-white",
    "bg-blue-500/80 text-white",
    "bg-green-500/80 text-white",
    "bg-orange-500/80 text-white",
    "bg-pink-500/80 text-white",
    "bg-teal-500/80 text-white",
  ];
  const idx = (name?.charCodeAt(0) ?? 0) % colours.length;
  return <div className={`${cls} ${colours[idx]}`}>{getInitials(name)}</div>;
}

function formatMsgTime(dateStr) {
  if (!dateStr) return "";
  return new Date(dateStr).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateSeparator(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

/** Group consecutive messages from same sender within 5 minutes. */
function buildGroups(messages) {
  // Only top-level messages; replies are shown inline as quotes
  const topLevel = messages.filter((m) => !m.parent_message_id);
  const groups = [];
  let cur = null;
  for (const msg of topLevel) {
    const prevTime = cur?.messages.at(-1)?.created_date;
    const gap = prevTime
      ? new Date(msg.created_date) - new Date(prevTime)
      : Infinity;
    if (!cur || cur.senderId !== String(msg.created_by_id) || gap > 5 * 60_000) {
      cur = { senderId: String(msg.created_by_id), messages: [] };
      groups.push(cur);
    }
    cur.messages.push(msg);
  }
  return groups;
}

/** Insert date-separator markers between groups from different days. */
function insertDateSeparators(groups) {
  const result = [];
  let lastDate = null;
  for (const group of groups) {
    const dateStr = formatDateSeparator(group.messages[0]?.created_date);
    if (dateStr && dateStr !== lastDate) {
      result.push({ type: "separator", label: dateStr });
      lastDate = dateStr;
    }
    result.push({ type: "group", ...group });
  }
  return result;
}

// ── component ─────────────────────────────────────────────────────────────────

export default function ChatView({
  conversation,
  currentUserId,
  onBack,
  onMessageSent,
}) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [error, setError] = useState("");
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  // Other participant info
  const other = useMemo(() => {
    const others = conversation?.other_participants ?? [];
    return others[0] ?? { display_name: "Direct Message", avatar_url: null, user_id: null };
  }, [conversation]);

  const recipientUserId = useMemo(
    () => other.user_id ?? null,
    [other],
  );

  // Real-time incoming messages
  const handleIncoming = useCallback(
    (payload) => {
      const sender = String(payload?.senderUserId ?? "").toLowerCase();
      const me = String(currentUserId ?? "").toLowerCase();
      const them = String(recipientUserId ?? "").toLowerCase();
      if (!((sender === me && payload.recipientUserId?.toLowerCase() === them) ||
            (sender === them && payload.recipientUserId?.toLowerCase() === me))) return;

      const incoming = {
        id: payload.id ?? `rt-${Date.now()}`,
        content: payload.text,
        created_by_id: payload.senderUserId,
        created_date: payload.sentAtUtc ?? new Date().toISOString(),
        realtime: true,
      };
      setMessages((prev) =>
        prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
      );
    },
    [currentUserId, recipientUserId],
  );

  const { connected, sendMessage } = useDirectMessage(currentUserId, handleIncoming);

  // Fetch persisted messages
  const fetchMessages = useCallback(async () => {
    if (!conversation) return;
    try {
      const res = await apiClient.messages.timeline(conversation.id);
      setMessages(res.items || []);
    } catch {
      setMessages([]);
    }
  }, [conversation]);

  useEffect(() => {
    setMessages([]);
    setReplyTo(null);
    setError("");
    if (!conversation) return;
    setLoading(true);
    fetchMessages().finally(() => setLoading(false));
    // Mark read when opening a conversation
    apiClient.messages.markRead(conversation.id).catch(() => null);
  }, [fetchMessages, conversation]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || !conversation || !recipientUserId) return;
    setSending(true);
    setError("");

    // Optimistic bubble
    const optimistic = {
      id: `opt-${Date.now()}`,
      content: trimmed,
      created_by_id: currentUserId,
      created_date: new Date().toISOString(),
      parent_message_id: replyTo?.id ?? null,
      optimistic: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");
    setReplyTo(null);

    try {
      await apiClient.messages.send({
        conversationId: conversation.id,
        recipientId: recipientUserId,
        content: trimmed,
        parentMessageId: replyTo?.id ?? undefined,
      });
      // Real-time ping (best-effort)
      sendMessage({ recipientUserId, text: trimmed }).catch(() => null);
      await fetchMessages();
      onMessageSent?.();
    } catch (e) {
      setError(e?.message || "Could not send message. Please try again.");
      setInput(trimmed);
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
    } finally {
      setSending(false);
    }
  };

  // ── look up replied-to message ──────────────────────────────────────────────
  const msgMap = useMemo(() => {
    const m = new Map();
    messages.forEach((msg) => m.set(String(msg.id), msg));
    return m;
  }, [messages]);

  // ── render groups ──────────────────────────────────────────────────────────
  const rows = useMemo(
    () => insertDateSeparators(buildGroups(messages)),
    [messages],
  );

  // ── empty state ────────────────────────────────────────────────────────────
  if (!conversation) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center p-8">
        <MessageSquare className="w-14 h-14 text-muted-foreground/40" />
        <div>
          <p className="text-base font-medium text-foreground">Your messages</p>
          <p className="text-sm text-muted-foreground mt-1">
            Select a conversation or start a new one.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Chat header ──────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-card shrink-0">
        {/* Mobile back */}
        <button
          type="button"
          onClick={onBack}
          className="md:hidden text-muted-foreground hover:text-foreground transition-colors mr-1"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <Avatar name={other.display_name} avatarUrl={other.avatar_url} size={9} />

        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm text-foreground truncate">
            {other.display_name}
          </p>
          <p className="text-[10px] text-muted-foreground flex items-center gap-1">
            {connected ? (
              <><Wifi className="w-2.5 h-2.5 text-green-500" /> Active now</>
            ) : (
              <><WifiOff className="w-2.5 h-2.5" /> Reconnecting…</>
            )}
          </p>
        </div>
      </div>

      {/* ── Message feed ─────────────────────────────────────────────────────── */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-1"
      >
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-5 h-5 text-primary animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-12">
            No messages yet. Say hello! 👋
          </p>
        ) : (
          rows.map((row, i) => {
            if (row.type === "separator") {
              return (
                <div key={`sep-${i}`} className="flex items-center gap-3 py-3">
                  <div className="flex-1 h-px bg-border" />
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide">
                    {row.label}
                  </span>
                  <div className="flex-1 h-px bg-border" />
                </div>
              );
            }

            // Message group
            const isMe = row.senderId === String(currentUserId);
            return (
              <div
                key={`grp-${i}`}
                className={`flex gap-2 mt-3 ${isMe ? "flex-row-reverse" : "flex-row"}`}
              >
                {/* Avatar — only shown for other's messages */}
                {!isMe ? (
                  <div className="flex flex-col justify-end pb-1">
                    <Avatar
                      name={other.display_name}
                      avatarUrl={other.avatar_url}
                      size={8}
                    />
                  </div>
                ) : (
                  <div className="w-8 shrink-0" />
                )}

                {/* Bubbles */}
                <div
                  className={`flex flex-col gap-0.5 max-w-[72%] ${isMe ? "items-end" : "items-start"}`}
                >
                  {row.messages.map((msg, mi) => {
                    const isLast = mi === row.messages.length - 1;
                    const parentMsg = msg.parent_message_id
                      ? msgMap.get(String(msg.parent_message_id))
                      : null;

                    const roundingMe =
                      mi === 0 && row.messages.length === 1
                        ? "rounded-2xl rounded-tr-sm"
                        : mi === 0
                        ? "rounded-2xl rounded-tr-sm rounded-br-sm"
                        : isLast
                        ? "rounded-2xl rounded-tr-sm rounded-tl-sm"
                        : "rounded-lg rounded-r-sm";

                    const roundingThem =
                      mi === 0 && row.messages.length === 1
                        ? "rounded-2xl rounded-tl-sm"
                        : mi === 0
                        ? "rounded-2xl rounded-tl-sm rounded-bl-sm"
                        : isLast
                        ? "rounded-2xl rounded-tl-sm rounded-tr-sm"
                        : "rounded-lg rounded-l-sm";

                    return (
                      <div
                        key={msg.id}
                        className={`group relative max-w-full ${isMe ? "items-end" : "items-start"} flex flex-col`}
                      >
                        {/* Reply quote */}
                        {parentMsg && (
                          <div
                            className={`flex items-start gap-1 mb-0.5 px-3 py-1.5 rounded-xl text-xs text-muted-foreground max-w-full border border-border/60 bg-secondary/30 ${
                              isMe ? "self-end" : "self-start"
                            }`}
                            style={{ maxWidth: "100%" }}
                          >
                            <Reply className="w-3 h-3 mt-0.5 shrink-0" />
                            <span className="truncate">{parentMsg.content?.slice(0, 80)}</span>
                          </div>
                        )}

                        {/* Bubble */}
                        <div
                          className={`px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap transition-opacity ${
                            isMe
                              ? `bg-primary text-primary-foreground ${roundingMe}`
                              : `bg-secondary text-secondary-foreground ${roundingThem}`
                          } ${msg.optimistic ? "opacity-60" : "opacity-100"}`}
                        >
                          {msg.content}
                        </div>

                        {/* Timestamp + reply action — show on last bubble of group or on hover */}
                        {isLast && (
                          <div
                            className={`flex items-center gap-2 mt-1 ${isMe ? "flex-row-reverse" : "flex-row"}`}
                          >
                            <span className="text-[10px] text-muted-foreground">
                              {msg.optimistic ? "Sending…" : formatMsgTime(msg.created_date)}
                            </span>
                          </div>
                        )}

                        {/* Reply button — appears on hover via group */}
                        {!msg.optimistic && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(msg);
                              inputRef.current?.focus();
                            }}
                            className={`absolute -top-2 ${isMe ? "left-0 -translate-x-full pl-1" : "right-0 translate-x-full pr-1"} opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground`}
                            title="Reply"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ── Reply preview ──────────────────────────────────────────────────────── */}
      {replyTo && (
        <div className="flex items-center gap-2 px-4 py-2 border-t border-border bg-secondary/30 shrink-0">
          <Reply className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="flex-1 text-xs text-muted-foreground truncate">
            Replying to:{" "}
            <span className="text-foreground">{replyTo.content?.slice(0, 60)}</span>
          </span>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── Error banner ──────────────────────────────────────────────────────── */}
      {error && (
        <p className="px-4 py-2 text-xs text-destructive border-t border-destructive/20 bg-destructive/5 shrink-0">
          {error}
        </p>
      )}

      {/* ── Input bar ─────────────────────────────────────────────────────────── */}
      <div className="flex items-end gap-2 px-4 py-3 border-t border-border bg-card shrink-0">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            // Auto-height
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder={replyTo ? "Write a reply…" : "Message…"}
          rows={1}
          className="flex-1 resize-none rounded-2xl border border-border bg-secondary/40 px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50 min-h-[42px] max-h-[120px] leading-relaxed"
        />
        <Button
          onClick={handleSend}
          disabled={sending || !input.trim()}
          size="icon"
          className="rounded-full h-10 w-10 shrink-0"
        >
          {sending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
        </Button>
      </div>
    </div>
  );
}
