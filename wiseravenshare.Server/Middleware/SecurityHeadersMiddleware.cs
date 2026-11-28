namespace Wiseravenshare.Server.Middleware;

public sealed class SecurityHeadersMiddleware(
    RequestDelegate next,
    IConfiguration configuration,
    IHostEnvironment environment)
{
    public async Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            var cdnOrigin = configuration["Storage:CdnOrigin"] ?? "https://*.digitaloceanspaces.com";
            var allowAnalytics = configuration.GetValue("SecurityHeaders:AllowAnalytics", true);

            headers["X-Content-Type-Options"] = "nosniff";
            headers["X-Frame-Options"] = "DENY";
            headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
            headers["Permissions-Policy"] = "camera=(self), microphone=(self), geolocation=()";

            var scriptSrc = allowAnalytics
                ? "'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com https://www.google-analytics.com"
                : "'self' 'unsafe-inline' 'unsafe-eval'";

            headers["Content-Security-Policy"] =
                "default-src 'self'; " +
                $"script-src {scriptSrc}; " +
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
                $"img-src 'self' data: blob: https: {cdnOrigin}; " +
                $"media-src 'self' blob: data: https: {cdnOrigin}; " +
                "font-src 'self' data: https: https://fonts.gstatic.com; " +
                $"connect-src 'self' blob: https: ws: wss: {cdnOrigin}; " +
                "worker-src 'self' blob:; " +
                "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; " +
                "frame-ancestors 'none'; " +
                "base-uri 'self'; " +
                "form-action 'self'; " +
                "upgrade-insecure-requests";

            headers["X-XSS-Protection"] = "0";
            if (!environment.IsDevelopment())
            {
                headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
            }

            return Task.CompletedTask;
        });

        await next(context);
    }
}

