using System.Security.Claims;
using StackExchange.Redis;

namespace Wiseravenshare.Server.Middleware;

public sealed class RedisRateLimiterMiddleware(
    RequestDelegate next,
    IConnectionMultiplexer redis)
{
    private readonly IDatabase _db = redis.GetDatabase();

    private const string LuaScript = """
        local current = redis.call('INCR', KEYS[1])
        if current == 1 then
            redis.call('EXPIRE', KEYS[1], ARGV[1])
        end
        return current
        """;

    public async Task InvokeAsync(HttpContext context)
    {
        var isAiRoute = MiddlewareExtensions.IsAiRequestPath(context.Request.Path);
        var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
        var tier = context.User.FindFirstValue("subscription_tier") ?? "Free";

        var identity = !string.IsNullOrEmpty(userId)
            ? $"user:{userId}"
            : $"ip:{context.Connection.RemoteIpAddress}";

        var (bucket, limit, windowSeconds) = isAiRoute
            ? ("ai", string.Equals(tier, "Pro", StringComparison.OrdinalIgnoreCase) ? 30 : 10, 60)
            : ("social", 120, 60);

        var key = $"ratelimit:{bucket}:{identity}";

        var count = (long)await _db.ScriptEvaluateAsync(
            LuaScript,
            [key],
            [windowSeconds]);

        context.Response.Headers["X-RateLimit-Limit"] = limit.ToString();
        context.Response.Headers["X-RateLimit-Remaining"] = Math.Max(0, limit - count).ToString();

        if (count > limit)
        {
            var ttl = await _db.KeyTimeToLiveAsync(key);
            var retryAfter = (int)Math.Ceiling(ttl?.TotalSeconds ?? windowSeconds);

            context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            context.Response.Headers.RetryAfter = retryAfter.ToString();
            await context.Response.WriteAsJsonAsync(new
            {
                error = "Global rate limit exceeded.",
                retryAfterSeconds = retryAfter
            });
            return;
        }

        await next(context);
    }
}

