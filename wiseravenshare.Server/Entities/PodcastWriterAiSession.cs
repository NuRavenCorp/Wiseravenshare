namespace Wiseravenshare.Server.Entities;

public class PodcastWriterAiSession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string PodcastId { get; set; } = string.Empty;
    public string WriterIdentifier { get; set; } = string.Empty;
    public string Status { get; set; } = "awaiting_answers";
    public string QuestionsJson { get; set; } = "[]";
    public string AnswersJson { get; set; } = "[]";
    public string DraftScript { get; set; } = string.Empty;
    public string ApprovedScript { get; set; } = string.Empty;
    public bool SendToHostImmediately { get; set; }
    public int? DispatchIntervalMinutes { get; set; }
    public DateTime? NextDispatchAtUtc { get; set; }
    public DateTime? LastDispatchedAtUtc { get; set; }
    public Guid CreatedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}
