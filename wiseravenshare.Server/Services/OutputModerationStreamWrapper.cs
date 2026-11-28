using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;

namespace Wiseravenshare.Server.Services;

public static partial class OutputModerationStreamWrapper
{
    [GeneratedRegex(@"([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\b\d{3}-\d{2}-\d{4}\b|\b(sk|pk|rk)_[a-zA-Z0-9]{20,}\b)", RegexOptions.Compiled)]
    private static partial Regex PiiAndSecretPattern();

    [GeneratedRegex(@"\b(slur_placeholder_1|slur_placeholder_2)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled)]
    private static partial Regex BlockedTermsPattern();

    public static async IAsyncEnumerable<string> ModerateStreamAsync(
        this IAsyncEnumerable<string> sourceStream,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        var buffer = new StringBuilder();
        const int holdbackChars = 48;

        await foreach (var chunk in sourceStream.WithCancellation(ct))
        {
            buffer.Append(chunk);

            if (buffer.Length <= holdbackChars)
            {
                continue;
            }

            var sanitized = SanitizeText(buffer.ToString());
            var emitLength = Math.Max(0, sanitized.Length - holdbackChars);
            if (emitLength <= 0)
            {
                continue;
            }

            var toEmit = sanitized[..emitLength];
            buffer.Clear();
            buffer.Append(sanitized[emitLength..]);
            yield return toEmit;
        }

        if (buffer.Length > 0)
        {
            yield return SanitizeText(buffer.ToString());
        }
    }

    private static string SanitizeText(string input)
    {
        var result = PiiAndSecretPattern().Replace(input, "[REDACTED]");
        return BlockedTermsPattern().Replace(result, "[REMOVED]");
    }
}
