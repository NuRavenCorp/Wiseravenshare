namespace Wiseravenshare.Server.Entities;

public sealed class CompatPodcast
{
    public string Id { get; set; } = string.Empty;
    public string CreatedById { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string Title { get; set; } = string.Empty;
    public double EpisodeNumber { get; set; }
    public string SubjectMatter { get; set; } = string.Empty;
    public string? Script { get; set; }
    public string ScriptStatus { get; set; } = "draft";
    public string ItineraryJson { get; set; } = "[]";
    public string LineupStatus { get; set; } = "pending";
    public string Status { get; set; } = "planning";
    public string BoardStage { get; set; } = "backlog";
    public bool IsPremium { get; set; }
    public string? EpisodeMediaUri { get; set; }
    public string? RawMediaUri { get; set; }
    public string? IntroUri { get; set; }
    public string? OutroUri { get; set; }
    public string? TeaserText { get; set; }
    public string? TeaserVideoUri { get; set; }
    public double? PriceMonthly { get; set; }
    public double? PriceOneTime { get; set; }
    public string AiPricingJson { get; set; } = "{}";
    public string TeamIdsJson { get; set; } = "[]";
    public string ProductionTimelineJson { get; set; } = "[]";
    public double ViewCount { get; set; }
    public DateTime CreatedDate { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedDate { get; set; } = DateTime.UtcNow;
}
