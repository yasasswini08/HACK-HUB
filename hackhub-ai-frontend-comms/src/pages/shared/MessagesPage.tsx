import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Send, MessageSquare, ArrowLeft, Megaphone, Users as UsersIcon, Gavel, Search } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { useConversations, useMessages, useSendMessage } from "@/hooks/useConversations";
import { useAuth } from "@/hooks/useAuth";
import { cn, formatDate } from "@/lib/utils";
import type { Conversation } from "@/types";
import { formatDistanceToNow } from "date-fns";

function conversationIcon(type: Conversation["type"]) {
  if (type === "announcement") return <Megaphone className="h-4 w-4" />;
  if (type === "judge_team") return <Gavel className="h-4 w-4" />;
  return <UsersIcon className="h-4 w-4" />;
}

function conversationTitle(c: Conversation, myUserId: string | undefined) {
  if (c.subject) return c.subject;
  const others = c.participants.filter((p) => p._id !== myUserId);
  return others.map((p) => p.name).join(", ") || "Conversation";
}

function getInitials(name: string) {
  return name.split(" ").map(n => n[0]).join("").toUpperCase().substring(0, 2);
}

export function MessagesPage() {
  const { user } = useAuth();
  const location = useLocation();
  const { data, isLoading } = useConversations();
  const [activeId, setActiveId] = useState<string | null>((location.state as { conversationId?: string } | null)?.conversationId ?? null);
  const [showListOnMobile, setShowListOnMobile] = useState(!activeId);

  const conversations = data?.conversations ?? [];

  useEffect(() => {
    if (!activeId && conversations.length > 0) setActiveId(conversations[0]._id);
  }, [conversations, activeId]);

  const active = conversations.find((c) => c._id === activeId) ?? null;

  return (
    <div className="flex h-[calc(100vh-8rem)] gap-4 w-full">
      {/* Conversation list */}
      <div
        className={cn(
          "w-full shrink-0 overflow-hidden sm:w-[320px] flex flex-col",
          "bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)]",
          showListOnMobile ? "block" : "hidden sm:flex"
        )}
      >
        <div className="border-b-2 border-[var(--hackhub-ink)]/10 p-4 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-[var(--hackhub-ink)] tracking-tight font-[var(--font-display)]">Messages</h2>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--hackhub-ink)]/40" />
            <Input className="pl-9 bg-[var(--hackhub-cream)] border-2 border-[var(--hackhub-ink)]/20 rounded-2xl" placeholder="Search conversations..." />
          </div>
        </div>
        <div className="h-full overflow-y-auto scrollbar-thin">
          {isLoading && <Spinner label="Loading conversations..." />}
          {!isLoading && conversations.length === 0 && (
            <div className="p-6">
              <EmptyState
                icon={<MessageSquare className="h-5 w-5" />}
                title="No conversations yet"
                description="Threads with organizers, judges, and teams will show up here."
              />
            </div>
          )}
          {conversations.map((c) => {
            const isActive = activeId === c._id;
            return (
              <button
                key={c._id}
                onClick={() => {
                  setActiveId(c._id);
                  setShowListOnMobile(false);
                }}
                className={cn(
                  "flex w-full items-start gap-3 border-b border-[var(--hackhub-ink)]/10 p-4 text-left transition-all duration-200",
                  isActive ? "bg-[var(--hackhub-orange)]/10" : "hover:bg-[var(--hackhub-cream)]"
                )}
              >
                <div className={cn(
                  "mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--hackhub-ink)]",
                  isActive ? "bg-[var(--hackhub-orange)] text-white" : "bg-white text-[var(--hackhub-ink)]/60"
                )}>
                  {conversationIcon(c.type)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className={cn(
                      "truncate text-sm font-bold",
                      isActive ? "text-[var(--hackhub-orange)]" : "text-[var(--hackhub-ink)]"
                    )}>
                      {conversationTitle(c, user?._id)}
                    </p>
                    <span className="text-[10px] text-[var(--hackhub-ink)]/40 whitespace-nowrap shrink-0">
                      {c.updatedAt ? formatDistanceToNow(new Date(c.updatedAt), { addSuffix: true }) : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <p className="truncate text-xs text-[var(--hackhub-ink)]/50 flex-1">{c.lastMessagePreview || "No messages yet"}</p>
                    {c.unreadCount > 0 && (
                      <span className="flex h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--hackhub-orange)] border border-[var(--hackhub-ink)]" />
                    )}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Active thread */}
      <div className={cn(
        "flex flex-1 flex-col overflow-hidden",
        "bg-white border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)]",
        showListOnMobile ? "hidden sm:flex" : "flex"
      )}>
        {!active ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState icon={<MessageSquare className="h-8 w-8 text-[var(--hackhub-ink)]/30" />} title="Your Workspace" description="Select a conversation from the left to start messaging." />
          </div>
        ) : (
          <ThreadView conversation={active} myUserId={user?._id} onBack={() => setShowListOnMobile(true)} />
        )}
      </div>
    </div>
  );
}

function ThreadView({ conversation, myUserId, onBack }: { conversation: Conversation; myUserId: string | undefined; onBack: () => void }) {
  const { data, isLoading } = useMessages(conversation._id);
  const sendMut = useSendMessage(conversation._id);
  const [draft, setDraft] = useState("");

  const messages = data?.messages ?? [];
  const canPost = conversation.type !== "announcement" || conversation.createdBy === myUserId;

  const handleSend = async () => {
    if (!draft.trim()) return;
    const text = draft;
    setDraft("");
    try {
      await sendMut.mutateAsync(text);
    } catch {
      setDraft(text);
    }
  };

  return (
    <>
      <div className="flex items-center gap-3 border-b-2 border-[var(--hackhub-ink)]/10 p-4 bg-[var(--hackhub-cream)]">
        <button className="sm:hidden flex h-8 w-8 items-center justify-center rounded-2xl border-2 border-[var(--hackhub-ink)] text-[var(--hackhub-ink)] hover:bg-white transition-colors" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--hackhub-orange)]/15 border-2 border-[var(--hackhub-ink)] text-[var(--hackhub-orange)]">
          {conversationIcon(conversation.type)}
        </div>
        <div>
          <p className="text-sm font-bold text-[var(--hackhub-ink)] font-[var(--font-display)]">{conversationTitle(conversation, myUserId)}</p>
          <p className="text-xs text-[var(--hackhub-ink)]/50 mt-0.5">{conversation.participants.length} participant{conversation.participants.length !== 1 ? "s" : ""}</p>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6 bg-[var(--hackhub-cream)] scrollbar-thin">
        {isLoading && <Spinner label="Loading messages..." />}
        {!isLoading && messages.length === 0 && (
          <div className="h-full flex items-center justify-center">
            <EmptyState icon={<MessageSquare className="h-5 w-5" />} title="No messages yet" description="Say hello to get the conversation started." />
          </div>
        )}
        {messages.map((m) => {
          const mine = m.sender._id === myUserId;
          return (
            <div key={m._id} className={cn("flex w-full items-end gap-2", mine ? "justify-end" : "justify-start")}>
              {!mine && (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--hackhub-blue)]/20 border-2 border-[var(--hackhub-ink)] text-[9px] font-bold text-[var(--hackhub-ink)]">
                  {getInitials(m.sender.name)}
                </div>
              )}
              <div className={cn(
                "relative max-w-[75%] px-4 py-2.5",
                mine
                  ? "bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] rounded-2xl rounded-br-sm shadow-[0_3px_0_var(--hackhub-ink)]"
                  : "bg-white border-2 border-[var(--hackhub-ink)] rounded-2xl rounded-bl-sm shadow-[0_3px_0_var(--hackhub-ink)]"
              )}>
                {!mine && <p className="mb-1 text-xs font-bold text-[var(--hackhub-orange)]">{m.sender.name}</p>}
                <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">{m.body}</p>
                <p className={cn(
                  "mt-1.5 text-[10px] text-right",
                  mine ? "text-white/70" : "text-[var(--hackhub-ink)]/40"
                )}>{formatDate(m.createdAt)}</p>
              </div>
            </div>
          );
        })}
      </div>

      {canPost ? (
        <div className="p-4 bg-white border-t-2 border-[var(--hackhub-ink)]/10">
          <div className="flex items-end gap-3 rounded-2xl border-2 border-[var(--hackhub-ink)] bg-white p-1.5 focus-within:ring-2 focus-within:ring-[var(--hackhub-orange)] focus-within:border-[var(--hackhub-orange)] transition-all">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Type your message..."
              className="flex-1 resize-none bg-transparent px-3 py-2 text-sm outline-none placeholder:text-[var(--hackhub-ink)]/30 scrollbar-thin max-h-32 min-h-[40px]"
              rows={1}
              style={{
                 height: "auto"
              }}
            />
            <button
              onClick={handleSend}
              disabled={sendMut.isPending || !draft.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--hackhub-orange)] text-white border-2 border-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)] disabled:opacity-40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_4px_0_var(--hackhub-ink)] active:translate-y-[1px] active:shadow-none mb-0.5 mr-0.5"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="border-t-2 border-[var(--hackhub-ink)]/10 p-4 text-center bg-[var(--hackhub-cream)]">
          <p className="text-xs font-bold text-[var(--hackhub-ink)]/50">
            Only the organizer can post announcements in this thread.
          </p>
        </div>
      )}
    </>
  );
}
