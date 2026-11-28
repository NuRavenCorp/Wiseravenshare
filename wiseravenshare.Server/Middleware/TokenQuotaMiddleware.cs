using Microsoft.Extensions.Caching.Distributed;

namespace Wiseravenshare.Server.Middleware;

public sealed class TokenQuotaMiddleware(
    RequestDelegate next,
    IDistributedCache cache,
    ILogger<TokenQuotaMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context, ICurrentUser currentUser)
    {
        if (!currentUser.IsAuthenticated || string.IsNullOrEmpty(currentUser.UserId))
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            await context.Response.WriteAsJsonAsync(new { error = "Authentication is required for AI requests." });
            return;
        }

        var userId = currentUser.UserId;
        var dailyLimit = string.Equals(currentUser.Tier, "Pro", StringComparison.OrdinalIgnoreCase) ? 500_000 : 25_000;
        var dateKey = DateTime.UtcNow.ToString("yyyy-MM-dd");

        var usageKey = $"llm:tokens:{userId}:{dateKey}";
        var lockKey = $"llm:active_stream:{userId}";

        var isGenerating = await cache.GetStringAsync(lockKey);
        if (!string.IsNullOrEmpty(isGenerating))
        {
            context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            await context.Response.WriteAsJsonAsync(new
            {
                error = "An AI generation is already in progress. Please wait for it to finish."
            });
            return;
        }

        var currentUsageStr = await cache.GetStringAsync(usageKey);
        if (int.TryParse(currentUsageStr, out var currentUsage) && currentUsage >= dailyLimit)
        {
            logger.LogWarning("User {UserId} exceeded daily LLM token limit ({Limit})", userId, dailyLimit);
            context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            await context.Response.WriteAsJsonAsync(new
            {
                error = "Daily AI token quota exceeded. Upgrade your tier or try again tomorrow."
            });
            return;
        }

        await cache.SetStringAsync(lockKey, "1", new DistributedCacheEntryOptions
        {
            AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(60)
        });

        try
        {
            await next(context);
        }
        finally
        {
            await cache.RemoveAsync(lockKey);
        }
    }
}

