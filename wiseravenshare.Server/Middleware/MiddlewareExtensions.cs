namespace Wiseravenshare.Server.Middleware;

public static class MiddlewareExtensions
{
    public static IServiceCollection AddPlatformMiddlewareServices(this IServiceCollection services)
    {
        services.AddExceptionHandler<GlobalExceptionHandler>();
        services.AddProblemDetails();

        services.AddScoped<CurrentUser>();
        services.AddScoped<ICurrentUser>(sp => sp.GetRequiredService<CurrentUser>());

        return services;
    }

    public static bool IsAiRequestPath(PathString path) =>
        path.StartsWithSegments("/api/assistant", StringComparison.OrdinalIgnoreCase) ||
        path.StartsWithSegments("/api/aiassistant", StringComparison.OrdinalIgnoreCase) ||
        path.StartsWithSegments("/api/raven-assistant", StringComparison.OrdinalIgnoreCase) ||
        path.StartsWithSegments("/api/hubs/assistant", StringComparison.OrdinalIgnoreCase);
}
