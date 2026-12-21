import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { apiClient } from "@/api/client";
import { useDirectMessage } from "@/hooks/useDirectMessage";
import { Send, Loader2, MessageSquare, Wifi, WifiOff, Reply, CornerDownRight, X, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export default function ChatView({ conversation, currentUserId }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [error, setError] = useState("");
  const [publishingId, setPublishingId] = useState(null);
  const scrollRef = useRef(null);

  // Derive the other participant's ID from the conversation.
  const recipientUserId = useMemo(() => {
    if (!conversation?.participants || !currentUserId) return null;
    return (
      conversation.participants.find(
        (id) => String(id).toLowerCase() !== String(currentUserId).toLowerCase(),
      ) ?? null
    );
  }, [conversation, currentUserId]);

  const handleIncoming = useCallback((payload) => {
    // Accept messages that belong to this conversation (either direction).
    const sender = String(payload?.senderUserId ?? "").toLowerCase();
    const recipient = String(payload?.recipientUserId ?? "").toLowerCase();
    const me = String(currentUserId ?? "").toLowerCase();
    const other = String(recipientUserId ?? "").toLowerCase();

    const belongsHere =
      (sender === me && recipient === other) ||
      (sender === other && recipient === me);

    if (!belongsHere) return;

    const incoming = {
      id: payload.id ?? `rt-${Date.now()}`,
      content: payload.text,
      created_by_id: payload.senderUserId,
      created_date: payload.sentAtUtc ?? new Date().toISOString(),
      realtime: true,
    };

    setMessages((prev) => {
      // Deduplicate by id.
      if (prev.some((m) => m.id === incoming.id)) return prev;
      return [...prev, incoming];
    });
  }, [currentUserId, recipientUserId]);

  const { connected, sendMessage } = useDirectMessage(currentUserId, handleIncoming);

  const fetchMessages = useCallback(async () => {
    if (!conversation) return;
    try {
      const res = await apiClient.entities.Message.filter(
        { conversation_id: conversation.id },
        { sort: "created_date", limit: 100 },
      );
      setMessages(res.items || []);
    } catch {
      setMessages([]);
    }
  }, [conversation]);

  useEffect(() => {
    setLoading(true);
    setReplyTo(null);
    setError("");
    fetchMessages().finally(() => setLoading(false));
  }, [fetchMessages]);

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

    // Optimistically append the message locally.
    const optimistic = {
      id: `opt-${Date.now()}`,
      content: trimmed,
      created_by_id: currentUserId,
      created_date: new Date().toISOString(),
      optimistic: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");

    try {
      await apiClient.messages.send({
        conversationId: conversation.id,
        recipientId: recipientUserId,
        content: trimmed,
        parentMessageId: replyTo?.id,
      });

      try {
        await sendMessage({ recipientUserId, text: trimmed });
      } catch (error) {
        console.warn("Message was saved, but real-time delivery failed.", error);
      }

      await fetchMessages();
      setReplyTo(null);
    } catch (e) {
      console.error("Send message failed", e);
      setInput(trimmed);
      setError(e?.message || "The message could not be sent.");
      // Remove optimistic message on failure so the user knows to retry.
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
    } finally {
      setSending(false);
    }
  };

  const publishThread = async (message) => {
    setPublishingId(message.id);
    setError("");
    try {
      await apiClient.messages.publishThread(message.id);
    } catch (e) {
      setError(e?.message || "The thread could not be published to your feed.");
    } finally {
      setPublishingId(null);
    }
  };

  const replyMap = useMemo(() => {
    const grouped = new Map();
    messages.forEach((message) => {
      const parentId = String(message.parent_message_id || "");
      if (!parentId) return;
      const siblings = grouped.get(parentId) || [];
      siblings.push(message);
      grouped.set(parentId, siblings);
    });
    return grouped;
  }, [messages]);

  const renderMessage = (message, depth = 0) => {
    const isMe =
      String(message.created_by_id ?? "").toLowerCase() ===
      String(currentUserId ?? "").toLowerCase();
    const replies = replyMap.get(String(message.id)) || [];

    return (
      <div key={message.id} className={depth > 0 ? "ml-5 border-l border-border/70 pl-3 mt-2" : ""}>
        <div className={`flex ${isMe ? "justify-end" : "justify-start"}`}>
          <div
            className={`max-w-[82%] rounded-lg px-3 py-2 text-sm transition-opacity ${
              isMe
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-secondary-foreground"
            } ${message.optimistic ? "opacity-60" : "opacity-100"}`}
          >
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className={`text-[10px] ${isMe ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                {message.optimistic ? "Sending…" : new Date(message.created_date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
              <button
                type="button"
                onClick={() => setReplyTo(message)}
                className={`text-[10px] inline-flex items-center gap-1 hover:underline ${
                  isMe ? "text-primary-foreground/80" : "text-primary"
                }`}
              >
                <Reply className="w-3 h-3" /> Reply
              </button>
              {isMe && depth === 0 && !message.optimistic && (
                <button
                  type="button"
                  onClick={() => publishThread(message)}
                  disabled={publishingId === message.id}
                  className="text-[10px] inline-flex items-center gap-1 text-primary-foreground/80 hover:underline disabled:opacity-50"
                  title="Publish your authored branch to your feed"
                >
                  <Share2 className="w-3 h-3" />
                  {publishingId === message.id ? "Publishing…" : "Share to feed"}
                </button>
              )}
            </div>
          </div>
        </div>
        {replies.map((reply) => renderMessage(reply, depth + 1))}
      </div>
    );
  };

  if (!conversation) {
    return (
      <div className="rounded-lg border border-border bg-card flex items-center justify-center">
        <div className="text-center">
          <MessageSquare className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">Select a conversation to start chatting</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card flex flex-col overflow-hidden">
      <div className="p-3 border-b border-border flex items-center justify-between">
        <span className="font-heading text-sm text-foreground">Direct Message</span>
        <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
          {connected ? (
            <><Wifi className="w-3 h-3 text-green-500" /> Live</>
          ) : (
            <><WifiOff className="w-3 h-3" /> Reconnecting…</>
          )}
        </span>
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-5 h-5 text-primary animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No messages yet. Say hello!</p>
        ) : (
          messages.filter((message) => !message.parent_message_id).map((message) => renderMessage(message))
        )}
      </div>
      {replyTo && (
        <div className="px-3 py-2 bg-secondary/40 border-t border-border flex items-center justify-between">
          <span className="text-xs text-muted-foreground flex items-center gap-1 truncate">
            <CornerDownRight className="w-3 h-3 shrink-0" />
            Replying to: <span className="truncate">{replyTo.content?.slice(0, 50)}</span>
          </span>
          <button type="button" onClick={() => setReplyTo(null)} className="text-muted-foreground hover:text-foreground shrink-0 ml-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {error && <p className="px-3 py-2 text-xs text-destructive border-t border-border">{error}</p>}
      <div className="p-3 border-t border-border flex gap-2">
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={replyTo ? "Write a threaded reply…" : "Type an instant message…"}
          rows={1}
          className="resize-none min-h-[40px] max-h-24"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <Button
          onClick={handleSend}
          disabled={sending || !input.trim()}
          size="icon"
          className="h-10 w-10 shrink-0"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </Button>
      </div>
    </div>
  );
}