using System.Globalization;
using System.Text;
using System.Text.Json;
using Wiseravenshare.Server.DTOs.Social;
using Wiseravenshare.Server.Services.Interfaces;

namespace Wiseravenshare.Server.Services;

/// <summary>
/// Reads social feed items and RSS items from Cloudflare D1 (wiseravenshare_db).
/// This is the primary read path in production; PostgreSQL is used as local fallback.
/// </summary>
public sealed class D1FeedReadStore : ID1FeedReadStore
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;
    private readonly ILogger<D1FeedReadStore> _logger;

    public D1FeedReadStore(
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration,
        ILogger<D1FeedReadStore> logger)
    {
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
        _logger = logger;
    }

    public Task<IReadOnlyList<SocialFeedItemDto>> GetSystemFeedItemsAsync(int take, CancellationToken cancellationToken = default)
    {
        var safeTake = Math.Clamp(take, 1, 100);
        return QueryFeedItemsAsync(
            $@"SELECT Id, ExternalId, Platform, Title, BodyText,
                      ImageUrl, PermalinkUrl, SourceName, PublishedAt, IsSystemFeed, CreatedAt
               FROM app_data_RssFeedItems
               WHERE IsDeleted = 0 AND IsSystemFeed = 1
               ORDER BY COALESCE(PublishedAt, CreatedAt) DESC
               LIMIT {safeTake};",
            cancellationToken);
    }

    public Task<IReadOnlyList<SocialFeedItemDto>> GetPublicPostsAsync(int take, CancellationToken cancellationToken = default)
    {
        var safeTake = Math.Clamp(take, 1, 100);
        return QueryPostsAsync(
            $@"SELECT Id, UserId, Content, MediaUrls, CreatedAt
               FROM app_data_Posts
               WHERE IsDeleted = 0 AND IsSensitive = 0
               ORDER BY CreatedAt DESC
               LIMIT {safeTake};",
            cancellationToken);
    }

    public bool IsConfigured()
    {
        return !string.IsNullOrWhiteSpace(_configuration["Cloudflare:D1:AccountId"])
            && !string.IsNullOrWhiteSpace(_configuration["Cloudflare:D1:DatabaseId"])
            && !string.IsNullOrWhiteSpace(ResolveApiToken());
    }

    private async Task<IReadOnlyList<SocialFeedItemDto>> QueryFeedItemsAsync(string sql, CancellationToken cancellationToken)
    {
        var rows = await ExecuteQueryAsync(sql, cancellationToken);
        if (rows is null) return Array.Empty<SocialFeedItemDto>();

        var list = new List<SocialFeedItemDto>();
        foreach (var row in rows.Value.EnumerateArray())
        {
            list.Add(new SocialFeedItemDto
            {
                ExternalId = GetString(row, "ExternalId") ?? GetString(row, "Id") ?? Guid.NewGuid().ToString(),
                Platform = GetString(row, "Platform") ?? "rss",
                Text = GetString(row, "Title") is { Length: > 0 } title
                    ? title + (GetString(row, "BodyText") is { Length: > 0 } body ? "\n" + body : string.Empty)
                    : GetString(row, "BodyText"),
                MediaUrl = GetString(row, "ImageUrl"),
                PermalinkUrl = GetString(row, "PermalinkUrl"),
                AuthorHandle = GetString(row, "SourceName"),
                CreatedAt = GetDateTimeOffset(row, "PublishedAt") ?? GetDateTimeOffset(row, "CreatedAt") ?? DateTimeOffset.UtcNow
            });
        }
        return list;
    }

    private async Task<IReadOnlyList<SocialFeedItemDto>> QueryPostsAsync(string sql, CancellationToken cancellationToken)
    {
        var rows = await ExecuteQueryAsync(sql, cancellationToken);
        if (rows is null) return Array.Empty<SocialFeedItemDto>();

        var list = new List<SocialFeedItemDto>();
        foreach (var row in rows.Value.EnumerateArray())
        {
            list.Add(new SocialFeedItemDto
            {
                ExternalId = GetString(row, "Id") ?? Guid.NewGuid().ToString(),
                Platform = "wiseravenshare",
                Text = GetString(row, "Content"),
                MediaUrl = GetFirstMedia(GetString(row, "MediaUrls")),
                CreatedAt = GetDateTimeOffset(row, "CreatedAt") ?? DateTimeOffset.UtcNow
            });
        }
        return list;
    }

    private async Task<JsonElement?> ExecuteQueryAsync(string sql, CancellationToken cancellationToken)
    {
        if (!IsConfigured())
        {
            _logger.LogWarning("D1 feed read requested but Cloudflare D1 credentials are not configured.");
            return null;
        }

        var accountId = _configuration["Cloudflare:D1:AccountId"]!;
        var databaseId = _configuration["Cloudflare:D1:DatabaseId"]!;
        var apiToken = ResolveApiToken()!;

        var url = $"https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database/{databaseId}/query";
        var payload = JsonSerializer.Serialize(new { sql });

        using var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiToken);

        var client = _httpClientFactory.CreateClient();
        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            _logger.LogWarning("D1 query failed with status {StatusCode}: {Body}", (int)response.StatusCode, body);
            return null;
        }

        using var doc = JsonDocument.Parse(body);
        if (!doc.RootElement.TryGetProperty("success", out var successNode) || !successNode.GetBoolean())
        {
            _logger.LogWarning("D1 query returned unsuccessful response.");
            return null;
        }

        if (!doc.RootElement.TryGetProperty("result", out var resultNode)
            || resultNode.ValueKind != JsonValueKind.Array
            || resultNode.GetArrayLength() == 0)
        {
            return null;
        }

        var firstResult = resultNode[0];
        if (!firstResult.TryGetProperty("results", out var rows) || rows.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        return rows.Clone();
    }

    private string? ResolveApiToken()
        => _configuration["Cloudflare:D1:ApiToken"] ?? _configuration["CLOUDFLARE_API_TOKEN"];

    private static string? GetString(JsonElement row, string propertyName)
    {
        if (!row.TryGetProperty(propertyName, out var value) || value.ValueKind == JsonValueKind.Null)
            return null;
        return value.ValueKind == JsonValueKind.String ? value.GetString() : value.ToString();
    }

    private static DateTimeOffset? GetDateTimeOffset(JsonElement row, string propertyName)
    {
        var raw = GetString(row, propertyName);
        if (string.IsNullOrWhiteSpace(raw)) return null;
        if (DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dto))
            return dto;
        return null;
    }

    private static string? GetFirstMedia(string? mediaUrlsJson)
    {
        if (string.IsNullOrWhiteSpace(mediaUrlsJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(mediaUrlsJson);
            if (doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0)
                return doc.RootElement[0].GetString();
        }
        catch { /* ignore malformed */ }
        return null;
    }
}
