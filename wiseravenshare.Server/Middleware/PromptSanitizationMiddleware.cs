using System.Text;
using System.Text.RegularExpressions;

namespace Wiseravenshare.Server.Middleware;

public sealed partial class PromptSanitizationMiddleware(
    RequestDelegate next,
    ILogger<PromptSanitizationMiddleware> logger)
{
    private const int MaxPromptBytes = 32_768;

    [GeneratedRegex(@"(ignore\s+(all\s+)?previous\s+instructions|system\s+override|<\|im_start\|>system)", RegexOptions.IgnoreCase)]
    private static partial Regex InjectionPattern();

    public async Task InvokeAsync(HttpContext context)
    {
        if (context.Request.ContentLength > MaxPromptBytes)
        {
            context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
            await context.Response.WriteAsJsonAsync(new { error = "Prompt payload exceeds maximum allowed size." });
            return;
        }

        context.Request.EnableBuffering();

        using var reader = new StreamReader(
            context.Request.Body,
            encoding: Encoding.UTF8,
            detectEncodingFromByteOrderMarks: false,
            bufferSize: 4096,
            leaveOpen: true);

        var body = await reader.ReadToEndAsync();
        context.Request.Body.Position = 0;

        if (!string.IsNullOrWhiteSpace(body) && InjectionPattern().IsMatch(body))
        {
            logger.LogWarning("Blocked potential prompt injection from IP {IP}", context.Connection.RemoteIpAddress);
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsJsonAsync(new { error = "Input contains disallowed instruction patterns." });
            return;
        }

        await next(context);
    }
}

