import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Plus } from "lucide-react";

const PODCAST_FORM_DRAFT_KEY = "wrs_podcast_quickcreate_draft_v1";

export default function PodcastForm({ onCreate }) {
  const [title, setTitle] = useState("");
  const [episodeNumber, setEpisodeNumber] = useState("");
  const [subjectMatter, setSubjectMatter] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PODCAST_FORM_DRAFT_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw);
      setTitle(typeof draft?.title === "string" ? draft.title : "");
      setEpisodeNumber(typeof draft?.episodeNumber === "string" ? draft.episodeNumber : "");
      setSubjectMatter(typeof draft?.subjectMatter === "string" ? draft.subjectMatter : "");
    } catch {
      // Ignore draft restore errors.
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        PODCAST_FORM_DRAFT_KEY,
        JSON.stringify({
          title,
          episodeNumber,
          subjectMatter,
        })
      );
    } catch {
      // Ignore draft save errors.
    }
  }, [title, episodeNumber, subjectMatter]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title || !episodeNumber || !subjectMatter) return;
    setSaving(true);
    try {
      await onCreate({
        title,
        episode_number: Number(episodeNumber),
        subject_matter: subjectMatter,
        is_premium: true,
        price_monthly: 499,
        ai_pricing: {
          assemblyai_setup: {
            automatic_transcription: true,
            speaker_diarization: true,
            auto_chapters: true,
            content_insights: true,
            voice_agent: false,
            speaker_labels: true,
            iab_categories: true,
            sentiment_analysis: true,
            provider: "assemblyai",
            updated_at: new Date().toISOString(),
          },
        },
      });
      setTitle("");
      setEpisodeNumber("");
      setSubjectMatter("");
      try {
        localStorage.removeItem(PODCAST_FORM_DRAFT_KEY);
      } catch {
        // Ignore draft clear errors.
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Title</Label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Episode title"
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Episode #</Label>
          <Input
            type="number"
            min="1"
            value={episodeNumber}
            onChange={(e) => setEpisodeNumber(e.target.value)}
            placeholder="1"
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Subject Matter</Label>
          <Input
            value={subjectMatter}
            onChange={(e) => setSubjectMatter(e.target.value)}
            placeholder="Topic of the episode"
          />
        </div>
      </div>
      <Button
        type="submit"
        disabled={saving || !title || !episodeNumber || !subjectMatter}
        className="w-full"
      >
        {saving ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Plus className="w-4 h-4" />
        )}
        Start Episode
      </Button>
    </form>
  );
}