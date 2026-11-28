using System.Security.Claims;

namespace Wiseravenshare.Server.Middleware;

public interface ICurrentUser
{
    string? UserId { get; }
    string Tier { get; }
    bool IsAuthenticated { get; }
}

public sealed class CurrentUser : ICurrentUser
{
    public string? UserId { get; set; }
    public string Tier { get; set; } = "Free";
    public bool IsAuthenticated => !string.IsNullOrEmpty(UserId);
}

public sealed class UserContextMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context, CurrentUser currentUser)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var status = context.User.FindFirstValue("account_status");
            if (string.Equals(status, "Suspended", StringComparison.OrdinalIgnoreCase))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(new { error = "Account is suspended." });
                return;
            }

            currentUser.UserId = context.User.FindFirstValue(ClaimTypes.NameIdentifier);
            currentUser.Tier = context.User.FindFirstValue("subscription_tier") ?? "Free";
        }

        await next(context);
    }
}

