namespace Wiseravenshare.Server.Entities;

public class PodcastMember
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string PodcastId { get; set; } = string.Empty;
    public string Identifier { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string Role { get; set; } = "guest";
    public string? Responsibility { get; set; }
    public string? Device { get; set; }
    public Guid AddedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}
