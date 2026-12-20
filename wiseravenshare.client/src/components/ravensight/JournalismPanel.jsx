import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/api/client";
import {
  Loader2,
  ShieldCheck,
  Eye,
  XCircle,
  Newspaper,
  TrendingUp,
  MapPin,
  ExternalLink,
  Heart,
  MessageCircle,
  Share2,
  Plus,
  AlertTriangle,
  Radio,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import JournalismReportForm from "@/components/journalism/JournalismReportForm";
import JournalismReportMedia from "@/components/journalism/JournalismReportMedia";

const STATUS_CONFIG = {
  verified: {
    icon: ShieldCheck,
    color: "text-green-500",
    bg: "bg-green-500/10",
    border: "border-green-500/30",
    label: "Verified",
  },
  under_review: {
    icon: Eye,
    color: "text-amber-500",
    bg: "bg-amber-500/10",
    border: "border-amber-500/30",
    label: "Under Review",
  },
  rejected: {
    icon: XCircle,
    color: "text-destructive",
    bg: "bg-destructive/10",
    border: "border-destructive/30",
    label: "Rejected",
  },
};

// Normalize legacy status values from the DB to current keys
function normalizeVerificationStatus(raw) {
  const v = (raw || "").toLowerCase();
  if (v === "verified") return "verified";
  if (v === "rejected") return "rejected";
  // Legacy: unverified, flagged, challenged, disputed, pending → under_review
  return "under_review";
}

const FILTER_TABS = [
  { key: "all", label: "All Reports" },
  { key: "verified", label: "Verified" },
  { key: "under_review", label: "Under Review" },
  { key: "rejected", label: "Rejected" },
];

function getScoreColor(score) {
  if (score >= 80) return "text-green-500";
  if (score >= 60) return "text-accent";
  if (score >= 40) return "text-orange-500";
  return "text-destructive";
}

function getScoreBar(score) {
  if (score >= 80) return "bg-green-500";
  if (score >= 60) return "bg-accent";
  if (score >= 40) return "bg-orange-500";
  return "bg-destructive";
}

export default function JournalismPanel() {
  const [allPosts, setAllPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [actionDrafts, setActionDrafts] = useState({});
  const [recordingActionFor, setRecordingActionFor] = useState("");

  const loadPosts = useCallback(async () => {
    setLoading(true);
    try {
      // Always fetch all reports; filter client-side so tab counts stay correct
      const reportPage = await apiClient.entities.JournalismReport.filter({}, {
        sort: "-created_date",
        limit: 100,
      });
      const reports = reportPage.items || [];
      if (reports.length === 0) {
        setAllPosts([]);
        return;
      }

      const postFetches = reports.map(async (report) => {
        if (!report?.post_id) {
          return {
            id: report.id,
            sourcePostId: null,
            created_by_id: report.created_by_id,
            content: [report.headline, report.description].filter(Boolean).join("\n\n"),
            status: "published",
            truth_status: normalizeVerificationStatus(report.verification_status),
            truth_score: report.truth_score || 0,
            region: report.region || "",
            external_source: report.source_url || "",
            like_count: 0,
            comment_count: 0,
            share_count: 0,
          };
        }

        try {
          const post = await apiClient.requestJson(`/api/posts/${encodeURIComponent(report.post_id)}`, { method: "GET" });
          if (!post || post.isDeleted) return null;

          return {
            ...post,
            sourcePostId: report.post_id,
            truth_status: normalizeVerificationStatus(report.verification_status),
            truth_score: typeof post.truth_score === "number" ? post.truth_score : report.truth_score,
            region: report.region || post.region || post.locationName || "",
            external_source: report.source_url || post.external_source || "",
          };
        } catch {
          return {
            id: report.id,
            created_by_id: report.created_by_id,
            content: [report.headline, report.description].filter(Boolean).join("\n\n"),
            status: "published",
            truth_status: normalizeVerificationStatus(report.verification_status),
            truth_score: report.truth_score || 0,
            region: report.region || "",
            external_source: report.source_url || "",
            like_count: 0,
            comment_count: 0,
            share_count: 0,
          };
        }
      });

      const resolved = (await Promise.all(postFetches))
        .filter(Boolean)
        .sort((a, b) => (b.truth_score || 0) - (a.truth_score || 0));

      setAllPosts(resolved);
    } finally {
      setLoading(false);
    }
  }, []);

  // Derive filtered list and per-tab counts from the full set
  const counts = {
    all: allPosts.length,
    verified: allPosts.filter((p) => p.truth_status === "verified").length,
    under_review: allPosts.filter((p) => p.truth_status === "under_review").length,
    rejected: allPosts.filter((p) => p.truth_status === "rejected").length,
  };

  const posts = filter === "all" ? allPosts : allPosts.filter((p) => p.truth_status === filter);

  useEffect(() => {
    loadPosts();
    apiClient.auth.isAuthenticated().then(async (authed) => {
      if (authed) {
        try { setCurrentUser(await apiClient.auth.me()); } catch {}
      }
    });
  }, [loadPosts]);

  const handleRecordAction = useCallback(async (post) => {
    if (!currentUser) return;
    const targetPostId = post?.sourcePostId || post?.id;
    if (!targetPostId) return;

    const raw = String(actionDrafts[targetPostId] || "").trim();
    if (!raw) return;

    const now = new Date();
    const timestamp = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const payload = `[News Action ${timestamp}] ${raw}`;

    setRecordingActionFor(String(targetPostId));
    try {
      await apiClient.posts.addComment(targetPostId, { content: payload });
      setAllPosts((prev) =>
        prev.map((item) =>
          String(item.id) === String(post.id)
            ? { ...item, comment_count: Number(item.comment_count || 0) + 1 }
            : item
        )
      );
      setActionDrafts((prev) => ({ ...prev, [targetPostId]: "" }));
    } finally {
      setRecordingActionFor("");
    }
  }, [actionDrafts, currentUser]);

  return (
    <>
      {/* Header */}
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-heading text-2xl text-foreground flex items-center gap-2">
            <Newspaper className="w-6 h-6 text-primary" /> Amateur Journalism
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Reports ranked by verification and truth score. Find high-integrity
            stories first.
          </p>
        </div>
        <Button
          onClick={() => setShowForm((s) => !s)}
          variant={showForm ? "outline" : "default"}
        >
          <Plus className="w-4 h-4" />
          {showForm ? "Cancel" : "New Report"}
        </Button>
      </div>

      {showForm && (
        <div className="mb-8">
          <JournalismReportForm
            onPublished={() => {
              setShowForm(false);
              loadPosts();
            }}
          />
        </div>
      )}

      {/* Filter tabs with live counts */}
      <div className="flex gap-2 mb-6 overflow-x-auto pb-1">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilter(tab.key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm whitespace-nowrap transition-colors ${
              filter === tab.key
                ? "bg-primary text-primary-foreground"
                : "bg-card border border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {tab.label}
            {!loading && (
              <span
                className={`text-xs rounded-full px-1.5 py-0.5 min-w-[1.25rem] text-center leading-none ${
                  filter === tab.key
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {counts[tab.key] ?? 0}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      ) : posts.length === 0 ? (
        <div className="text-center py-20">
          <Newspaper className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">No journalism reports found.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post, idx) => {
            const statusConfig =
              STATUS_CONFIG[post.truth_status] || STATUS_CONFIG.under_review;
            const StatusIcon = statusConfig.icon;
            return (
              <div
                key={post.id}
                id={`post-${post.id}`}
                data-story-id={post.id}
                className="p-5 rounded-xl border border-border bg-card hover:border-primary/30 transition-all scroll-mt-24"
              >
                <div className="flex items-start gap-4">
                  <div className="shrink-0 w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-heading text-lg">
                    {idx + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span
                        className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${statusConfig.bg} ${statusConfig.color} ${statusConfig.border} border`}
                      >
                        <StatusIcon className="w-3 h-3" />
                        {statusConfig.label}
                      </span>
                      {post.region && (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="w-3 h-3" /> {post.region}
                        </span>
                      )}
                      {post.external_source && (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground truncate max-w-[200px]">
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {post.external_source}
                          </span>
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-foreground/90 leading-relaxed line-clamp-3 mb-3">
                      {post.content}
                    </p>
                    <div className="mb-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs text-muted-foreground flex items-center gap-1">
                          <TrendingUp className="w-3 h-3" /> Truth Score
                        </span>
                        <span
                          className={`text-sm font-semibold ${getScoreColor(
                            post.truth_score
                          )}`}
                        >
                          {post.truth_score || 0}/100
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getScoreBar(
                            post.truth_score || 0
                          )} transition-all`}
                          style={{
                            width: `${post.truth_score || 0}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Heart className="w-3 h-3" />
                        {post.like_count || 0}
                      </span>
                      <span className="flex items-center gap-1">
                        <MessageCircle className="w-3 h-3" />
                        {post.comment_count || 0}
                      </span>
                      <span className="flex items-center gap-1">
                        <Share2 className="w-3 h-3" />
                        {post.share_count || 0}
                      </span>
                      {post.challenge_count > 0 && (
                        <span className="flex items-center gap-1 text-orange-500">
                          <AlertTriangle className="w-3 h-3" />
                          {post.challenge_count} challenges
                        </span>
                      )}
                    </div>
                    <div className="mt-3 rounded-lg border border-border bg-background/40 p-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
                        <Radio className="w-3 h-3" />
                        Real-time newsroom action log
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          value={actionDrafts[post.sourcePostId || post.id] || ""}
                          onChange={(event) =>
                            setActionDrafts((prev) => ({
                              ...prev,
                              [post.sourcePostId || post.id]: event.target.value,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handleRecordAction(post);
                            }
                          }}
                          disabled={!currentUser || !post.sourcePostId || recordingActionFor === String(post.sourcePostId || post.id)}
                          placeholder={!post.sourcePostId ? "Link a source post to record live actions." : "Record real-time action (e.g., source confirmed, quote added)."}
                          className="flex-1 rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                        />
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => handleRecordAction(post)}
                          disabled={!currentUser || !post.sourcePostId || recordingActionFor === String(post.sourcePostId || post.id) || !String(actionDrafts[post.sourcePostId || post.id] || "").trim()}
                        >
                          {recordingActionFor === String(post.sourcePostId || post.id) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                          Record Action
                        </Button>
                      </div>
                    </div>
                    <JournalismReportMedia
                      post={post}
                      isAuthor={currentUser?.id === post.created_by_id}
                      onMediaChange={loadPosts}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}