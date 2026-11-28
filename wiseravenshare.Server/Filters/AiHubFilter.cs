using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Caching.Distributed;

namespace Wiseravenshare.Server.Filters;

public sealed partial class AiHubFilter(
    IDistributedCache cache,
    ILogger<AiHubFilter> logger) : IHubFilter
{
    private const int MaxPromptChars = 16_000;

    [GeneratedRegex(@"(ignore\s+(all\s+)?previous\s+instructions|system\s+override|<\|im_start\|>system)", RegexOptions.IgnoreCase)]
    private static partial Regex InjectionPattern();

    public async ValueTask<object?> InvokeMethodAsync(
        HubInvocationContext invocationContext,
        Func<HubInvocationContext, ValueTask<object?>> next)
    {
        if (!invocationContext.HubMethodName.Contains("Prompt", StringComparison.OrdinalIgnoreCase) &&
            !invocationContext.HubMethodName.Contains("Agent", StringComparison.OrdinalIgnoreCase))
        {
            return await next(invocationContext);
        }

        var user = invocationContext.Context.User;
        var userId = user?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrWhiteSpace(userId))
        {
            throw new HubException("Unauthorized: User identity missing.");
        }

        foreach (var arg in invocationContext.HubMethodArguments)
        {
            if (arg is not string textArg)
            {
                continue;
            }

            if (textArg.Length > MaxPromptChars)
            {
                throw new HubException($"Prompt exceeds maximum length of {MaxPromptChars} characters.");
            }

            if (InjectionPattern().IsMatch(textArg))
            {
                logger.LogWarning("Blocked SignalR prompt injection from User {UserId}", userId);
                throw new HubException("Input contains disallowed instruction patterns.");
            }
        }

        var tier = user?.FindFirstValue("subscription_tier") ?? "Free";
        var dailyLimit = string.Equals(tier, "Pro", StringComparison.OrdinalIgnoreCase) ? 500_000 : 25_000;
        var dateKey = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var usageKey = $"llm:tokens:{userId}:{dateKey}";
        var lockKey = $"llm:active_stream:{userId}";

        if (!string.IsNullOrEmpty(await cache.GetStringAsync(lockKey)))
        {
            throw new HubException("An AI response is already streaming. Wait for completion.");
        }

        var usageStr = await cache.GetStringAsync(usageKey);
        if (int.TryParse(usageStr, out var currentUsage) && currentUsage >= dailyLimit)
        {
            throw new HubException("Daily AI token quota exceeded.");
        }

        await cache.SetStringAsync(lockKey, "1", new DistributedCacheEntryOptions
        {
            AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(2)
        });

        try
        {
            return await next(invocationContext);
        }
        finally
        {
            await cache.RemoveAsync(lockKey);
        }
    }
}

