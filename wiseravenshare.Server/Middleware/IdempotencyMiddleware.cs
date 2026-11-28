using System.Text.Json;
using Microsoft.Extensions.Caching.Distributed;

namespace Wiseravenshare.Server.Middleware;

public sealed class IdempotencyMiddleware(
    RequestDelegate next,
    IDistributedCache cache)
{
    private const string IdempotencyHeader = "Idempotency-Key";

    public async Task InvokeAsync(HttpContext context, ICurrentUser currentUser)
    {
        if (!HttpMethods.IsPost(context.Request.Method) &&
            !HttpMethods.IsPatch(context.Request.Method) &&
            !HttpMethods.IsPut(context.Request.Method) &&
            !HttpMethods.IsDelete(context.Request.Method))
        {
            await next(context);
            return;
        }

        if (!context.Request.Headers.TryGetValue(IdempotencyHeader, out var keyHeader) ||
            string.IsNullOrWhiteSpace(keyHeader))
        {
            await next(context);
            return;
        }

        var userScope = currentUser.UserId ?? context.Connection.RemoteIpAddress?.ToString() ?? "anon";
        var cacheKey = $"idempotency:{userScope}:{keyHeader}";

        var cachedEntryJson = await cache.GetStringAsync(cacheKey);
        if (!string.IsNullOrEmpty(cachedEntryJson))
        {
            var cached = JsonSerializer.Deserialize<CachedResponse>(cachedEntryJson);
            if (cached is not null)
            {
                context.Response.StatusCode = cached.StatusCode;
                context.Response.ContentType = cached.ContentType;
                context.Response.Headers["X-Idempotent-Replay"] = "true";
                await context.Response.WriteAsync(cached.Body);
                return;
            }
        }

        var originalBodyStream = context.Response.Body;
        await using var responseBuffer = new MemoryStream();
        context.Response.Body = responseBuffer;

        try
        {
            await next(context);

            responseBuffer.Position = 0;
            var responseBody = await new StreamReader(responseBuffer).ReadToEndAsync();

            if (context.Response.StatusCode is >= 200 and < 500)
            {
                var entry = new CachedResponse(
                    context.Response.StatusCode,
                    context.Response.ContentType ?? "application/json",
                    responseBody);

                await cache.SetStringAsync(
                    cacheKey,
                    JsonSerializer.Serialize(entry),
                    new DistributedCacheEntryOptions
                    {
                        AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(24)
                    });
            }

            responseBuffer.Position = 0;
            await responseBuffer.CopyToAsync(originalBodyStream);
        }
        finally
        {
            context.Response.Body = originalBodyStream;
        }
    }

    private sealed record CachedResponse(int StatusCode, string ContentType, string Body);
}

