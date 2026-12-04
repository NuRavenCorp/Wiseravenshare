using Wiseravenshare.Server.DTOs.Social;

namespace Wiseravenshare.Server.Services.Interfaces;

/// <summary>
/// Read-only access to social feed items and RSS items stored in Cloudflare D1.
/// Used as the production-first read path; PostgreSQL is the local fallback.
/// </summary>
public interface ID1FeedReadStore
{
    /// <summary>Returns the latest system RSS feed items from D1.</summary>
    Task<IReadOnlyList<SocialFeedItemDto>> GetSystemFeedItemsAsync(int take, CancellationToken cancellationToken = default);

    /// <summary>Returns public posts from D1.</summary>
    Task<IReadOnlyList<SocialFeedItemDto>> GetPublicPostsAsync(int take, CancellationToken cancellationToken = default);

    /// <summary>True when D1 credentials are present in configuration.</summary>
    bool IsConfigured();
}
