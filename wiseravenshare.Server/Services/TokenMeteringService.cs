using StackExchange.Redis;

namespace Wiseravenshare.Server.Services;

public interface ITokenMeteringService
{
    Task<long> RecordTokenUsageAsync(string userId, int promptTokens, int completionTokens);
    Task<long> GetDailyUsageAsync(string userId);
}

public sealed class TokenMeteringService(IConnectionMultiplexer redis) : ITokenMeteringService
{
    private readonly IDatabase _db = redis.GetDatabase();

    public async Task<long> RecordTokenUsageAsync(string userId, int promptTokens, int completionTokens)
    {
        var totalTokens = promptTokens + completionTokens;
        if (totalTokens <= 0)
        {
            return 0;
        }

        var dateKey = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var usageKey = $"llm:tokens:{userId}:{dateKey}";
        var newTotal = await _db.StringIncrementAsync(usageKey, totalTokens);

        if (newTotal == totalTokens)
        {
            await _db.KeyExpireAsync(usageKey, TimeSpan.FromHours(48));
        }

        return newTotal;
    }

    public async Task<long> GetDailyUsageAsync(string userId)
    {
        var dateKey = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var usageKey = $"llm:tokens:{userId}:{dateKey}";

        var value = await _db.StringGetAsync(usageKey);
        return value.HasValue && long.TryParse(value.ToString(), out var count) ? count : 0;
    }
}

