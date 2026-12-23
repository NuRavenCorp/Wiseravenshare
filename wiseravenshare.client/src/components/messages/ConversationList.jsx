import React, { useState } from "react";
import { apiClient } from "@/api/client";
import { MessageCircle, Loader2, Plus, X, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// ── helpers ──────────────────────────────────────────────────────────────────

function getInitials(name) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function relativeTime(dateStr) {
  if (!dateStr) return "";
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  if (diff < 172_800_000) return "Yesterday";
  return new Date(dateStr).toLocaleDateString([], { month: "short", day: "numeric" });
}

function Avatar({ name, avatarUrl, size = 10 }) {
  const cls = `w-${size} h-${size} rounded-full flex items-center justify-center text-xs font-semibold shrink-0`;
  const [failed, setFailed] = useState(false);

  React.useEffect(() => setFailed(false), [avatarUrl]);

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
  if (avatarUrl) {
    return <img src={avatarUrl} alt={name} className={`${cls} object-cover`} />;
  }
  // deterministic colour from name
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

// ── component ─────────────────────────────────────────────────────────────────

export default function ConversationList({
  conversations,
  currentUserId,
  selectedId,
  onSelect,
  loading,
  onConversationCreated,
}) {
  const [showNew, setShowNew] = useState(false);
  const [search, setSearch] = useState("");
  const [email, setEmail] = useState("");
  const [firstMsg, setFirstMsg] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const handleStart = async () => {
    if (!email.trim() || !firstMsg.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiClient.messages.send({
        recipientEmail: email.trim(),
        content: firstMsg.trim(),
      });
      if (res?.error) throw new Error(res.error);
      setEmail("");
      setFirstMsg("");
      setShowNew(false);
      await onConversationCreated?.();
    } catch (e) {
      setError(e.message || "Failed to start conversation.");
    } finally {
      setSending(false);
    }
  };

  const getOther = (conv) => {
    const others = conv.other_participants ?? [];
    return others[0] ?? { display_name: "Direct Message", avatar_url: null };
  };

  const filtered = conversations.filter((c) => {
    if (!search) return true;
    const name = getOther(c).display_name ?? "";
    const preview = c.last_message?.content ?? "";
    return (
      name.toLowerCase().includes(search.toLowerCase()) ||
      preview.toLowerCase().includes(search.toLowerCase())
    );
  });

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <span className="font-heading text-base font-semibold text-foreground">Messages</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setShowNew((v) => !v)}
          title={showNew ? "Cancel" : "New message"}
        >
          {showNew ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        </Button>
      </div>

      {/* Search */}
      <div className="px-3 py-2 border-b border-border shrink-0">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search conversations…"
            className="pl-8 h-8 text-sm bg-secondary/40"
          />
        </div>
      </div>

      {/* New conversation form */}
      {showNew && (
        <div className="px-3 py-3 border-b border-border bg-secondary/20 space-y-2 shrink-0">
          <Input
            placeholder="Recipient email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-8 text-sm"
            autoFocus
          />
          <Input
            placeholder="Say something…"
            value={firstMsg}
            onChange={(e) => setFirstMsg(e.target.value)}
            className="h-8 text-sm"
            onKeyDown={(e) => e.key === "Enter" && handleStart()}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <Button
            onClick={handleStart}
            disabled={sending || !email.trim() || !firstMsg.trim()}
            size="sm"
            className="w-full"
          >
            {sending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
            Start conversation
          </Button>
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-5 h-5 text-primary animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 px-6 text-center gap-3">
            <MessageCircle className="w-10 h-10 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">
              {search ? "No matches found." : "No conversations yet."}
            </p>
            {!search && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowNew(true)}
              >
                Start a conversation
              </Button>
            )}
          </div>
        ) : (
          filtered.map((conv) => {
            const other = getOther(conv);
            const isSelected = String(conv.id) === String(selectedId);
            const preview = conv.last_message?.content ?? "";
            const ts = relativeTime(conv.last_message_at);
            const unread = conv.unread_count ?? 0;

            return (
              <button
                key={conv.id}
                onClick={() => onSelect(conv.id)}
                className={`w-full text-left flex items-center gap-3 px-3 py-3 border-b border-border/40 transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 outline-none ${
                  isSelected ? "bg-primary/10 hover:bg-primary/10" : ""
                }`}
              >
                <Avatar
                  name={other.display_name}
                  avatarUrl={other.avatar_url}
                  size={10}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-1">
                    <span className={`text-sm truncate ${unread > 0 ? "font-semibold text-foreground" : "font-medium text-foreground"}`}>
                      {other.display_name}
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">{ts}</span>
                  </div>
                  <div className="flex items-center gap-1 mt-0.5">
                    <p className={`text-xs truncate flex-1 ${unread > 0 ? "text-foreground" : "text-muted-foreground"}`}>
                      {preview || <em className="opacity-60">No messages yet</em>}
                    </p>
                    {unread > 0 && (
                      <span className="bg-primary text-primary-foreground text-[9px] font-bold rounded-full px-1.5 py-0.5 shrink-0">
                        {unread > 99 ? "99+" : unread}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
