using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Wiseravenshare.Server.DTOs.Social;
using Wiseravenshare.Server.Entities;
using Wiseravenshare.Server.Services.Interfaces;

namespace Wiseravenshare.Server.Services;

public interface INewsAggregationService
{
    Task<NewsSearchResponse> SearchNewsAsync(string query, string? language, int limit, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<BbcLanguageOption>> GetBbcSupportedLanguagesAsync(CancellationToken cancellationToken = default);
}

public sealed class NewsAggregationService : INewsAggregationService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private static readonly Dictionary<string, string> BbcLanguageMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["en"] = "english",
        ["english"] = "english",
        ["ar"] = "arabic",
        ["arabic"] = "arabic",
        ["zh"] = "chinese",
        ["chinese"] = "chinese",
        ["id"] = "indonesian",
        ["indonesian"] = "indonesian",
        ["fr"] = "french",
        ["french"] = "french",
        ["es"] = "spanish",
        ["spanish"] = "spanish",
        ["ru"] = "russian",
        ["russian"] = "russian",
        ["pt"] = "portuguese",
        ["portuguese"] = "portuguese",
        ["bn"] = "bengali",
        ["bengali"] = "bengali",
        ["hi"] = "hindi",
        ["hindi"] = "hindi",
        ["ur"] = "urdu",
        ["urdu"] = "urdu",
        ["ja"] = "japanese",
        ["japanese"] = "japanese",
        ["ko"] = "korean",
        ["korean"] = "korean",
        ["tr"] = "turkish",
        ["turkish"] = "turkish",
        ["vi"] = "vietnamese",
        ["vietnamese"] = "vietnamese"
    };

    private readonly HttpClient _httpClient;
    private readonly IRssFeedService _rssFeedService;
    private readonly IConfiguration _configuration;
    private readonly ILogger<NewsAggregationService> _logger;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ID1FeedReadStore _d1FeedStore;

    public NewsAggregationService(
        HttpClient httpClient,
        IRssFeedService rssFeedService,
        IConfiguration configuration,
        ILogger<NewsAggregationService> logger,
        IServiceScopeFactory scopeFactory,
        ID1FeedReadStore d1FeedStore)
    {
        _httpClient = httpClient;
        _rssFeedService = rssFeedService;
        _configuration = configuration;
        _logger = logger;
        _scopeFactory = scopeFactory;
        _d1FeedStore = d1FeedStore;

        // Keep each provider call short to avoid request timeout amplification.
        _httpClient.Timeout = TimeSpan.FromSeconds(8);
        if (_httpClient.DefaultRequestHeaders.UserAgent.Count == 0)
        {
            _httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("Wiseravenshare-News/1.0");
        }
    }

    public async Task<NewsSearchResponse> SearchNewsAsync(string query, string? language, int limit, CancellationToken cancellationToken = default)
    {
        var normalizedQuery = string.IsNullOrWhiteSpace(query) ? "breaking news" : query.Trim();
        var normalizedLanguage = string.IsNullOrWhiteSpace(language) ? "en" : language.Trim().ToLowerInvariant();
        var normalizedLimit = Math.Clamp(limit, 1, 50);

        var providerTasks = new[]
        {
            // ── existing providers ─────────────────────────────────────────
            FetchBbcNewsApiAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchGoogleNewsRssAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchNprRssAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchNewsDataIoAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchMediastackAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchSerpApiAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            // ── free RSS — always on, no key required ─────────────────────
            FetchGenericRssAsync("reuters",    "Reuters",           "https://feeds.reuters.com/reuters/topNews",                                    normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("aljazeera",  "Al Jazeera",        "https://www.aljazeera.com/xml/rss/all.xml",                                   normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("dw",         "Deutsche Welle",    "https://rss.dw.com/rdf/rss-en-all",                                           normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("france24",   "France 24",         "https://www.france24.com/en/rss",                                             normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("voa",        "Voice of America",  "https://www.voanews.com/api/z_opjpeg-pu9fga",                                 normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("abc-news",   "ABC News",          "https://feeds.abcnews.com/abcnews/topstories",                                 normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("cbs-news",   "CBS News",          "https://www.cbsnews.com/latest/rss/main",                                     normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("nbc-news",   "NBC News",          "https://feeds.nbcnews.com/nbcnews/public/news",                               normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("thehill",    "The Hill",          "https://thehill.com/rss/syndicator/19110/feed/",                              normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("politico",   "Politico",          "https://rss.politico.com/politics-news.xml",                                  normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("guardian",   "The Guardian",      "https://www.theguardian.com/world/rss",                                       normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("apnews",     "AP News",           "https://apnews.com/rss",                                                      normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("foxnews",    "Fox News",          "https://moxie.foxnews.com/google-publisher/latest.xml",                       normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("usa-today",  "USA Today",         "https://rssfeeds.usatoday.com/usatoday-NewsTopStories",                       normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("time",       "TIME",              "https://time.com/newsfeed/",                                                  normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("techcrunch", "TechCrunch",        "https://techcrunch.com/feed/",                                                normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("wired",      "Wired",             "https://www.wired.com/feed/rss",                                              normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("bbc-world",  "BBC World",         "https://feeds.bbci.co.uk/news/world/rss.xml",                                 normalizedQuery, normalizedLimit, cancellationToken),
            FetchGenericRssAsync("euronews",   "Euronews",          "https://www.euronews.com/rss",                                                normalizedQuery, normalizedLimit, cancellationToken),
            // ── optional API key sources ──────────────────────────────────
            FetchGNewsApiAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchGuardianApiAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            FetchTheNewsApiAsync(normalizedQuery, normalizedLanguage, normalizedLimit, cancellationToken),
            // ── WiseRavenShare amateur journalists — always on ────────────
            FetchWrsAmateurJournalismAsync(normalizedQuery, normalizedLimit, cancellationToken)
        };
        var providers = (await Task.WhenAll(providerTasks)).ToList();

        var merged = providers
            .SelectMany(p => p.Articles)
            .Where(a => !string.IsNullOrWhiteSpace(a.Title))
            .GroupBy(CreateDeduplicationKey)
            .Select(group =>
            {
                // Pick the most recently published article, but prefer one with an image.
                var best = group
                    .OrderByDescending(x => !string.IsNullOrWhiteSpace(x.ImageUrl))
                    .ThenByDescending(x => x.PublishedAtUtc ?? DateTimeOffset.MinValue)
                    .First();

                // If the winner still has no image, try to borrow one from any sibling.
                if (string.IsNullOrWhiteSpace(best.ImageUrl))
                {
                    var sibling = group.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x.ImageUrl));
                    if (sibling is not null)
                    {
                        best.ImageUrl = sibling.ImageUrl;
                    }
                }

                return best;
            })
            .OrderByDescending(a => a.PublishedAtUtc ?? DateTimeOffset.MinValue)
            .Take(normalizedLimit)
            .ToList();

        foreach (var article in merged)
        {
            article.MarkerKey = CreateDeduplicationKey(article);
        }

        // ── D1 fallback: if all providers returned 0 live results, serve cached system feed items ──
        if (merged.Count == 0 && _d1FeedStore.IsConfigured())
        {
            try
            {
                var d1Items = await _d1FeedStore.GetSystemFeedItemsAsync(normalizedLimit, cancellationToken);
                if (d1Items.Count > 0)
                {
                    _logger.LogInformation("All external news providers returned 0 results; serving {Count} items from D1 cache.", d1Items.Count);
                    var d1Articles = d1Items.Select(item => new NewsArticle
                    {
                        Title = item.Text?.Split('\n', 2)[0] ?? string.Empty,
                        Description = item.Text?.Contains('\n') == true ? item.Text.Substring(item.Text.IndexOf('\n') + 1).Trim() : null,
                        Url = item.PermalinkUrl,
                        ImageUrl = item.MediaUrl,
                        Source = item.AuthorHandle,
                        Provider = item.Platform ?? "d1",
                        PublishedAtUtc = item.CreatedAt,
                        MarkerKey = item.PermalinkUrl ?? item.ExternalId
                    }).ToList();

                    return new NewsSearchResponse
                    {
                        Query = normalizedQuery,
                        Language = normalizedLanguage,
                        FetchedAtUtc = DateTimeOffset.UtcNow,
                        Articles = d1Articles,
                        ProviderStatuses = providers
                            .Select(p => new NewsProviderStatus
                            {
                                Provider = p.Provider,
                                Configured = p.Configured,
                                Succeeded = p.Succeeded,
                                ReturnedCount = p.Articles.Count,
                                Error = p.Error
                            })
                            .Append(new NewsProviderStatus { Provider = "d1_cache", Configured = true, Succeeded = true, ReturnedCount = d1Articles.Count })
                            .ToList()
                    };
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "D1 feed fallback failed; returning empty result set.");
            }
        }

        return new NewsSearchResponse
        {
            Query = normalizedQuery,
            Language = normalizedLanguage,
            FetchedAtUtc = DateTimeOffset.UtcNow,
            Articles = merged,
            ProviderStatuses = providers
                .Select(p => new NewsProviderStatus
                {
                    Provider = p.Provider,
                    Configured = p.Configured,
                    Succeeded = p.Succeeded,
                    ReturnedCount = p.Articles.Count,
                    Error = p.Error
                })
                .ToList()
        };
    }

    public async Task<IReadOnlyList<BbcLanguageOption>> GetBbcSupportedLanguagesAsync(CancellationToken cancellationToken = default)
    {
        var baseUrl = (_configuration["NewsApis:BbcNewsApi:BaseUrl"] ?? "https://bbc-news-api.vercel.app").TrimEnd('/');
        var url = $"{baseUrl}/languages";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("BBC languages request failed with status {StatusCode}: {Body}", (int)response.StatusCode, TrimError(body));
                return [];
            }

            var payload = JsonSerializer.Deserialize<BbcLanguagesEnvelope>(body, JsonOptions);
            if (payload?.Languages is null)
            {
                return [];
            }

            return payload.Languages
                .Where(language => !string.IsNullOrWhiteSpace(language.Code))
                .Select(language => new BbcLanguageOption
                {
                    Code = language.Code,
                    Name = string.IsNullOrWhiteSpace(language.Name) ? language.Code : language.Name,
                    Url = language.Url,
                    Description = language.Description
                })
                .ToList();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "BBC languages request failed.");
            return [];
        }
    }

    private async Task<ProviderFetchResult> FetchBbcNewsApiAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "bbcapi";
        var enabled = !_configuration.GetValue<bool?>("NewsApis:BbcNewsApi:Enabled").HasValue
            || _configuration.GetValue<bool>("NewsApis:BbcNewsApi:Enabled");
        if (!enabled)
        {
            return ProviderFetchResult.NotConfigured(providerName, "BBC provider is disabled by configuration.");
        }

        var baseUrl = (_configuration["NewsApis:BbcNewsApi:BaseUrl"] ?? "https://bbc-news-api.vercel.app").TrimEnd('/');
        var bbcLanguage = ToBbcLanguage(language);
        var url = $"{baseUrl}/latest?lang={Uri.EscapeDataString(bbcLanguage)}";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;

            if (root.TryGetProperty("status", out var statusNode)
                && statusNode.TryGetInt32(out var remoteStatus)
                && remoteStatus >= 400)
            {
                var remoteError = root.TryGetProperty("error", out var errorNode) ? errorNode.GetString() : "BBC API returned error status.";
                return ProviderFetchResult.Failed(providerName, remoteError ?? "BBC API returned error status.");
            }

            var articles = new List<NewsArticle>();
            foreach (var section in root.EnumerateObject())
            {
                var sectionName = section.Name;
                if (sectionName.Equals("status", StringComparison.OrdinalIgnoreCase)
                    || sectionName.Equals("timestamp", StringComparison.OrdinalIgnoreCase)
                    || sectionName.Equals("elapsed time", StringComparison.OrdinalIgnoreCase)
                    || sectionName.Equals("error", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (section.Value.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (var item in section.Value.EnumerateArray())
                {
                    var title = item.TryGetProperty("title", out var titleNode) ? titleNode.GetString() : null;
                    var summary = item.TryGetProperty("summary", out var summaryNode) ? summaryNode.GetString() : null;
                    var link = item.TryGetProperty("news_link", out var linkNode) ? linkNode.GetString() : null;
                    var imageLink = item.TryGetProperty("image_link", out var imageNode) ? imageNode.GetString() : null;

                    if (string.IsNullOrWhiteSpace(title))
                    {
                        continue;
                    }

                    if (!IsMatchForQuery(query, title, summary))
                    {
                        continue;
                    }

                    articles.Add(new NewsArticle
                    {
                        Provider = providerName,
                        Source = "BBC News",
                        Title = title,
                        Description = summary,
                        Url = link,
                        ImageUrl = imageLink,
                        Author = null,
                        PublishedAtUtc = null
                    });
                }
            }

            if (articles.Count > limit)
            {
                articles = articles.Take(limit).ToList();
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "BBC API request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "BBC API request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private async Task<ProviderFetchResult> FetchGoogleNewsRssAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "google-news-rss";
        var enabled = !_configuration.GetValue<bool?>("NewsApis:GoogleNewsRss:Enabled").HasValue
            || _configuration.GetValue<bool>("NewsApis:GoogleNewsRss:Enabled");
        if (!enabled)
        {
            return ProviderFetchResult.NotConfigured(providerName, "Google News RSS is disabled by configuration.");
        }

        var normalizedQuery = string.IsNullOrWhiteSpace(query) ? "breaking news" : query.Trim();
        var feedUrl = BuildGoogleNewsRssUrl(normalizedQuery, language);

        try
        {
            var items = await _rssFeedService.FetchAndParseFeedAsync(feedUrl, Math.Min(limit, 20));
            var articles = items
                .Where(item => IsMatchForQuery(normalizedQuery, item.Text, item.Text))
                .Select(item => MapRssItemToArticle(providerName, "Google News", item))
                .Where(article => !string.IsNullOrWhiteSpace(article.Title))
                .ToList();

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Google News RSS request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Google News RSS request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private async Task<ProviderFetchResult> FetchNprRssAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "npr-rss";
        var enabled = !_configuration.GetValue<bool?>("NewsApis:NprRss:Enabled").HasValue
            || _configuration.GetValue<bool>("NewsApis:NprRss:Enabled");
        if (!enabled)
        {
            return ProviderFetchResult.NotConfigured(providerName, "NPR RSS is disabled by configuration.");
        }

        if (!string.IsNullOrWhiteSpace(language) && !language.StartsWith("en", StringComparison.OrdinalIgnoreCase))
        {
            return ProviderFetchResult.NotConfigured(providerName, "NPR RSS currently supports English-only feeds.");
        }

        var feedUrl = (_configuration["NewsApis:NprRss:FeedUrl"] ?? "https://feeds.npr.org/1001/rss.xml").Trim();

        try
        {
            var items = await _rssFeedService.FetchAndParseFeedAsync(feedUrl, Math.Min(limit * 2, 30));
            var articles = items
                .Where(item => IsMatchForQuery(query, item.Text, item.Text))
                .Select(item => MapRssItemToArticle(providerName, "NPR", item))
                .Where(article => !string.IsNullOrWhiteSpace(article.Title))
                .Take(limit)
                .ToList();

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "NPR RSS request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "NPR RSS request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private async Task<ProviderFetchResult> FetchNewsDataIoAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "newsdataio";
        var providerLimit = Math.Min(limit, 10);
        var apiKey = _configuration["NewsApis:NewsDataIo:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return ProviderFetchResult.NotConfigured(providerName, "NewsDataIO API key is missing.");
        }

        var url =
            $"https://newsdata.io/api/1/latest?apikey={Uri.EscapeDataString(apiKey)}&q={Uri.EscapeDataString(query)}&language={Uri.EscapeDataString(language)}&size={providerLimit}";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("results", out var results)
                || results.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in results.EnumerateArray())
            {
                var source = item.TryGetProperty("source_id", out var sourceId) ? sourceId.GetString() : null;
                var author = item.TryGetProperty("creator", out var creatorNode) && creatorNode.ValueKind == JsonValueKind.Array
                    ? string.Join(", ", creatorNode.EnumerateArray().Select(c => c.GetString()).Where(v => !string.IsNullOrWhiteSpace(v)))
                    : null;

                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = source,
                    Title = item.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = item.TryGetProperty("description", out var description) ? description.GetString() : null,
                    Url = item.TryGetProperty("link", out var link) ? link.GetString() : null,
                    ImageUrl = item.TryGetProperty("image_url", out var image) ? image.GetString() : null,
                    Author = author,
                    PublishedAtUtc = ParseDate(item, "pubDate")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "NewsDataIO request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "NewsDataIO request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private async Task<ProviderFetchResult> FetchMediastackAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "mediastack";
        var apiKey = _configuration["NewsApis:Mediastack:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return ProviderFetchResult.NotConfigured(providerName, "Mediastack API key is missing.");
        }

        var url =
            $"https://api.mediastack.com/v1/news?access_key={Uri.EscapeDataString(apiKey)}&keywords={Uri.EscapeDataString(query)}&languages={Uri.EscapeDataString(language)}&limit={limit}&sort=published_desc";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("data", out var data)
                || data.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in data.EnumerateArray())
            {
                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = item.TryGetProperty("source", out var source) ? source.GetString() : null,
                    Title = item.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = item.TryGetProperty("description", out var description) ? description.GetString() : null,
                    Url = item.TryGetProperty("url", out var link) ? link.GetString() : null,
                    ImageUrl = item.TryGetProperty("image", out var image) ? image.GetString() : null,
                    Author = item.TryGetProperty("author", out var author) ? author.GetString() : null,
                    PublishedAtUtc = ParseDate(item, "published_at")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Mediastack request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Mediastack request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private async Task<ProviderFetchResult> FetchSerpApiAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "serpapi";
        var apiKey = _configuration["NewsApis:SerpApi:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return ProviderFetchResult.NotConfigured(providerName, "SerpApi key is missing.");
        }

        var url =
            $"https://serpapi.com/search.json?engine=google_news&q={Uri.EscapeDataString(query)}&hl={Uri.EscapeDataString(language)}&num={Math.Min(limit, 20)}&api_key={Uri.EscapeDataString(apiKey)}";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("news_results", out var newsResults)
                || newsResults.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in newsResults.EnumerateArray())
            {
                string? source = null;
                if (item.TryGetProperty("source", out var sourceNode))
                {
                    source = sourceNode.ValueKind == JsonValueKind.Object && sourceNode.TryGetProperty("name", out var sourceName)
                        ? sourceName.GetString()
                        : sourceNode.GetString();
                }

                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = source,
                    Title = item.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = item.TryGetProperty("snippet", out var snippet) ? snippet.GetString() : null,
                    Url = item.TryGetProperty("link", out var link) ? link.GetString() : null,
                    ImageUrl = item.TryGetProperty("thumbnail", out var thumbnail) ? thumbnail.GetString() : null,
                    Author = null,
                    PublishedAtUtc = ParseDate(item, "date")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "SerpApi request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "SerpApi request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    // ── Generic RSS helper (covers all no-key RSS feeds) ─────────────────
    private async Task<ProviderFetchResult> FetchGenericRssAsync(
        string providerName, string sourceName, string feedUrl,
        string query, int limit, CancellationToken cancellationToken)
    {
        var configKey = $"NewsApis:{providerName}:Enabled";
        var enabledOverride = _configuration.GetValue<bool?>(configKey.Replace("-", "").Replace("_", ""));
        if (enabledOverride == false)
        {
            return ProviderFetchResult.NotConfigured(providerName, $"{sourceName} is disabled by configuration.");
        }

        try
        {
            var items = await _rssFeedService.FetchAndParseFeedAsync(feedUrl, Math.Min(limit * 3, 30));
            var articles = items
                .Where(item => IsMatchForQuery(query, item.Text, item.Text))
                .Select(item => MapRssItemToArticle(providerName, sourceName, item))
                .Where(article => !string.IsNullOrWhiteSpace(article.Title))
                .Take(limit)
                .ToList();

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogDebug(ex, "{Source} RSS request timed out.", sourceName);
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "{Source} RSS request failed.", sourceName);
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    // ── GNews API (free tier: 100 req/day, returns images) ───────────────
    private async Task<ProviderFetchResult> FetchGNewsApiAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "gnews";
        var apiKey = _configuration["NewsApis:GNews:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return ProviderFetchResult.NotConfigured(providerName, "GNews API key is missing.");
        }

        var url =
            $"https://gnews.io/api/v4/top-headlines?q={Uri.EscapeDataString(query)}&token={Uri.EscapeDataString(apiKey)}&lang={Uri.EscapeDataString(language)}&max={Math.Min(limit, 10)}";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("articles", out var articlesNode)
                || articlesNode.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in articlesNode.EnumerateArray())
            {
                var sourceNode = item.TryGetProperty("source", out var src) ? src : default;
                var sourceName = sourceNode.ValueKind == JsonValueKind.Object && sourceNode.TryGetProperty("name", out var srcName)
                    ? srcName.GetString() : null;

                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = sourceName,
                    Title = item.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = item.TryGetProperty("description", out var desc) ? desc.GetString() : null,
                    Url = item.TryGetProperty("url", out var link) ? link.GetString() : null,
                    ImageUrl = item.TryGetProperty("image", out var img) ? img.GetString() : null,
                    Author = item.TryGetProperty("source", out var srcNode) && srcNode.TryGetProperty("name", out var srcNameNode) ? srcNameNode.GetString() : null,
                    PublishedAtUtc = ParseDate(item, "publishedAt")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "GNews API request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "GNews API request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    // ── The Guardian Open Platform (free: 500 req/day, has images) ───────
    private async Task<ProviderFetchResult> FetchGuardianApiAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "guardian-api";
        if (!string.IsNullOrWhiteSpace(language) && !language.StartsWith("en", StringComparison.OrdinalIgnoreCase))
        {
            return ProviderFetchResult.NotConfigured(providerName, "Guardian API supports English only.");
        }

        var apiKey = _configuration["NewsApis:Guardian:ApiKey"] ?? "test";
        var url =
            $"https://content.guardianapis.com/search?q={Uri.EscapeDataString(query)}&api-key={Uri.EscapeDataString(apiKey)}&show-fields=trailText,thumbnail&page-size={Math.Min(limit, 10)}&order-by=newest";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("response", out var resp)
                || !resp.TryGetProperty("results", out var results)
                || results.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in results.EnumerateArray())
            {
                var fields = item.TryGetProperty("fields", out var f) ? f : default;
                var thumbnail = fields.ValueKind == JsonValueKind.Object && fields.TryGetProperty("thumbnail", out var tn) ? tn.GetString() : null;
                var trailText = fields.ValueKind == JsonValueKind.Object && fields.TryGetProperty("trailText", out var tt) ? tt.GetString() : null;

                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = "The Guardian",
                    Title = item.TryGetProperty("webTitle", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = trailText,
                    Url = item.TryGetProperty("webUrl", out var url2) ? url2.GetString() : null,
                    ImageUrl = thumbnail,
                    Author = "The Guardian",
                    PublishedAtUtc = ParseDate(item, "webPublicationDate")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Guardian API request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Guardian API request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    // ── TheNewsAPI.com (free tier: 100 req/day, has images) ──────────────
    private async Task<ProviderFetchResult> FetchTheNewsApiAsync(string query, string language, int limit, CancellationToken cancellationToken)
    {
        const string providerName = "thenewsapi";
        // Support both hierarchical config and flat env var naming on hosts like DigitalOcean.
        var apiKey = _configuration["NewsApis:TheNewsApi:ApiKey"]
            ?? _configuration["NEWS_API_KEY"];
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return ProviderFetchResult.NotConfigured(providerName, "TheNewsAPI key is missing.");
        }

        var url =
            $"https://api.thenewsapi.com/v1/news/top?api_token={Uri.EscapeDataString(apiKey)}&search={Uri.EscapeDataString(query)}&language={Uri.EscapeDataString(language)}&limit={Math.Min(limit, 10)}";

        try
        {
            using var response = await _httpClient.GetAsync(url, cancellationToken);
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return ProviderFetchResult.Failed(providerName, $"HTTP {(int)response.StatusCode}: {TrimError(body)}");
            }

            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("data", out var data)
                || data.ValueKind != JsonValueKind.Array)
            {
                return ProviderFetchResult.Success(providerName, []);
            }

            var articles = new List<NewsArticle>();
            foreach (var item in data.EnumerateArray())
            {
                articles.Add(new NewsArticle
                {
                    Provider = providerName,
                    Source = item.TryGetProperty("source", out var src) ? src.GetString() : null,
                    Title = item.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                    Description = item.TryGetProperty("description", out var desc) ? desc.GetString() : null,
                    Url = item.TryGetProperty("url", out var link) ? link.GetString() : null,
                    ImageUrl = item.TryGetProperty("image_url", out var img) ? img.GetString() : null,
                    Author = item.TryGetProperty("source", out var src2) ? src2.GetString() : null,
                    PublishedAtUtc = ParseDate(item, "published_at")
                });
            }

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "TheNewsAPI request timed out.");
            return ProviderFetchResult.Failed(providerName, "Provider request timed out.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "TheNewsAPI request failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private static string CreateDeduplicationKey(NewsArticle article)
    {
        if (!string.IsNullOrWhiteSpace(article.Url))
        {
            return article.Url.Trim().ToLowerInvariant();
        }

        return article.Title.Trim().ToLowerInvariant();
    }

    private static DateTimeOffset? ParseDate(JsonElement element, string propertyName)
    {
        if (!element.TryGetProperty(propertyName, out var node))
        {
            return null;
        }

        var value = node.GetString();
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed)
            ? parsed
            : null;
    }

    private static string TrimError(string body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return "Unknown error";
        }

        return body.Length <= 400 ? body : body[..400];
    }

    private static bool IsMatchForQuery(string query, string? title, string? summary)
    {
        var normalizedQuery = (query ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(normalizedQuery) || normalizedQuery.Equals("breaking news", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return (title?.Contains(normalizedQuery, StringComparison.OrdinalIgnoreCase) ?? false)
            || (summary?.Contains(normalizedQuery, StringComparison.OrdinalIgnoreCase) ?? false);
    }

    private static string ToBbcLanguage(string language)
    {
        if (string.IsNullOrWhiteSpace(language))
        {
            return "english";
        }

        return BbcLanguageMap.TryGetValue(language.Trim(), out var mapped)
            ? mapped
            : "english";
    }

    private static NewsArticle MapRssItemToArticle(string providerName, string fallbackSource, SocialFeedItemDto item)
    {
        var (title, summary) = SplitFeedText(item.Text);
        return new NewsArticle
        {
            Provider = providerName,
            Source = string.IsNullOrWhiteSpace(item.AuthorHandle) ? fallbackSource : item.AuthorHandle,
            Title = title,
            Description = summary,
            Url = item.PermalinkUrl,
            ImageUrl = item.MediaUrl,
            Author = item.AuthorHandle,
            PublishedAtUtc = item.CreatedAt
        };
    }

    private static (string title, string summary) SplitFeedText(string? text)
    {
        var raw = (text ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(raw))
        {
            return (string.Empty, string.Empty);
        }

        var sections = raw
            .Split(["\r\n\r\n", "\n\n"], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        if (sections.Length == 0)
        {
            return (raw, string.Empty);
        }

        var title = sections[0];
        var summary = sections.Length > 1
            ? string.Join(" ", sections.Skip(1))
            : string.Empty;

        return (title, summary);
    }

    private static string BuildGoogleNewsRssUrl(string query, string language)
    {
        var (hl, gl, ceidLanguage) = ToGoogleNewsLocale(language);
        return $"https://news.google.com/rss/search?q={Uri.EscapeDataString(query)}&hl={Uri.EscapeDataString(hl)}&gl={Uri.EscapeDataString(gl)}&ceid={Uri.EscapeDataString($"{gl}:{ceidLanguage}")}";
    }

    private static (string hl, string gl, string ceidLanguage) ToGoogleNewsLocale(string language)
    {
        return (language ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "en" or "english" => ("en-US", "US", "en"),
            "es" or "spanish" => ("es-419", "MX", "es-419"),
            "fr" or "french" => ("fr-FR", "FR", "fr"),
            "de" or "german" => ("de-DE", "DE", "de"),
            "it" or "italian" => ("it-IT", "IT", "it"),
            "pt" or "portuguese" => ("pt-BR", "BR", "pt-419"),
            "ja" or "japanese" => ("ja-JP", "JP", "ja"),
            _ => ("en-US", "US", "en")
        };
    }

    private async Task<ProviderFetchResult> FetchWrsAmateurJournalismAsync(
        string query,
        int limit,
        CancellationToken cancellationToken)
    {
        const string providerName = "WRS-Amateurs";
        try
        {
            await using var scope = _scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<Wiseravenshare.Server.Infrastructure.Data.AppDbContext>();

            // Ensure the table exists (idempotent, cheap on subsequent calls via PG catalog cache).
            await db.Database.ExecuteSqlRawAsync(
                """
                CREATE TABLE IF NOT EXISTS app_data.compat_journalism_reports (
                    id TEXT PRIMARY KEY,
                    created_by_id TEXT NOT NULL,
                    post_id TEXT NULL,
                    headline TEXT NOT NULL,
                    description TEXT NULL,
                    region TEXT NULL,
                    image_url TEXT NULL,
                    source_url TEXT NULL,
                    verification_status TEXT NOT NULL DEFAULT 'under_review',
                    created_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_verification_status
                    ON app_data.compat_journalism_reports(verification_status);
                CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_created_date
                    ON app_data.compat_journalism_reports(created_date DESC);
                """,
                cancellationToken);

            var normalizedQuery = query.ToLowerInvariant();
            var rows = await db.CompatJournalismReports
                .AsNoTracking()
                .Where(r => r.VerificationStatus != "rejected")
                .OrderByDescending(r => r.CreatedDate)
                .Take(limit * 2)
                .ToListAsync(cancellationToken);

            // If a query term is supplied filter by headline/description/region relevance.
            if (!string.IsNullOrWhiteSpace(normalizedQuery)
                && normalizedQuery != "breaking news")
            {
                var queryTokens = normalizedQuery
                    .Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Where(t => t.Length > 2)
                    .ToArray();

                if (queryTokens.Length > 0)
                {
                    rows = rows
                        .Where(r =>
                            queryTokens.Any(token =>
                                (r.Headline?.Contains(token, StringComparison.OrdinalIgnoreCase) == true)
                                || (r.Description?.Contains(token, StringComparison.OrdinalIgnoreCase) == true)
                                || (r.Region?.Contains(token, StringComparison.OrdinalIgnoreCase) == true)))
                        .ToList();
                }
            }

            var articles = rows
                .Take(limit)
                .Select(r => new NewsArticle
                {
                    Provider = providerName,
                    Source = "WRS-Amateurs",
                    Title = r.Headline,
                    Description = r.Description,
                    Url = r.SourceUrl,
                    ImageUrl = r.ImageUrl,
                    Author = null,
                    PublishedAtUtc = new DateTimeOffset(r.CreatedDate, TimeSpan.Zero),
                })
                .ToList();

            return ProviderFetchResult.Success(providerName, articles);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "WRS-Amateurs journalism fetch failed.");
            return ProviderFetchResult.Failed(providerName, ex.Message);
        }
    }

    private sealed class ProviderFetchResult
    {
        public required string Provider { get; init; }
        public required bool Configured { get; init; }
        public required bool Succeeded { get; init; }
        public required List<NewsArticle> Articles { get; init; }
        public string? Error { get; init; }

        public static ProviderFetchResult Success(string provider, List<NewsArticle> articles)
            => new()
            {
                Provider = provider,
                Configured = true,
                Succeeded = true,
                Articles = articles,
                Error = null
            };

        public static ProviderFetchResult NotConfigured(string provider, string message)
            => new()
            {
                Provider = provider,
                Configured = false,
                Succeeded = false,
                Articles = [],
                Error = message
            };

        public static ProviderFetchResult Failed(string provider, string message)
            => new()
            {
                Provider = provider,
                Configured = true,
                Succeeded = false,
                Articles = [],
                Error = message
            };
    }

    private sealed class BbcLanguagesEnvelope
    {
        public List<BbcLanguageDto>? Languages { get; set; }
    }

    private sealed class BbcLanguageDto
    {
        public string Code { get; set; } = string.Empty;
        public string? Name { get; set; }
        public string? Url { get; set; }
        public string? Description { get; set; }
    }
}

public sealed class NewsSearchResponse
{
    public string Query { get; set; } = string.Empty;
    public string Language { get; set; } = "en";
    public DateTimeOffset FetchedAtUtc { get; set; }
    public List<NewsArticle> Articles { get; set; } = [];
    public List<NewsProviderStatus> ProviderStatuses { get; set; } = [];
}

public sealed class NewsArticle
{
    public string MarkerKey { get; set; } = string.Empty;
    public string Provider { get; set; } = string.Empty;
    public string? Source { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string? Url { get; set; }
    public string? ImageUrl { get; set; }
    public string? Author { get; set; }
    public DateTimeOffset? PublishedAtUtc { get; set; }
}

public sealed class NewsProviderStatus
{
    public string Provider { get; set; } = string.Empty;
    public bool Configured { get; set; }
    public bool Succeeded { get; set; }
    public int ReturnedCount { get; set; }
    public string? Error { get; set; }
}

public sealed class BbcLanguageOption
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Url { get; set; }
    public string? Description { get; set; }
}