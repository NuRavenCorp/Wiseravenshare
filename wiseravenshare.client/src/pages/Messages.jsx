import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/api/client";
import { useAuth } from "@/lib/AuthContext";
import Navbar from "@/components/landing/Navbar";
import ConversationList from "@/components/messages/ConversationList";
import ChatView from "@/components/messages/ChatView";

export default function Messages() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mobileView, setMobileView] = useState("list"); // "list" | "chat"

  const fetchConversations = useCallback(async () => {
    try {
      const res = await apiClient.messages.conversations();
      setConversations(res.items || []);
    } catch {
      // fall back to empty — ChatView still usable if conversation already selected
      setConversations([]);
    }
  }, []);

  useEffect(() => {
    fetchConversations().finally(() => setLoading(false));
  }, [fetchConversations]);

  const handleSelect = useCallback(
    (id) => {
      setSelectedId(id);
      setMobileView("chat");
    },
    [],
  );

  const handleBack = useCallback(() => setMobileView("list"), []);

  const selected = conversations.find((c) => String(c.id) === String(selectedId)) ?? null;

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-background">
      <Navbar />
      {/* IM shell — full height below navbar */}
      <div className="flex flex-1 overflow-hidden">
        {/* Conversation sidebar */}
        <div
          className={`${
            mobileView === "chat" ? "hidden" : "flex"
          } md:flex flex-col w-full md:w-80 shrink-0 border-r border-border bg-card`}
        >
          <ConversationList
            conversations={conversations}
            currentUserId={user?.id}
            selectedId={selectedId}
            onSelect={handleSelect}
            loading={loading}
            onConversationCreated={fetchConversations}
          />
        </div>

        {/* Chat pane */}
        <div
          className={`${
            mobileView === "list" ? "hidden" : "flex"
          } md:flex flex-1 flex-col overflow-hidden`}
        >
          <ChatView
            conversation={selected}
            currentUserId={user?.id}
            onBack={handleBack}
            onMessageSent={fetchConversations}
          />
        </div>
      </div>
    </div>
  );
}
