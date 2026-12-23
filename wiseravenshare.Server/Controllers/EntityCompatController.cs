using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Wiseravenshare.Server.DTOs.Post;
using Wiseravenshare.Server.Entities;
using Wiseravenshare.Server.Infrastructure.Data;
using Wiseravenshare.Server.Models;
using Wiseravenshare.Server.Services;
using Wiseravenshare.Server.Services.Currency;
using Wiseravenshare.Server.Shared;

namespace Wiseravenshare.Server.Controllers;

/// <summary>
/// Generic entity compatibility layer.
/// The frontend uses a BaaS-style entityProxy that POSTs to /api/entities/{name}/filter
/// and /api/entities/{name}/aggregate. This controller provides those endpoints so the
/// browser never receives 405 Method Not Allowed from the SPA GET-only fallback.
///
/// Known entities (Post, Conversation) return real data for the authenticated user.
/// All other entities (Vibe, JamSession, KaraokePayment, etc.) return empty collections
/// until dedicated tables and services are added.
/// </summary>
[ApiController]
[Authorize]
[Route("api/entities")]
public sealed partial class EntityCompatController : ControllerBase
{
    private const string SyntheticSeedMarker = "[TRANSPARENT_AI_SEED]";
    private readonly AppDbContext _db;
    private readonly LiveStreamStateStore _liveStreamStateStore;
    private readonly IMediaBlobSignatureService _signatureService;
    private readonly IPostService _postService;
    private readonly GrowthService _growthService;
    private readonly IWiseCoinService _wiseCoinService;
    private readonly TeamStore _teamStore;
    private readonly IJournalismIntegrityAgentService _journalismIntegrityAgent;
    private readonly ILogger<EntityCompatController> _logger;

    public EntityCompatController(
        AppDbContext db,
        LiveStreamStateStore liveStreamStateStore,
        IMediaBlobSignatureService signatureService,
        IPostService postService,
        GrowthService growthService,
        IWiseCoinService wiseCoinService,
        TeamStore teamStore,
        IJournalismIntegrityAgentService journalismIntegrityAgent,
        ILogger<EntityCompatController> logger)
    {
        _db = db;
        _liveStreamStateStore = liveStreamStateStore;
        _signatureService = signatureService;
        _postService = postService;
        _growthService = growthService;
        _wiseCoinService = wiseCoinService;
        _teamStore = teamStore;
        _journalismIntegrityAgent = journalismIntegrityAgent;
        _logger = logger;
    }

    // ── filter ────────────────────────────────────────────────────────────────

    [HttpPost("{entityName}/filter")]
    [ProducesResponseType(typeof(EntityFilterResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> Filter(
        string entityName,
        [FromBody] JsonElement body,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        var limit = ReadInt(body, "options.limit", 50);
        limit = Math.Clamp(limit, 1, 200);

        try
        {
            return entityName.ToLowerInvariant() switch
            {
                "post" => Ok(await FilterPostsAsync(userId, body, limit, cancellationToken)),
                "conversation" => Ok(await FilterConversationsAsync(userId, body, limit, cancellationToken)),
                "message" => Ok(await FilterMessagesAsync(userId, body, limit, cancellationToken)),
                "livestream" => Ok(FilterLiveStreams(body, limit)),
                "jamsession" => Ok(await FilterJamSessionsAsync(userId, body, limit, cancellationToken)),
                "journalismreport" => Ok(await FilterJournalismReportsAsync(userId, body, limit, cancellationToken)),
                "vibe" => Ok(await FilterVibesAsync(userId, body, limit, cancellationToken)),
                "podcast" => Ok(await FilterPodcastsAsync(userId, body, limit, cancellationToken)),
                "invitation" => Ok(FilterInvitations(userId, body, limit)),
                "team" => Ok(FilterTeams(userId, body, limit)),
                _ => Ok(EmptyResult())
            };
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "EntityCompat filter failed for entity '{Entity}'.", entityName);
            return Ok(EmptyResult());
        }
    }

    // ── aggregate ─────────────────────────────────────────────────────────────

    [HttpPost("{entityName}/aggregate")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Aggregate(
        string entityName,
        [FromBody] JsonElement body,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();

        try
        {
            var result = entityName.ToLowerInvariant() switch
            {
                "post" => await AggregatePostsAsync(userId, cancellationToken),
                "vibe" => await AggregateVibesAsync(userId, body, cancellationToken),
                "podcast" => await AggregatePodcastsAsync(userId, body, cancellationToken),
                "wisecointransaction" or "wisecoin" => await AggregateWiseCoinsAsync(userId, cancellationToken),
                _ => (object)new { count = 0, total = 0, sum = 0m, balance = 0m, rows = new[] { new { sum_amount = 0m } }, items = Array.Empty<object>() }
            };
            return Ok(result);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "EntityCompat aggregate failed for entity '{Entity}'.", entityName);
            return Ok(new { count = 0, total = 0, sum = 0m, balance = 0m, rows = new[] { new { sum_amount = 0m } }, items = Array.Empty<object>() });
        }
    }

    // ── count ─────────────────────────────────────────────────────────────────

    [HttpPost("{entityName}/count")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Count(
        string entityName,
        [FromBody] JsonElement body,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();

        try
        {
            var count = entityName.ToLowerInvariant() switch
            {
                "post" => await _db.Posts
                    .AsNoTracking()
                    .CountAsync(p => p.UserId == userId && !p.IsDeleted, cancellationToken),
                "conversation" => await _db.Conversations
                    .AsNoTracking()
                    .CountAsync(c => c.Participants.Any(p => p.UserId == userId), cancellationToken),
                "message" => await CountMessagesAsync(userId, body, cancellationToken),
                "livestream" => CountLiveStreams(body),
                "jamsession" => await CountJamSessionsAsync(userId, body, cancellationToken),
                "vibe" => await CountVibesAsync(userId, body, cancellationToken),
                "podcast" => await CountPodcastsAsync(userId, body, cancellationToken),
                "invitation" => CountInvitations(userId),
                "team" => CountTeams(userId, body),
                _ => 0
            };
            return Ok(new { count });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "EntityCompat count failed for entity '{Entity}'.", entityName);
            return Ok(new { count = 0 });
        }
    }

    [HttpPost("{entityName}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Create(
        string entityName,
        [FromBody] JsonElement payload)
    {
        if (string.Equals(entityName, "Post", StringComparison.OrdinalIgnoreCase))
        {
            return await CreatePostCompat(payload);
        }

        if (string.Equals(entityName, "Message", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateMessageCompat(payload);
        }

        if (string.Equals(entityName, "DirectMessage", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateDirectMessageCompat(payload);
        }

        if (string.Equals(entityName, "JamSession", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateJamSessionCompat(payload);
        }

        if (string.Equals(entityName, "JournalismReport", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateJournalismReportCompat(payload);
        }

        if (string.Equals(entityName, "Vibe", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateVibeCompat(payload);
        }

        if (string.Equals(entityName, "Podcast", StringComparison.OrdinalIgnoreCase))
        {
            return await CreatePodcastCompat(payload);
        }

        if (string.Equals(entityName, "Team", StringComparison.OrdinalIgnoreCase))
        {
            return await CreateTeamCompat(payload);
        }

        if (!string.Equals(entityName, "LiveStream", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(new { message = $"Entity '{entityName}' does not support create in compat mode." });
        }

        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        var title = ReadString(payload, "title");
        if (string.IsNullOrWhiteSpace(title))
        {
            return BadRequest(new { message = "title is required." });
        }

        var now = DateTime.UtcNow;
        var stream = new LiveStreamState
        {
            id = ReadString(payload, "id") is { Length: > 0 } id ? id : Guid.NewGuid().ToString("N"),
            created_by_id = userId.ToString(),
            title = title,
            description = ReadString(payload, "description"),
            streamer_id = ReadString(payload, "streamer_id") is { Length: > 0 } sid ? sid : userId.ToString(),
            status = ReadString(payload, "status") is { Length: > 0 } status ? status : "live",
            current_chunk_uri = ReadString(payload, "current_chunk_uri"),
            chunk_sequence = ReadInt(payload, "chunk_sequence", 0),
            is_audio_only = ReadBool(payload, "is_audio_only", false),
            started_at = TryReadDateTime(payload, "started_at") ?? now,
            kept_permanently = ReadBool(payload, "kept_permanently", false),
            kept_at = TryReadDateTime(payload, "kept_at"),
            kept_by = ReadString(payload, "kept_by"),
            expires_at = TryReadDateTime(payload, "expires_at"),
            expiry_reminder_sent_at = TryReadDateTime(payload, "expiry_reminder_sent_at"),
            deleted_at = TryReadDateTime(payload, "deleted_at"),
            final_recording_uri = ReadString(payload, "final_recording_uri"),
            final_video_id = ReadString(payload, "final_video_id"),
            created_date = now,
            updated_date = now,
        };

        _liveStreamStateStore.Create(stream);
        return Ok(stream);
    }

    [HttpPut("{entityName}/{id}")]
    [HttpPatch("{entityName}/{id}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(
        string entityName,
        string id,
        [FromBody] JsonElement payload)
    {
        if (string.Equals(entityName, "Team", StringComparison.OrdinalIgnoreCase))
        {
            return UpdateTeamCompat(id, payload);
        }

        if (string.Equals(entityName, "Post", StringComparison.OrdinalIgnoreCase))
        {
            return await UpdatePostCompat(id, payload);
        }

        if (string.Equals(entityName, "JamSession", StringComparison.OrdinalIgnoreCase))
        {
            return await UpdateJamSessionCompat(id, payload);
        }

        if (string.Equals(entityName, "JournalismReport", StringComparison.OrdinalIgnoreCase))
        {
            return await UpdateJournalismReportCompat(id, payload);
        }

        if (string.Equals(entityName, "Vibe", StringComparison.OrdinalIgnoreCase))
        {
            return await UpdateVibeCompat(id, payload);
        }

        if (string.Equals(entityName, "Podcast", StringComparison.OrdinalIgnoreCase))
        {
            return await UpdatePodcastCompat(id, payload);
        }

        if (!string.Equals(entityName, "LiveStream", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(new { message = $"Entity '{entityName}' does not support update in compat mode." });
        }

        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        if (!_liveStreamStateStore.TryGet(id, out var existing))
        {
            return NotFound(new { message = "Live stream not found." });
        }

        if (!string.Equals(existing.created_by_id, userId.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not own this stream." });
        }

        var updated = _liveStreamStateStore.Update(id, stream =>
        {
            var title = ReadString(payload, "title");
            if (!string.IsNullOrWhiteSpace(title)) stream.title = title;

            var description = ReadString(payload, "description");
            if (!string.IsNullOrWhiteSpace(description)) stream.description = description;

            var status = ReadString(payload, "status");
            if (!string.IsNullOrWhiteSpace(status))
            {
                stream.status = status;
                if (string.Equals(status, "ended", StringComparison.OrdinalIgnoreCase))
                {
                    stream.ended_at ??= DateTime.UtcNow;
                    if (!stream.kept_permanently && !stream.expires_at.HasValue)
                    {
                        stream.expires_at = stream.ended_at.Value.AddHours(24);
                    }
                }
            }

            var chunkUri = ReadString(payload, "current_chunk_uri");
            if (!string.IsNullOrWhiteSpace(chunkUri)) stream.current_chunk_uri = chunkUri;

            if (TryReadInt(payload, "chunk_sequence", out var chunkSequence))
            {
                stream.chunk_sequence = Math.Max(0, chunkSequence);
            }

            if (TryReadBool(payload, "is_audio_only", out var isAudioOnly))
            {
                stream.is_audio_only = isAudioOnly;
            }

            var endedAt = TryReadDateTime(payload, "ended_at");
            if (endedAt.HasValue)
            {
                stream.ended_at = endedAt.Value;
                if (!stream.kept_permanently && !stream.expires_at.HasValue)
                {
                    stream.expires_at = endedAt.Value.AddHours(24);
                }
            }

            var startedAt = TryReadDateTime(payload, "started_at");
            if (startedAt.HasValue) stream.started_at = startedAt.Value;

            if (TryReadBool(payload, "kept_permanently", out var keptPermanently))
            {
                stream.kept_permanently = keptPermanently;
                if (keptPermanently)
                {
                    stream.kept_at ??= DateTime.UtcNow;
                    stream.kept_by ??= "ui";
                    stream.expires_at = null;
                }
            }

            var keptAt = TryReadDateTime(payload, "kept_at");
            if (keptAt.HasValue) stream.kept_at = keptAt.Value;

            var keptBy = ReadString(payload, "kept_by");
            if (!string.IsNullOrWhiteSpace(keptBy)) stream.kept_by = keptBy;

            var expiresAt = TryReadDateTime(payload, "expires_at");
            if (expiresAt.HasValue) stream.expires_at = expiresAt.Value;

            var reminderSentAt = TryReadDateTime(payload, "expiry_reminder_sent_at");
            if (reminderSentAt.HasValue) stream.expiry_reminder_sent_at = reminderSentAt.Value;

            var deletedAt = TryReadDateTime(payload, "deleted_at");
            if (deletedAt.HasValue) stream.deleted_at = deletedAt.Value;

            var finalRecordingUri = ReadString(payload, "final_recording_uri");
            if (!string.IsNullOrWhiteSpace(finalRecordingUri)) stream.final_recording_uri = finalRecordingUri;

            var finalVideoId = ReadString(payload, "final_video_id");
            if (!string.IsNullOrWhiteSpace(finalVideoId)) stream.final_video_id = finalVideoId;
        });

        if (updated is null)
        {
            return NotFound(new { message = "Live stream not found." });
        }

        return Ok(updated);
    }

    [HttpDelete("{entityName}/{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Delete(string entityName, string id)
    {
        if (string.Equals(entityName, "Team", StringComparison.OrdinalIgnoreCase))
        {
            return DeleteTeamCompat(id);
        }

        if (!string.Equals(entityName, "Post", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(new { message = $"Entity '{entityName}' does not support delete in compat mode." });
        }

        var userId = User.GetUserId();
        if (!Guid.TryParse(id, out var postId))
        {
            return BadRequest(new { message = "Invalid post id." });
        }

        var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == postId);
        if (post is null)
        {
            return NotFound(new { message = "Post not found." });
        }

        var isAdmin = User.IsInRole("Admin");
        if (post.UserId != userId && !isAdmin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not own this post." });
        }

        post.IsDeleted = true;
        post.DeletedAt = DateTime.UtcNow;
        post.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return NoContent();
    }

    [HttpGet("{entityName}/{id}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public IActionResult Get(string entityName, string id)
    {
        if (string.Equals(entityName, "Team", StringComparison.OrdinalIgnoreCase))
        {
            return GetTeamCompat(id);
        }

        return NotFound(new { message = $"Entity '{entityName}' not found." });
    }

    // ── helpers ───────────────────────────────────────────────────────────────

    private async Task<EntityFilterResponse> FilterPostsAsync(
        Guid userId,
        JsonElement body,
        int limit,
        CancellationToken cancellationToken)
    {
        var createdByIdRaw = ReadString(body, "query.created_by_id");
        var status = ReadString(body, "query.status");
        var postType = ReadString(body, "query.post_type");
        var externalSource = ReadString(body, "query.external_source");
        var truthStatus = ReadString(body, "query.truth_status");
        var truthStatusIn = TryReadStringArray(body, "query.truth_status.$in");
        var sort = ReadString(body, "options.sort");

        var query = _db.Posts
            .AsNoTracking()
            .Where(p =>
                (p.Content == null || !p.Content.Contains(SyntheticSeedMarker))
                && p.User.Role != UserRole.AIAgent);

        if (Guid.TryParse(createdByIdRaw, out var createdById) && createdById != Guid.Empty)
        {
            query = query.Where(p => p.UserId == createdById);
        }
        else if (string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(p => p.UserId == userId);
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = status.Equals("archived", StringComparison.OrdinalIgnoreCase)
                ? query.Where(p => p.IsDeleted)
                : query.Where(p => !p.IsDeleted);
        }

        if (!string.IsNullOrWhiteSpace(postType)
            && Enum.TryParse<PostType>(postType, true, out var parsedType))
        {
            query = query.Where(p => p.Type == parsedType);
        }
        else if (string.Equals(postType, "journalism", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(p => p.IsTruthDispatch || p.Type == PostType.TruthClaim);
        }

        if (!string.IsNullOrWhiteSpace(externalSource)
            && Guid.TryParse(externalSource, out var repostOfId)
            && repostOfId != Guid.Empty)
        {
            query = query.Where(p => p.RepostOfId == repostOfId);
        }

        if (truthStatusIn is { Length: > 0 })
        {
            var normalizedStatuses = truthStatusIn
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim().ToLowerInvariant())
                .ToArray();
            if (normalizedStatuses.Length > 0)
            {
                query = query.Where(p => normalizedStatuses.Contains((p.TruthStatus ?? "unverified").ToLower()));
            }
        }
        else if (!string.IsNullOrWhiteSpace(truthStatus))
        {
            var normalizedStatus = truthStatus.Trim().ToLowerInvariant();
            query = query.Where(p => (p.TruthStatus ?? "unverified").ToLower() == normalizedStatus);
        }

        query = sort switch
        {
            "created_date" => query.OrderBy(p => p.CreatedAt),
            "updated_date" => query.OrderBy(p => p.UpdatedAt),
            "-updated_date" => query.OrderByDescending(p => p.UpdatedAt),
            _ => query.OrderByDescending(p => p.CreatedAt),
        };

        var posts = await query
            .Take(limit)
            .Select(p => new
            {
                id = p.Id,
                created_by_id = p.UserId,
                content = p.Content,
                status = p.IsDeleted ? "archived" : "published",
                created_date = p.CreatedAt,
                updated_date = p.UpdatedAt,
                like_count = p.LikesCount,
                repost_count = p.RepostsCount,
                comment_count = p.CommentsCount,
                share_count = p.SharesCount,
                bookmark_count = p.BookmarksCount,
                view_count = p.ViewsCount,
                post_type = p.IsTruthDispatch || p.Type == PostType.TruthClaim
                    ? "journalism"
                    : p.Type.ToString().ToLowerInvariant(),
                media_uris = p.MediaUrls,
                external_source = p.RepostOfId,
                truth_score = p.TruthScore,
                truth_status = string.IsNullOrWhiteSpace(p.TruthStatus)
                    ? "unverified"
                    : p.TruthStatus!.ToLower()
            })
            .ToListAsync(cancellationToken);

        return new EntityFilterResponse
        {
            Items = posts.Cast<object>().ToList(),
            Total = posts.Count
        };
    }

    private async Task<EntityFilterResponse> FilterConversationsAsync(
        Guid userId,
        JsonElement body,
        int limit,
        CancellationToken cancellationToken)
    {
        var sort = ReadString(body, "options.sort");
        var query = _db.Conversations
            .AsNoTracking()
            .Where(c => c.Participants.Any(p => p.UserId == userId));

        query = sort switch
        {
            "created_date" => query.OrderBy(c => c.CreatedAt),
            "-created_date" => query.OrderByDescending(c => c.CreatedAt),
            "last_message_at" => query.OrderBy(c => c.LastMessageAt ?? c.CreatedAt),
            "-last_message_at" => query.OrderByDescending(c => c.LastMessageAt ?? c.CreatedAt),
            "updated_at" => query.OrderBy(c => c.UpdatedAt),
            _ => query.OrderByDescending(c => c.LastMessageAt ?? c.UpdatedAt)
        };

        var conversations = await query
            .Take(limit)
            .Select(c => new
            {
                id = c.Id,
                participants = c.Participants.Select(p => p.UserId).ToArray(),
                type = c.IsGroup ? "group" : "direct",
                title = c.GroupName,
                last_message_at = c.LastMessageAt,
                created_date = c.CreatedAt,
                updated_at = c.UpdatedAt
            })
            .ToListAsync(cancellationToken);

        return new EntityFilterResponse
        {
            Items = conversations.Cast<object>().ToList(),
            Total = conversations.Count
        };
    }

    private async Task<EntityFilterResponse> FilterMessagesAsync(
        Guid userId,
        JsonElement body,
        int limit,
        CancellationToken cancellationToken)
    {
        var conversationId = TryReadGuid(body, "query.conversation_id")
            ?? TryReadGuid(body, "query.conversationId");
        if (!conversationId.HasValue)
        {
            return EmptyResult();
        }

        var isParticipant = await _db.ConversationParticipants
            .AsNoTracking()
            .AnyAsync(p => p.ConversationId == conversationId.Value && p.UserId == userId, cancellationToken);
        if (!isParticipant)
        {
            return EmptyResult();
        }

        var sort = ReadString(body, "options.sort");
        var query = _db.Messages
            .AsNoTracking()
            .Where(m => m.ConversationId == conversationId.Value);

        query = sort switch
        {
            "-created_date" => query.OrderByDescending(m => m.CreatedAt),
            "updated_at" => query.OrderBy(m => m.UpdatedAt),
            "-updated_at" => query.OrderByDescending(m => m.UpdatedAt),
            _ => query.OrderBy(m => m.CreatedAt)
        };

        var messages = await query
            .Take(limit)
            .Select(m => new
            {
                id = m.Id,
                conversation_id = m.ConversationId,
                content = m.Content,
                created_by_id = m.SenderId,
                created_date = m.CreatedAt,
                updated_at = m.UpdatedAt,
                parent_message_id = m.ReplyToId
            })
            .ToListAsync(cancellationToken);

        return new EntityFilterResponse
        {
            Items = messages.Cast<object>().ToList(),
            Total = messages.Count
        };
    }

    private async Task<int> CountMessagesAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
    {
        var conversationId = TryReadGuid(body, "query.conversation_id")
            ?? TryReadGuid(body, "query.conversationId");
        if (!conversationId.HasValue)
        {
            return 0;
        }

        var isParticipant = await _db.ConversationParticipants
            .AsNoTracking()
            .AnyAsync(p => p.ConversationId == conversationId.Value && p.UserId == userId, cancellationToken);
        if (!isParticipant)
        {
            return 0;
        }

        return await _db.Messages
            .AsNoTracking()
            .CountAsync(m => m.ConversationId == conversationId.Value, cancellationToken);
    }

    private async Task<object> AggregatePostsAsync(Guid userId, CancellationToken cancellationToken)
    {
        var count = await _db.Posts
            .AsNoTracking()
            .CountAsync(p => p.UserId == userId && !p.IsDeleted, cancellationToken);
        return new { count, total = count, items = Array.Empty<object>() };
    }

    private static EntityFilterResponse EmptyResult() =>
        new() { Items = [], Total = 0 };

    private EntityFilterResponse FilterInvitations(Guid userId, JsonElement body, int limit)
    {
        var email = User.FindFirstValue(ClaimTypes.Email)
            ?? User.FindFirstValue("email")
            ?? (User.Identity?.Name?.Contains('@') == true ? User.Identity.Name : null);
        var userIdStr = userId != Guid.Empty ? userId.ToString("N") : (User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty);

        var list = _growthService.GetUserInvites(userIdStr, email);
        var items = list.Take(limit).Select(inv => (object)new Dictionary<string, object?>
        {
            ["id"] = inv.Code,
            ["invitee_email"] = inv.InviteeEmail,
            ["status"] = inv.Redeemed ? "accepted" : "pending",
            ["reward_amount"] = 25,
            ["reward_issued"] = inv.Redeemed,
            ["created_date"] = inv.CreatedAtUtc.ToString("o"),
            ["created_by_id"] = userIdStr,
            ["invite_code"] = inv.Code
        }).ToList();

        return new EntityFilterResponse
        {
            Items = items,
            Total = list.Count
        };
    }

    private int CountInvitations(Guid userId)
    {
        var email = User.FindFirstValue(ClaimTypes.Email)
            ?? User.FindFirstValue("email")
            ?? (User.Identity?.Name?.Contains('@') == true ? User.Identity.Name : null);
        var userIdStr = userId != Guid.Empty ? userId.ToString("N") : (User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty);

        return _growthService.GetUserInvites(userIdStr, email).Count;
    }

    private async Task<object> AggregateWiseCoinsAsync(Guid userId, CancellationToken cancellationToken)
    {
        if (userId == Guid.Empty)
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier)
                ?? User.FindFirstValue("sub")
                ?? User.FindFirstValue(ClaimTypes.Email)
                ?? User.Identity?.Name;
            if (!string.IsNullOrWhiteSpace(raw))
            {
                using var md5 = MD5.Create();
                userId = new Guid(md5.ComputeHash(Encoding.UTF8.GetBytes(raw.Trim().ToLowerInvariant())));
            }
        }

        decimal balance = 0;
        try
        {
            if (userId != Guid.Empty)
            {
                balance = await _wiseCoinService.GetBalanceAsync(userId);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to calculate WiseCoin aggregate for user {UserId}", userId);
        }

        return new
        {
            count = 1,
            total = 1,
            sum = balance,
            balance = balance,
            rows = new[] { new { sum_amount = balance } },
            items = Array.Empty<object>()
        };
    }

    private EntityFilterResponse FilterLiveStreams(JsonElement body, int limit)
    {
        var status = ReadString(body, "query.status");
        var streamerId = ReadString(body, "query.streamer_id");
        var sort = ReadString(body, "options.sort");

        IEnumerable<LiveStreamState> query = _liveStreamStateStore.GetAll();
        query = query.Where(stream => stream.deleted_at is null);
        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(stream => string.Equals(stream.status, status, StringComparison.OrdinalIgnoreCase));
        }

        if (!string.IsNullOrWhiteSpace(streamerId))
        {
            query = query.Where(stream => string.Equals(stream.streamer_id, streamerId, StringComparison.OrdinalIgnoreCase));
        }

        query = sort switch
        {
            "created_date" => query.OrderBy(stream => stream.created_date),
            "-created_date" => query.OrderByDescending(stream => stream.created_date),
            "updated_date" => query.OrderBy(stream => stream.updated_date),
            "-updated_date" => query.OrderByDescending(stream => stream.updated_date),
            _ => query.OrderByDescending(stream => stream.updated_date)
        };

        var items = query
            .Take(limit)
            .Select(SignLiveStreamMediaPaths)
            .Cast<object>()
            .ToList();
        return new EntityFilterResponse { Items = items, Total = items.Count };
    }

    private int CountLiveStreams(JsonElement body)
    {
        var status = ReadString(body, "query.status");
        var query = _liveStreamStateStore.GetAll().Where(stream => stream.deleted_at is null);
        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(stream => string.Equals(stream.status, status, StringComparison.OrdinalIgnoreCase));
        }
        return query.Count();
    }

    private static int ReadInt(JsonElement body, string dotPath, int defaultValue)
    {
        try
        {
            var parts = dotPath.Split('.');
            var current = body;
            foreach (var part in parts)
            {
                if (!current.TryGetProperty(part, out current))
                    return defaultValue;
            }
            return current.ValueKind == JsonValueKind.Number && current.TryGetInt32(out var v) ? v : defaultValue;
        }
        catch
        {
            return defaultValue;
        }
    }

    private static string? ReadString(JsonElement body, string dotPath)
    {
        try
        {
            var parts = dotPath.Split('.');
            var current = body;
            foreach (var part in parts)
            {
                if (!current.TryGetProperty(part, out current))
                {
                    return null;
                }
            }

            if (current.ValueKind == JsonValueKind.String)
            {
                return current.GetString();
            }

            return current.ValueKind == JsonValueKind.Null || current.ValueKind == JsonValueKind.Undefined
                ? null
                : current.ToString();
        }
        catch
        {
            return null;
        }
    }

    private static bool ReadBool(JsonElement body, string dotPath, bool defaultValue)
    {
        return TryReadBool(body, dotPath, out var result) ? result : defaultValue;
    }

    private static bool TryReadBool(JsonElement body, string dotPath, out bool value)
    {
        value = false;
        try
        {
            var parts = dotPath.Split('.');
            var current = body;
            foreach (var part in parts)
            {
                if (!current.TryGetProperty(part, out current))
                {
                    return false;
                }
            }

            if (current.ValueKind == JsonValueKind.True || current.ValueKind == JsonValueKind.False)
            {
                value = current.GetBoolean();
                return true;
            }

            if (current.ValueKind == JsonValueKind.String && bool.TryParse(current.GetString(), out var parsed))
            {
                value = parsed;
                return true;
            }

            return false;
        }
        catch
        {
            return false;
        }
    }

    private static bool TryReadInt(JsonElement body, string dotPath, out int value)
    {
        value = 0;
        try
        {
            var parts = dotPath.Split('.');
            var current = body;
            foreach (var part in parts)
            {
                if (!current.TryGetProperty(part, out current))
                {
                    return false;
                }
            }

            if (current.ValueKind == JsonValueKind.Number && current.TryGetInt32(out value))
            {
                return true;
            }

            if (current.ValueKind == JsonValueKind.String && int.TryParse(current.GetString(), out var parsed))
            {
                value = parsed;
                return true;
            }

            return false;
        }
        catch
        {
            return false;
        }
    }

    private static DateTime? TryReadDateTime(JsonElement body, string dotPath)
    {
        var raw = ReadString(body, dotPath);
        if (string.IsNullOrWhiteSpace(raw)) return null;
        // Always parse as UTC so Npgsql can bind to TIMESTAMPTZ without throwing.
        if (DateTimeOffset.TryParse(raw,
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal |
                System.Globalization.DateTimeStyles.AdjustToUniversal,
                out var dto))
        {
            return DateTime.SpecifyKind(dto.UtcDateTime, DateTimeKind.Utc);
        }
        if (DateTime.TryParse(raw, out var fallback))
        {
            return fallback.Kind == DateTimeKind.Utc
                ? fallback
                : DateTime.SpecifyKind(fallback.ToUniversalTime(), DateTimeKind.Utc);
        }
        return null;
    }

    private async Task EnsurePodcastStorageAsync(CancellationToken cancellationToken = default)
{
        await _db.Database.ExecuteSqlRawAsync(
            """
            CREATE TABLE IF NOT EXISTS app_data.compat_podcasts (
                id TEXT PRIMARY KEY,
                created_by_id TEXT NOT NULL,
                description TEXT NULL,
                title TEXT NOT NULL,
                episode_number DOUBLE PRECISION NOT NULL,
                subject_matter TEXT NOT NULL,
                script TEXT NULL,
                script_status TEXT NOT NULL DEFAULT 'draft',
                itinerary JSONB NOT NULL DEFAULT '[]'::jsonb,
                lineup_status TEXT NOT NULL DEFAULT 'pending',
                status TEXT NOT NULL DEFAULT 'planning',
                board_stage TEXT NOT NULL DEFAULT 'backlog',
                is_premium BOOLEAN NOT NULL DEFAULT FALSE,
                episode_media_uri TEXT NULL,
                raw_media_uri TEXT NULL,
                intro_uri TEXT NULL,
                outro_uri TEXT NULL,
                teaser_text TEXT NULL,
                teaser_video_uri TEXT NULL,
                price_monthly DOUBLE PRECISION NULL,
                price_one_time DOUBLE PRECISION NULL,
                ai_pricing JSONB NOT NULL DEFAULT '{}'::jsonb,
                team_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
                production_timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
                view_count DOUBLE PRECISION NOT NULL DEFAULT 0,
                created_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS ix_compat_podcasts_created_by_id ON app_data.compat_podcasts(created_by_id);
            CREATE INDEX IF NOT EXISTS ix_compat_podcasts_status ON app_data.compat_podcasts(status);
            CREATE INDEX IF NOT EXISTS ix_compat_podcasts_episode_number ON app_data.compat_podcasts(episode_number DESC);
            CREATE INDEX IF NOT EXISTS ix_compat_podcasts_updated_date ON app_data.compat_podcasts(updated_date DESC);
            """,
            cancellationToken);
    }

    private async Task<EntityFilterResponse> FilterPodcastsAsync(
        Guid userId, JsonElement body, int limit, CancellationToken cancellationToken)
    {
        await EnsurePodcastStorageAsync(cancellationToken);

        var userIdText = ResolveCurrentUserIdString();
        var isAdmin = User.IsInRole("Admin");
        var id = ReadString(body, "query.id");
        var createdById = ReadString(body, "query.created_by_id");
        var status = ReadString(body, "query.status");
        var statusIn = TryReadStringArray(body, "query.status.$in");
        var boardStage = ReadString(body, "query.board_stage");
        var sort = ReadString(body, "options.sort");

        var query = _db.CompatPodcasts.AsNoTracking();

        if (!isAdmin)
        {
            query = string.IsNullOrWhiteSpace(userIdText)
                ? query.Where(x => x.Status == "published")
                : query.Where(x => x.Status == "published" || x.CreatedById == userIdText);
        }

        if (!string.IsNullOrWhiteSpace(id))
        {
            query = query.Where(x => x.Id == id);
        }

        if (!string.IsNullOrWhiteSpace(createdById))
        {
            query = query.Where(x => x.CreatedById == createdById);
        }

        if (statusIn is { Length: > 0 })
        {
            var normalized = statusIn
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim())
                .ToArray();
            if (normalized.Length > 0)
            {
                query = query.Where(x => normalized.Contains(x.Status));
            }
        }
        else if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(x => x.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(boardStage))
        {
            query = query.Where(x => x.BoardStage == boardStage);
        }

        if (TryReadBool(body, "query.is_premium", out var isPremium))
        {
            query = query.Where(x => x.IsPremium == isPremium);
        }

        query = sort switch
        {
            "episode_number" => query.OrderBy(x => x.EpisodeNumber),
            "-episode_number" => query.OrderByDescending(x => x.EpisodeNumber),
            "created_date" => query.OrderBy(x => x.CreatedDate),
            "-created_date" => query.OrderByDescending(x => x.CreatedDate),
            "updated_date" => query.OrderBy(x => x.UpdatedDate),
            "-updated_date" => query.OrderByDescending(x => x.UpdatedDate),
            _ => query.OrderByDescending(x => x.UpdatedDate)
        };

        var rows = await query.Take(limit).ToListAsync(cancellationToken);
        var items = rows.Select(MapPodcastCompatRow).Cast<object>().ToList();
        return new EntityFilterResponse { Items = items, Total = items.Count };
    }

    private async Task<int> CountPodcastsAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
    {
        await EnsurePodcastStorageAsync(cancellationToken);

        var userIdText = ResolveCurrentUserIdString();
        var isAdmin = User.IsInRole("Admin");
        var createdById = ReadString(body, "query.created_by_id");
        var status = ReadString(body, "query.status");
        var statusIn = TryReadStringArray(body, "query.status.$in");
        var boardStage = ReadString(body, "query.board_stage");

        var query = _db.CompatPodcasts.AsNoTracking();

        if (!isAdmin)
        {
            query = string.IsNullOrWhiteSpace(userIdText)
                ? query.Where(x => x.Status == "published")
                : query.Where(x => x.Status == "published" || x.CreatedById == userIdText);
        }

        if (!string.IsNullOrWhiteSpace(createdById))
        {
            query = query.Where(x => x.CreatedById == createdById);
        }

        if (statusIn is { Length: > 0 })
        {
            var normalized = statusIn
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim())
                .ToArray();
            if (normalized.Length > 0)
            {
                query = query.Where(x => normalized.Contains(x.Status));
            }
        }
        else if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(x => x.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(boardStage))
        {
            query = query.Where(x => x.BoardStage == boardStage);
        }

        if (TryReadBool(body, "query.is_premium", out var isPremium))
        {
            query = query.Where(x => x.IsPremium == isPremium);
        }

        return await query.CountAsync(cancellationToken);
    }

    private async Task<object> AggregatePodcastsAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
    {
        await EnsurePodcastStorageAsync(cancellationToken);

        var userIdText = ResolveCurrentUserIdString();
        var isAdmin = User.IsInRole("Admin");
        var createdById = ReadString(body, "query.created_by_id");
        var status = ReadString(body, "query.status");
        var groupBy = ReadString(body, "groupBy");
        var sumField = ReadString(body, "sum");

        var query = _db.CompatPodcasts.AsNoTracking();

        if (!isAdmin)
        {
            query = string.IsNullOrWhiteSpace(userIdText)
                ? query.Where(x => x.Status == "published")
                : query.Where(x => x.Status == "published" || x.CreatedById == userIdText);
        }

        if (!string.IsNullOrWhiteSpace(createdById))
        {
            query = query.Where(x => x.CreatedById == createdById);
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(x => x.Status == status);
        }

        if (string.Equals(groupBy, "status", StringComparison.OrdinalIgnoreCase))
        {
            var includeViewSum = string.Equals(sumField, "view_count", StringComparison.OrdinalIgnoreCase);
            var rows = await query
                .GroupBy(x => x.Status)
                .Select(g => new
                {
                    status = g.Key,
                    count = g.Count(),
                    sum_view_count = includeViewSum ? g.Sum(x => x.ViewCount) : 0
                })
                .OrderByDescending(g => g.count)
                .ToListAsync(cancellationToken);

            return new
            {
                rows,
                count = rows.Sum(r => r.count),
                total = rows.Sum(r => r.count),
                sum = rows.Sum(r => r.sum_view_count)
            };
        }

        var total = await query.CountAsync(cancellationToken);
        var sum = string.Equals(sumField, "view_count", StringComparison.OrdinalIgnoreCase)
            ? await query.SumAsync(x => x.ViewCount, cancellationToken)
            : 0;
        return new { rows = Array.Empty<object>(), count = total, total, sum };
    }

    private async Task<IActionResult> CreatePodcastCompat(JsonElement payload)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        var title = ReadString(payload, "title");
        var subjectMatter = ReadString(payload, "subject_matter");
        var episodeNumber = TryReadDecimal(payload, "episode_number");
        if (string.IsNullOrWhiteSpace(title))
        {
            return BadRequest(new { message = "title is required." });
        }

        if (!episodeNumber.HasValue)
        {
            return BadRequest(new { message = "episode_number is required." });
        }

        if (string.IsNullOrWhiteSpace(subjectMatter))
        {
            return BadRequest(new { message = "subject_matter is required." });
        }

        await EnsurePodcastStorageAsync();

        var userIdText = ResolveCurrentUserIdString();
        var now = DateTime.UtcNow;
        var row = new CompatPodcast
        {
            Id = ReadString(payload, "id") is { Length: > 0 } customId ? customId : Guid.NewGuid().ToString("N"),
            CreatedById = string.IsNullOrWhiteSpace(userIdText) ? userId.ToString() : userIdText,
            Description = ReadString(payload, "description"),
            Title = title.Trim(),
            EpisodeNumber = (double)episodeNumber.Value,
            SubjectMatter = subjectMatter.Trim(),
            Script = ReadString(payload, "script"),
            ScriptStatus = ReadString(payload, "script_status") is { Length: > 0 } scriptStatus ? scriptStatus.Trim() : "draft",
            ItineraryJson = ReadJsonRawProperty(payload, "itinerary", "[]"),
            LineupStatus = ReadString(payload, "lineup_status") is { Length: > 0 } lineupStatus ? lineupStatus.Trim() : "pending",
            Status = ReadString(payload, "status") is { Length: > 0 } status ? status.Trim() : "planning",
            BoardStage = ReadString(payload, "board_stage") is { Length: > 0 } boardStage ? boardStage.Trim() : "backlog",
            IsPremium = ReadBool(payload, "is_premium", false),
            EpisodeMediaUri = ReadString(payload, "episode_media_uri"),
            RawMediaUri = ReadString(payload, "raw_media_uri"),
            IntroUri = ReadString(payload, "intro_uri"),
            OutroUri = ReadString(payload, "outro_uri"),
            TeaserText = ReadString(payload, "teaser_text"),
            TeaserVideoUri = ReadString(payload, "teaser_video_uri"),
            PriceMonthly = TryReadDecimal(payload, "price_monthly") is { } priceMonthly ? (double)priceMonthly : null,
            PriceOneTime = TryReadDecimal(payload, "price_one_time") is { } priceOneTime ? (double)priceOneTime : null,
            AiPricingJson = ReadJsonRawProperty(payload, "ai_pricing", "{}"),
            TeamIdsJson = ReadJsonRawProperty(payload, "team_ids", "[]"),
            ProductionTimelineJson = ReadJsonRawProperty(payload, "production_timeline", "[]"),
            ViewCount = TryReadDecimal(payload, "view_count") is { } viewCount ? (double)viewCount : 0,
            CreatedDate = now,
            UpdatedDate = now
        };

        _db.CompatPodcasts.Add(row);
        await _db.SaveChangesAsync();
        return Ok(MapPodcastCompatRow(row));
    }

    private async Task<IActionResult> UpdatePodcastCompat(string id, JsonElement payload)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        await EnsurePodcastStorageAsync();

        var row = await _db.CompatPodcasts.FirstOrDefaultAsync(x => x.Id == id);
        if (row is null)
        {
            return NotFound(new { message = "Podcast not found." });
        }

        var userIdText = ResolveCurrentUserIdString();
        if (!User.IsInRole("Admin") && !string.Equals(row.CreatedById, userIdText, StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not have access to update this podcast." });
        }

        var title = ReadString(payload, "title");
        if (!string.IsNullOrWhiteSpace(title))
        {
            row.Title = title.Trim();
        }

        var description = ReadString(payload, "description");
        if (description is not null)
        {
            row.Description = description;
        }

        if (TryReadDecimal(payload, "episode_number") is { } episodeNumber)
        {
            row.EpisodeNumber = (double)episodeNumber;
        }

        var subjectMatter = ReadString(payload, "subject_matter");
        if (!string.IsNullOrWhiteSpace(subjectMatter))
        {
            row.SubjectMatter = subjectMatter.Trim();
        }

        var script = ReadString(payload, "script");
        if (script is not null)
        {
            row.Script = script;
        }

        var scriptStatus = ReadString(payload, "script_status");
        if (!string.IsNullOrWhiteSpace(scriptStatus))
        {
            row.ScriptStatus = scriptStatus.Trim();
        }

        var lineupStatus = ReadString(payload, "lineup_status");
        if (!string.IsNullOrWhiteSpace(lineupStatus))
        {
            row.LineupStatus = lineupStatus.Trim();
        }

        var status = ReadString(payload, "status");
        if (!string.IsNullOrWhiteSpace(status))
        {
            row.Status = status.Trim();
        }

        var boardStage = ReadString(payload, "board_stage");
        if (!string.IsNullOrWhiteSpace(boardStage))
        {
            row.BoardStage = boardStage.Trim();
        }

        if (TryReadBool(payload, "is_premium", out var isPremium))
        {
            row.IsPremium = isPremium;
        }

        var episodeMediaUri = ReadString(payload, "episode_media_uri");
        if (episodeMediaUri is not null)
        {
            row.EpisodeMediaUri = episodeMediaUri;
        }

        var rawMediaUri = ReadString(payload, "raw_media_uri");
        if (rawMediaUri is not null)
        {
            row.RawMediaUri = rawMediaUri;
        }

        var introUri = ReadString(payload, "intro_uri");
        if (introUri is not null)
        {
            row.IntroUri = introUri;
        }

        var outroUri = ReadString(payload, "outro_uri");
        if (outroUri is not null)
        {
            row.OutroUri = outroUri;
        }

        var teaserText = ReadString(payload, "teaser_text");
        if (teaserText is not null)
        {
            row.TeaserText = teaserText;
        }

        var teaserVideoUri = ReadString(payload, "teaser_video_uri");
        if (teaserVideoUri is not null)
        {
            row.TeaserVideoUri = teaserVideoUri;
        }

        if (payload.TryGetProperty("price_monthly", out var priceMonthlyElement))
        {
            row.PriceMonthly = priceMonthlyElement.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
                ? null
                : TryReadDecimal(payload, "price_monthly") is { } priceMonthly ? (double)priceMonthly : row.PriceMonthly;
        }

        if (payload.TryGetProperty("price_one_time", out var priceOneTimeElement))
        {
            row.PriceOneTime = priceOneTimeElement.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
                ? null
                : TryReadDecimal(payload, "price_one_time") is { } priceOneTime ? (double)priceOneTime : row.PriceOneTime;
        }

        if (payload.TryGetProperty("itinerary", out _))
        {
            row.ItineraryJson = ReadJsonRawProperty(payload, "itinerary", row.ItineraryJson);
        }

        if (payload.TryGetProperty("ai_pricing", out _))
        {
            row.AiPricingJson = ReadJsonRawProperty(payload, "ai_pricing", row.AiPricingJson);
        }

        if (payload.TryGetProperty("team_ids", out _))
        {
            row.TeamIdsJson = ReadJsonRawProperty(payload, "team_ids", row.TeamIdsJson);
        }

        if (payload.TryGetProperty("production_timeline", out _))
        {
            row.ProductionTimelineJson = ReadJsonRawProperty(payload, "production_timeline", row.ProductionTimelineJson);
        }

        if (TryReadDecimal(payload, "view_count") is { } viewCount)
        {
            row.ViewCount = (double)viewCount;
        }

        row.UpdatedDate = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return Ok(MapPodcastCompatRow(row));
    }

    private static object MapPodcastCompatRow(CompatPodcast row)
    {
        return new
        {
            id = row.Id,
            created_by_id = row.CreatedById,
            description = row.Description,
            title = row.Title,
            episode_number = row.EpisodeNumber,
            subject_matter = row.SubjectMatter,
            script = row.Script,
            script_status = row.ScriptStatus,
            itinerary = DeserializeJsonField(row.ItineraryJson, Array.Empty<object>()),
            lineup_status = row.LineupStatus,
            status = row.Status,
            board_stage = row.BoardStage,
            is_premium = row.IsPremium,
            episode_media_uri = row.EpisodeMediaUri,
            raw_media_uri = row.RawMediaUri,
            intro_uri = row.IntroUri,
            outro_uri = row.OutroUri,
            teaser_text = row.TeaserText,
            teaser_video_uri = row.TeaserVideoUri,
            price_monthly = row.PriceMonthly,
            price_one_time = row.PriceOneTime,
            ai_pricing = DeserializeJsonField(row.AiPricingJson, new Dictionary<string, object?>()),
            team_ids = DeserializeJsonField(row.TeamIdsJson, Array.Empty<object>()),
            production_timeline = DeserializeJsonField(row.ProductionTimelineJson, Array.Empty<object>()),
            view_count = row.ViewCount,
            created_date = row.CreatedDate,
            updated_date = row.UpdatedDate
        };
    }

    private async Task EnsureVibeStorageAsync(CancellationToken cancellationToken = default)
    {
    await _db.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS app_data.compat_vibes (
            id TEXT PRIMARY KEY,
            created_by_id TEXT NOT NULL,
            mood TEXT NOT NULL,
            note TEXT NULL,
            created_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_compat_vibes_created_by_id ON app_data.compat_vibes(created_by_id);
        CREATE INDEX IF NOT EXISTS ix_compat_vibes_mood ON app_data.compat_vibes(mood);
        CREATE INDEX IF NOT EXISTS ix_compat_vibes_created_date ON app_data.compat_vibes(created_date DESC);
        """,
        cancellationToken);
}

private async Task<EntityFilterResponse> FilterVibesAsync(
    Guid userId, JsonElement body, int limit, CancellationToken cancellationToken)
{
    await EnsureVibeStorageAsync(cancellationToken);
    var createdById = ReadString(body, "query.created_by_id");
    var mood = ReadString(body, "query.mood");
    var since = TryReadDateTime(body, "query.created_date.$gte");
    var sort = ReadString(body, "options.sort");

    var query = _db.CompatVibes.AsNoTracking();
    if (!string.IsNullOrWhiteSpace(createdById))
    {
        query = query.Where(x => x.CreatedById == createdById);
    }

    if (!string.IsNullOrWhiteSpace(mood))
    {
        query = query.Where(x => x.Mood == mood);
    }

    if (since.HasValue)
    {
        query = query.Where(x => x.CreatedDate >= since.Value);
    }

    query = sort switch
    {
        "created_date" => query.OrderBy(x => x.CreatedDate),
        "-created_date" => query.OrderByDescending(x => x.CreatedDate),
        "updated_date" => query.OrderBy(x => x.UpdatedDate),
        "-updated_date" => query.OrderByDescending(x => x.UpdatedDate),
        _ => query.OrderByDescending(x => x.CreatedDate)
    };

    var rows = await query.Take(limit).ToListAsync(cancellationToken);
    var items = rows.Select(MapVibeCompatRow).Cast<object>().ToList();
    return new EntityFilterResponse { Items = items, Total = items.Count };
}

private async Task<int> CountVibesAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
{
    await EnsureVibeStorageAsync(cancellationToken);
    var createdById = ReadString(body, "query.created_by_id");
    var mood = ReadString(body, "query.mood");
    var since = TryReadDateTime(body, "query.created_date.$gte");

    var query = _db.CompatVibes.AsNoTracking();
    if (!string.IsNullOrWhiteSpace(createdById))
    {
        query = query.Where(x => x.CreatedById == createdById);
    }

    if (!string.IsNullOrWhiteSpace(mood))
    {
        query = query.Where(x => x.Mood == mood);
    }

    if (since.HasValue)
    {
        query = query.Where(x => x.CreatedDate >= since.Value);
    }

    return await query.CountAsync(cancellationToken);
}

private async Task<object> AggregateVibesAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
{
    await EnsureVibeStorageAsync(cancellationToken);
    var createdById = ReadString(body, "query.created_by_id");
    var mood = ReadString(body, "query.mood");
    var since = TryReadDateTime(body, "query.created_date.$gte");
    var groupBy = ReadString(body, "groupBy");
    var countRequested = ReadBool(body, "count", false);

    var query = _db.CompatVibes.AsNoTracking();
    if (!string.IsNullOrWhiteSpace(createdById))
    {
        query = query.Where(x => x.CreatedById == createdById);
    }

    if (!string.IsNullOrWhiteSpace(mood))
    {
        query = query.Where(x => x.Mood == mood);
    }

    if (since.HasValue)
    {
        query = query.Where(x => x.CreatedDate >= since.Value);
    }

    if (string.Equals(groupBy, "mood", StringComparison.OrdinalIgnoreCase) && countRequested)
    {
        var rows = await query
            .GroupBy(x => x.Mood)
            .Select(g => new { mood = g.Key, count = g.Count() })
            .OrderByDescending(g => g.count)
            .ToListAsync(cancellationToken);

        return new
        {
            rows,
            count = rows.Sum(r => r.count),
            total = rows.Sum(r => r.count)
        };
    }

    var total = await query.CountAsync(cancellationToken);
    return new { rows = Array.Empty<object>(), count = total, total };
}

private async Task<IActionResult> CreateVibeCompat(JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var mood = ReadString(payload, "mood");
    if (string.IsNullOrWhiteSpace(mood))
    {
        return BadRequest(new { message = "mood is required." });
    }

    await EnsureVibeStorageAsync();

    var now = DateTime.UtcNow;
    var row = new CompatVibe
    {
        Id = Guid.NewGuid().ToString("N"),
        CreatedById = userId.ToString(),
        Mood = mood.Trim(),
        Note = ReadString(payload, "note"),
        CreatedDate = now,
        UpdatedDate = now
    };

    _db.CompatVibes.Add(row);
    await _db.SaveChangesAsync();
    return Ok(MapVibeCompatRow(row));
}

private async Task<IActionResult> UpdateVibeCompat(string id, JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    await EnsureVibeStorageAsync();

    var row = await _db.CompatVibes.FirstOrDefaultAsync(x => x.Id == id);
    if (row is null)
    {
        return NotFound(new { message = "Vibe not found." });
    }

    if (!User.IsInRole("Admin") && !string.Equals(row.CreatedById, userId.ToString(), StringComparison.OrdinalIgnoreCase))
    {
        return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not have access to update this vibe." });
    }

    var mood = ReadString(payload, "mood");
    if (!string.IsNullOrWhiteSpace(mood))
    {
        row.Mood = mood.Trim();
    }

    var note = ReadString(payload, "note");
    if (note is not null)
    {
        row.Note = note;
    }

    row.UpdatedDate = DateTime.UtcNow;
    await _db.SaveChangesAsync();
    return Ok(MapVibeCompatRow(row));
}

private static object MapVibeCompatRow(CompatVibe row)
{
    return new
    {
        id = row.Id,
        created_by_id = row.CreatedById,
        mood = row.Mood,
        note = row.Note,
        created_date = row.CreatedDate,
        updated_date = row.UpdatedDate
    };
}

private async Task EnsureJamSessionStorageAsync(CancellationToken cancellationToken = default)
{
    await _db.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS app_data.compat_jam_sessions (
            id TEXT PRIMARY KEY,
            created_by_id TEXT NOT NULL,
            description TEXT NULL,
            title TEXT NOT NULL,
            participants JSONB NOT NULL DEFAULT '[]'::jsonb,
            signup_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
            scheduled_date TEXT NULL,
            started_at TEXT NULL,
            bpm INTEGER NOT NULL DEFAULT 120,
            status TEXT NOT NULL DEFAULT 'active',
            max_participants INTEGER NULL,
            track_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_compat_jam_sessions_status ON app_data.compat_jam_sessions(status);
        CREATE INDEX IF NOT EXISTS ix_compat_jam_sessions_created_date ON app_data.compat_jam_sessions(created_date DESC);
        """,
        cancellationToken);
}

private async Task<EntityFilterResponse> FilterJamSessionsAsync(Guid userId, JsonElement body, int limit, CancellationToken cancellationToken)
{
    await EnsureJamSessionStorageAsync(cancellationToken);
    var status = ReadString(body, "query.status");
    var statusIn = TryReadStringArray(body, "query.status.$in");
    var sort = ReadString(body, "options.sort");

    var query = _db.CompatJamSessions.AsNoTracking();

    if (statusIn is { Length: > 0 })
    {
        var normalized = statusIn
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToArray();
        if (normalized.Length > 0)
        {
            query = query.Where(x => normalized.Contains(x.Status));
        }
    }
    else if (!string.IsNullOrWhiteSpace(status))
    {
        query = query.Where(x => x.Status == status);
    }

    query = sort switch
    {
        "created_date" => query.OrderBy(x => x.CreatedDate),
        "-created_date" => query.OrderByDescending(x => x.CreatedDate),
        "started_at" => query.OrderBy(x => x.StartedAtRaw),
        "-started_at" => query.OrderByDescending(x => x.StartedAtRaw),
        _ => query.OrderBy(x => x.StartedAtRaw).ThenBy(x => x.CreatedDate)
    };

    var rows = await query.Take(limit).ToListAsync(cancellationToken);
    var items = rows.Select(MapJamSessionCompatRow).Cast<object>().ToList();
    return new EntityFilterResponse { Items = items, Total = items.Count };
}

private async Task<int> CountJamSessionsAsync(Guid userId, JsonElement body, CancellationToken cancellationToken)
{
    await EnsureJamSessionStorageAsync(cancellationToken);
    var status = ReadString(body, "query.status");
    var statusIn = TryReadStringArray(body, "query.status.$in");

    var query = _db.CompatJamSessions.AsNoTracking();

    if (statusIn is { Length: > 0 })
    {
        var normalized = statusIn
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToArray();
        if (normalized.Length > 0)
        {
            query = query.Where(x => normalized.Contains(x.Status));
        }
    }
    else if (!string.IsNullOrWhiteSpace(status))
    {
        query = query.Where(x => x.Status == status);
    }

    return await query.CountAsync(cancellationToken);
}

private async Task<IActionResult> CreateJamSessionCompat(JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var title = ReadString(payload, "title");
    if (string.IsNullOrWhiteSpace(title))
    {
        return BadRequest(new { message = "title is required." });
    }

    await EnsureJamSessionStorageAsync();

    var userIdText = userId.ToString();
    var participants = TryReadStringArray(payload, "participants")?
        .Where(v => !string.IsNullOrWhiteSpace(v))
        .Select(v => v.Trim())
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToList()
        ?? [];
    if (!participants.Contains(userIdText, StringComparer.OrdinalIgnoreCase))
    {
        participants.Add(userIdText);
    }

    var signupIds = TryReadStringArray(payload, "signup_ids")?
        .Where(v => !string.IsNullOrWhiteSpace(v))
        .Select(v => v.Trim())
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToList()
        ?? [userIdText];

    var startedAt = ReadString(payload, "started_at");
    var scheduledDate = ReadString(payload, "scheduled_date");
    var now = DateTime.UtcNow;
    if (string.IsNullOrWhiteSpace(startedAt))
    {
        startedAt = !string.IsNullOrWhiteSpace(scheduledDate) ? scheduledDate : now.ToString("O");
    }

    var row = new CompatJamSession
    {
        Id = Guid.NewGuid().ToString("N"),
        CreatedById = userIdText,
        Title = title.Trim(),
        Description = ReadString(payload, "description"),
        ParticipantsJson = SerializeStringArray(participants),
        SignupIdsJson = SerializeStringArray(signupIds),
        ScheduledDateRaw = scheduledDate,
        StartedAtRaw = startedAt,
        Bpm = TryReadInt(payload, "bpm", out var bpm) ? Math.Clamp(bpm, 40, 300) : 120,
        Status = ReadString(payload, "status") is { Length: > 0 } s ? s : "active",
        MaxParticipants = TryReadInt(payload, "max_participants", out var maxParticipants) ? Math.Max(1, maxParticipants) : null,
        TrackUrisJson = SerializeStringArray(TryReadStringArray(payload, "track_uris") ?? []),
        CreatedDate = now,
        UpdatedDate = now,
    };

    _db.CompatJamSessions.Add(row);
    await _db.SaveChangesAsync();
    return Ok(MapJamSessionCompatRow(row));
}

private async Task<IActionResult> UpdateJamSessionCompat(string id, JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    await EnsureJamSessionStorageAsync();

    var row = await _db.CompatJamSessions.FirstOrDefaultAsync(x => x.Id == id);
    if (row is null)
    {
        return NotFound(new { message = "Jam session not found." });
    }

    var userIdText = userId.ToString();
    var participants = ParseStringArray(row.ParticipantsJson);
    var isAdmin = User.IsInRole("Admin");
    if (!isAdmin
        && !string.Equals(row.CreatedById, userIdText, StringComparison.OrdinalIgnoreCase)
        && !participants.Contains(userIdText, StringComparer.OrdinalIgnoreCase))
    {
        return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not have access to update this jam session." });
    }

    var title = ReadString(payload, "title");
    if (!string.IsNullOrWhiteSpace(title))
    {
        row.Title = title.Trim();
    }

    var description = ReadString(payload, "description");
    if (description is not null)
    {
        row.Description = description;
    }

    var status = ReadString(payload, "status");
    if (!string.IsNullOrWhiteSpace(status))
    {
        row.Status = status.Trim();
    }

    if (TryReadInt(payload, "bpm", out var bpm))
    {
        row.Bpm = Math.Clamp(bpm, 40, 300);
    }

    if (TryReadInt(payload, "max_participants", out var maxParticipants))
    {
        row.MaxParticipants = Math.Max(1, maxParticipants);
    }

    var startedAt = ReadString(payload, "started_at");
    if (startedAt is not null)
    {
        row.StartedAtRaw = startedAt;
    }

    var scheduledDate = ReadString(payload, "scheduled_date");
    if (scheduledDate is not null)
    {
        row.ScheduledDateRaw = scheduledDate;
    }

    var participantUpdate = TryReadStringArray(payload, "participants");
    if (participantUpdate is { Length: > 0 })
    {
        row.ParticipantsJson = SerializeStringArray(
            participantUpdate
                .Where(v => !string.IsNullOrWhiteSpace(v))
                .Select(v => v.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray());
    }

    var signupUpdate = TryReadStringArray(payload, "signup_ids");
    if (signupUpdate is not null)
    {
        row.SignupIdsJson = SerializeStringArray(
            signupUpdate
                .Where(v => !string.IsNullOrWhiteSpace(v))
                .Select(v => v.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray());
    }

    var trackUrisUpdate = TryReadStringArray(payload, "track_uris");
    if (trackUrisUpdate is not null)
    {
        row.TrackUrisJson = SerializeStringArray(trackUrisUpdate);
    }

    row.UpdatedDate = DateTime.UtcNow;
    await _db.SaveChangesAsync();
    return Ok(MapJamSessionCompatRow(row));
}

private static object MapJamSessionCompatRow(CompatJamSession row)
{
    return new
    {
        id = row.Id,
        created_by_id = row.CreatedById,
        description = row.Description,
        title = row.Title,
        participants = ParseStringArray(row.ParticipantsJson),
        signup_ids = ParseStringArray(row.SignupIdsJson),
        scheduled_date = row.ScheduledDateRaw,
        started_at = row.StartedAtRaw,
        bpm = row.Bpm,
        status = row.Status,
        max_participants = row.MaxParticipants,
        track_uris = ParseStringArray(row.TrackUrisJson),
        created_date = row.CreatedDate,
        updated_date = row.UpdatedDate
    };
}

private static string[] ParseStringArray(string? raw)
{
    if (string.IsNullOrWhiteSpace(raw))
    {
        return [];
    }

    try
    {
        var values = JsonSerializer.Deserialize<string[]>(raw);
        return values?
            .Where(v => !string.IsNullOrWhiteSpace(v))
            .Select(v => v.Trim())
            .ToArray()
            ?? [];
    }
    catch
    {
        return [];
    }
}

private static string SerializeStringArray(IEnumerable<string> values)
{
    var normalized = values
        .Where(v => !string.IsNullOrWhiteSpace(v))
        .Select(v => v.Trim())
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();
    return JsonSerializer.Serialize(normalized);
}

private async Task EnsureJournalismReportStorageAsync(CancellationToken cancellationToken = default)
{
    await _db.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS app_data.compat_journalism_reports (
            id TEXT PRIMARY KEY,
            created_by_id TEXT NOT NULL,
            post_id TEXT NULL,
            headline TEXT NOT NULL,
            description TEXT NULL,
            region TEXT NULL,
            image_url TEXT NULL,
            source_url TEXT NULL,
            verification_status TEXT NOT NULL DEFAULT 'under_review',
            is_blocked BOOLEAN NOT NULL DEFAULT TRUE,
            queue_status TEXT NOT NULL DEFAULT 'pending_review',
            is_immediately_available BOOLEAN NOT NULL DEFAULT FALSE,
            approved_at_utc TIMESTAMPTZ NULL,
            approved_by TEXT NULL,
            created_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_date TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE app_data.compat_journalism_reports
            ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE app_data.compat_journalism_reports
            ADD COLUMN IF NOT EXISTS queue_status TEXT NOT NULL DEFAULT 'pending_review';
        ALTER TABLE app_data.compat_journalism_reports
            ADD COLUMN IF NOT EXISTS is_immediately_available BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE app_data.compat_journalism_reports
            ADD COLUMN IF NOT EXISTS approved_at_utc TIMESTAMPTZ NULL;
        ALTER TABLE app_data.compat_journalism_reports
            ADD COLUMN IF NOT EXISTS approved_by TEXT NULL;
        CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_verification_status
            ON app_data.compat_journalism_reports(verification_status);
        CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_available
            ON app_data.compat_journalism_reports(is_immediately_available);
        CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_queue_status
            ON app_data.compat_journalism_reports(queue_status);
        CREATE INDEX IF NOT EXISTS ix_compat_journalism_reports_created_date
            ON app_data.compat_journalism_reports(created_date DESC);
        """,
        cancellationToken);
}

private async Task<EntityFilterResponse> FilterJournalismReportsAsync(
    Guid userId, JsonElement body, int limit, CancellationToken cancellationToken)
{
    await EnsureJournalismReportStorageAsync(cancellationToken);
    await PromotePendingJournalismReportsForCirculationAsync(cancellationToken);
    var status = ReadString(body, "query.verification_status");
    var statusIn = TryReadStringArray(body, "query.verification_status.$in");
    var sort = ReadString(body, "options.sort");
    var isAdmin = AuthAccessPolicy.IsAllAccessAdmin(User) || User.IsInRole("Admin");

    var query = _db.CompatJournalismReports.AsNoTracking();
    if (!isAdmin)
    {
        query = query.Where(x => !x.IsBlocked && x.IsImmediatelyAvailable);
    }

    if (statusIn is { Length: > 0 })
    {
        var normalized = statusIn
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => NormalizeJournalismVerificationStatus(s.Trim()))
            .Distinct()
            .ToArray();
        if (normalized.Length > 0)
        {
            // Also match legacy synonyms stored in DB
            var withLegacy = normalized
                .SelectMany(n => n == "under_review"
                    ? new[] { "under_review", "unverified", "pending", "flagged", "challenged", "disputed" }
                    : new[] { n })
                .Distinct()
                .ToArray();
            query = query.Where(x => withLegacy.Contains(x.VerificationStatus));
        }
    }
    else if (!string.IsNullOrWhiteSpace(status))
    {
        var normalizedStatus = NormalizeJournalismVerificationStatus(status);
        if (normalizedStatus == "under_review")
        {
            var underReviewSet = new[] { "under_review", "unverified", "pending", "flagged", "challenged", "disputed" };
            query = query.Where(x => underReviewSet.Contains(x.VerificationStatus));
        }
        else
        {
            query = query.Where(x => x.VerificationStatus == normalizedStatus);
        }
    }

    query = sort switch
    {
        "created_date" => query.OrderBy(x => x.CreatedDate),
        _ => query.OrderByDescending(x => x.CreatedDate)
    };

    var rows = await query.Take(limit).ToListAsync(cancellationToken);
    var items = rows.Select(MapJournalismReportRow).Cast<object>().ToList();
    return new EntityFilterResponse { Items = items, Total = items.Count };
}

private async Task PromotePendingJournalismReportsForCirculationAsync(CancellationToken cancellationToken)
{
    var pending = await _db.CompatJournalismReports
        .AsNoTracking()
        .Where(r => r.VerificationStatus == "under_review")
        .OrderBy(r => r.CreatedDate)
        .Take(100)
        .Select(r => new
        {
            r.Id,
            r.PostId,
            r.Headline,
            r.Description,
            r.SourceUrl,
            r.Region
        })
        .ToListAsync(cancellationToken);

    foreach (var report in pending)
    {
        try
        {
            await _journalismIntegrityAgent.EvaluateAndApplyAsync(
                new JournalismIntegrityEvaluationRequest
                {
                    ReportId = report.Id,
                    PostId = report.PostId,
                    Headline = report.Headline,
                    Description = report.Description,
                    SourceUrl = report.SourceUrl,
                    Region = report.Region,
                    ApplyDecision = true
                },
                canApplyDecision: true,
                cancellationToken: cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Pending journalism report {ReportId} could not be promoted for circulation.", report.Id);
        }
    }
}

private async Task<IActionResult> CreateJournalismReportCompat(JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var headline = ReadString(payload, "headline");
    if (string.IsNullOrWhiteSpace(headline))
    {
        return BadRequest(new { message = "headline is required." });
    }

    await EnsureJournalismReportStorageAsync();

    var now = DateTime.UtcNow;
    var row = new CompatJournalismReport
    {
        Id = Guid.NewGuid().ToString("N"),
        CreatedById = userId.ToString(),
        PostId = ReadString(payload, "post_id"),
        Headline = headline.Trim(),
        Description = ReadString(payload, "description"),
        Region = ReadString(payload, "region"),
        ImageUrl = ReadString(payload, "image_url"),
        SourceUrl = ReadString(payload, "source_url"),
        VerificationStatus = "under_review",
        IsBlocked = true,
        QueueStatus = "pending_review",
        IsImmediatelyAvailable = false,
        CreatedDate = now,
        UpdatedDate = now,
    };

    _db.CompatJournalismReports.Add(row);
    if (!string.IsNullOrWhiteSpace(row.PostId) && Guid.TryParse(row.PostId, out var postId))
    {
        var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == postId);
        if (post is not null)
        {
            post.IsDeleted = true;
            post.DeletedAt = now;
            post.TruthStatus = "pending";
            post.UpdatedAt = now;
        }
    }
    await _db.SaveChangesAsync();

    try
    {
        await _journalismIntegrityAgent.EvaluateAndApplyAsync(
            new JournalismIntegrityEvaluationRequest
            {
                ReportId = row.Id,
                PostId = row.PostId,
                Headline = row.Headline,
                Description = row.Description,
                SourceUrl = row.SourceUrl,
                Region = row.Region,
                ApplyDecision = true
            },
            canApplyDecision: true);
    }
    catch (Exception ex)
    {
        _logger.LogWarning(ex, "NuRavenCorpLLM approval failed for journalism report {ReportId}. Report remains blocked.", row.Id);
    }

    var refreshed = await _db.CompatJournalismReports
        .AsNoTracking()
        .FirstOrDefaultAsync(x => x.Id == row.Id);
    return Ok(MapJournalismReportRow(refreshed ?? row));
}

private async Task<IActionResult> UpdateJournalismReportCompat(string id, JsonElement payload)
{
    await EnsureJournalismReportStorageAsync();

    var row = await _db.CompatJournalismReports.FirstOrDefaultAsync(x => x.Id == id);
    if (row is null)
    {
        return NotFound(new { message = "Journalism report not found." });
    }

    var status = ReadString(payload, "verification_status");
    if (string.IsNullOrWhiteSpace(status))
    {
        return BadRequest(new { message = "verification_status is required." });
    }

    if (!AuthAccessPolicy.IsAllAccessAdmin(User) && !User.IsInRole("Admin"))
    {
        return StatusCode(StatusCodes.Status403Forbidden, new { message = "Only admins can verify journalism reports." });
    }

    var normalizedStatus = status.Trim().ToLowerInvariant();
    if (normalizedStatus is not ("under_review" or "verified" or "rejected"))
    {
        return BadRequest(new { message = "verification_status must be under_review, verified, or rejected." });
    }

    if (normalizedStatus == "under_review")
    {
        row.VerificationStatus = "under_review";
        row.IsBlocked = true;
        row.IsImmediatelyAvailable = false;
        row.QueueStatus = "pending_review";
        row.ApprovedAtUtc = null;
        row.ApprovedBy = null;
        row.UpdatedDate = DateTime.UtcNow;

        if (!string.IsNullOrWhiteSpace(row.PostId) && Guid.TryParse(row.PostId, out var postId))
        {
            var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == postId);
            if (post is not null)
            {
                post.IsDeleted = true;
                post.DeletedAt = row.UpdatedDate;
                post.UpdatedAt = row.UpdatedDate;
            }
        }

        await _db.SaveChangesAsync();
        return Ok(MapJournalismReportRow(row));
    }

    var evaluation = await _journalismIntegrityAgent.EvaluateAndApplyAsync(
        new JournalismIntegrityEvaluationRequest
        {
            ReportId = row.Id,
            PostId = row.PostId,
            Headline = row.Headline,
            Description = row.Description,
            SourceUrl = row.SourceUrl,
            Region = row.Region,
            ApplyDecision = true
        },
        canApplyDecision: true);

    var refreshed = await _db.CompatJournalismReports
        .AsNoTracking()
        .FirstOrDefaultAsync(x => x.Id == row.Id);

    if (normalizedStatus != evaluation.RecommendedStatus)
    {
        Response.Headers.Append("X-Approval-Decision", evaluation.RecommendedStatus);
    }

    return Ok(MapJournalismReportRow(refreshed ?? row));
}

private static string NormalizeJournalismVerificationStatus(string? raw) => raw?.ToLowerInvariant() switch
{
    "verified" => "verified",
    "rejected" => "rejected",
    // Legacy values → current equivalents
    "unverified" or "pending" or "under_review" => "under_review",
    "flagged" or "challenged" or "disputed" => "under_review",
    _ => "under_review",
};

private static object MapJournalismReportRow(CompatJournalismReport row)
{
    return new
    {
        id = row.Id,
        created_by_id = row.CreatedById,
        post_id = row.PostId,
        headline = row.Headline,
        description = row.Description,
        region = row.Region,
        image_url = row.ImageUrl,
        source_url = row.SourceUrl,
        verification_status = NormalizeJournalismVerificationStatus(row.VerificationStatus),
        is_blocked = row.IsBlocked,
        queue_status = row.QueueStatus,
        is_immediately_available = row.IsImmediatelyAvailable,
        approved_at_utc = row.ApprovedAtUtc,
        approved_by = row.ApprovedBy,
        created_date = row.CreatedDate,
        updated_date = row.UpdatedDate,
    };
}

private async Task<IActionResult> CreatePostCompat(JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var content = ReadString(payload, "content");
    if (string.IsNullOrWhiteSpace(content))
    {
        return BadRequest(new { message = "content is required." });
    }

    var mediaUrisJson = ReadString(payload, "mediaUrls");
    var mediaUrisArray = TryReadStringArray(payload, "media_uris");
    if (string.IsNullOrWhiteSpace(mediaUrisJson) && mediaUrisArray?.Length > 0)
    {
        mediaUrisJson = JsonSerializer.Serialize(mediaUrisArray);
    }

    var dto = new CreatePostDto
    {
        Content = content,
        Type = ReadString(payload, "type") ?? "Text",
        MediaUrl = ReadString(payload, "mediaUrl") ?? mediaUrisArray?.FirstOrDefault(),
        MediaUrls = mediaUrisJson,
        YoutubeUrl = ReadString(payload, "youtubeUrl"),
        TikTokUrl = ReadString(payload, "tiktokUrl"),
        FacebookUrl = ReadString(payload, "facebookUrl"),
        LocationName = ReadString(payload, "location_name"),
        IsTruthDispatch = ReadBool(payload, "truthDispatch", false),
        TruthDeclarationAccepted = ReadBool(payload, "truthDeclarationAccepted", false),
        IsSensitive = ReadBool(payload, "is_sensitive", false),
        Latitude = TryReadDecimal(payload, "latitude") is { } latitude ? (double)latitude : null,
        Longitude = TryReadDecimal(payload, "longitude") is { } longitude ? (double)longitude : null,
        RepostOfId = TryReadGuid(payload, "repostOfId") ?? TryReadGuid(payload, "external_source")
    };

    var created = await _postService.CreatePostAsync(userId, dto);
    return Ok(created);
}

private async Task<IActionResult> CreateMessageCompat(JsonElement payload)
{
    var userId = User.GetUserId();
    if (userId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var conversationId = TryReadGuid(payload, "conversation_id")
        ?? TryReadGuid(payload, "conversationId");
    if (!conversationId.HasValue)
    {
        return BadRequest(new { message = "conversation_id is required." });
    }

    var isParticipant = await _db.ConversationParticipants
        .AsNoTracking()
        .AnyAsync(p => p.ConversationId == conversationId.Value && p.UserId == userId);
    if (!isParticipant)
    {
        return StatusCode(StatusCodes.Status403Forbidden, new { message = "You are not a participant in this conversation." });
    }

    var content = ReadString(payload, "content");
    if (string.IsNullOrWhiteSpace(content))
    {
        return BadRequest(new { message = "content is required." });
    }

    var message = new Message
    {
        ConversationId = conversationId.Value,
        SenderId = userId,
        Content = content.Trim(),
        Type = MessageType.Text,
        ReplyToId = TryReadGuid(payload, "parent_message_id") ?? TryReadGuid(payload, "parentMessageId")
    };

    _db.Messages.Add(message);
    var conversation = await _db.Conversations.FirstOrDefaultAsync(c => c.Id == conversationId.Value);
    if (conversation is not null)
    {
        conversation.LastMessageAt = DateTime.UtcNow;
    }

    await _db.SaveChangesAsync();

    return Ok(new
    {
        id = message.Id,
        conversation_id = message.ConversationId,
        content = message.Content,
        created_by_id = message.SenderId,
        created_date = message.CreatedAt,
        updated_at = message.UpdatedAt,
        parent_message_id = message.ReplyToId
    });
}

private async Task<IActionResult> CreateDirectMessageCompat(JsonElement payload)
{
    var senderId = User.GetUserId();
    if (senderId == Guid.Empty)
    {
        return Unauthorized(new { message = "Invalid user session." });
    }

    var content = ReadString(payload, "content");
    if (string.IsNullOrWhiteSpace(content))
    {
        return BadRequest(new { message = "content is required." });
    }
    content = content.Trim();
    if (content.Length > 2000)
    {
        return BadRequest(new { message = "Messages cannot exceed 2000 characters." });
    }

    var recipientId = TryReadGuid(payload, "recipientId")
        ?? TryReadGuid(payload, "recipient_id");

    if (!recipientId.HasValue)
    {
        var recipientEmail = ReadString(payload, "recipientEmail")
            ?? ReadString(payload, "recipient_email");
        if (!string.IsNullOrWhiteSpace(recipientEmail))
        {
            recipientId = await _db.Users
                .AsNoTracking()
                .Where(user => user.Email.ToLower() == recipientEmail.Trim().ToLower())
                .Select(user => (Guid?)user.Id)
                .FirstOrDefaultAsync();
        }
    }

    if (!recipientId.HasValue || recipientId.Value == Guid.Empty || recipientId.Value == senderId)
    {
        return BadRequest(new { message = "A valid recipient is required." });
    }

    var recipientExists = await _db.Users
        .AsNoTracking()
        .AnyAsync(user => user.Id == recipientId.Value);
    if (!recipientExists)
    {
        return NotFound(new { message = "Recipient not found." });
    }

    var conversation = await _db.Conversations
        .Include(item => item.Participants)
        .Where(item => !item.IsGroup
            && item.Participants.Any(participant => participant.UserId == senderId)
            && item.Participants.Any(participant => participant.UserId == recipientId.Value))
        .FirstOrDefaultAsync();

    await using var transaction = await _db.Database.BeginTransactionAsync();
    if (conversation is null)
    {
        conversation = new Conversation
        {
            Id = Guid.NewGuid(),
            IsGroup = false,
            CreatedBy = senderId,
            CreatedAt = DateTime.UtcNow,
            LastMessageAt = DateTime.UtcNow,
            Participants =
            {
                new ConversationParticipant { UserId = senderId, JoinedAt = DateTime.UtcNow },
                new ConversationParticipant { UserId = recipientId.Value, JoinedAt = DateTime.UtcNow }
            }
        };
        _db.Conversations.Add(conversation);
        await _db.SaveChangesAsync();
    }

    var message = new Message
    {
        Id = Guid.NewGuid(),
        ConversationId = conversation.Id,
        SenderId = senderId,
        Content = content,
        Type = MessageType.Text
    };
    _db.Messages.Add(message);
    conversation.LastMessageAt = DateTime.UtcNow;
    conversation.UpdatedAt = DateTime.UtcNow;
    await _db.SaveChangesAsync();
    await transaction.CommitAsync();

    return Ok(new
    {
        id = message.Id,
        conversation_id = message.ConversationId,
        content = message.Content,
        created_by_id = message.SenderId,
        created_date = message.CreatedAt,
        updated_at = message.UpdatedAt,
        parent_message_id = message.ReplyToId
    });
}

private async Task<IActionResult> UpdatePostCompat(string id, JsonElement payload)
{
    var userId = User.GetUserId();
    if (!Guid.TryParse(id, out var postId))
    {
        return BadRequest(new { message = "Invalid post id." });
    }

    var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == postId);
    if (post is null)
    {
        return NotFound(new { message = "Post not found." });
    }

    var isAdmin = User.IsInRole("Admin");
    if (post.UserId != userId && !isAdmin)
    {
        return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not own this post." });
    }

    var content = ReadString(payload, "content");
    if (!string.IsNullOrWhiteSpace(content))
    {
        post.Content = content;
    }

    var mediaUris = TryReadStringArray(payload, "media_uris");
    if (mediaUris?.Length > 0)
    {
        post.MediaUrls = mediaUris;
    }
    else
    {
        var mediaUrlsJson = ReadString(payload, "mediaUrls");
        if (!string.IsNullOrWhiteSpace(mediaUrlsJson))
        {
            try
            {
                post.MediaUrls = JsonSerializer.Deserialize<string[]>(mediaUrlsJson) ?? post.MediaUrls;
            }
            catch
            {
                // Keep existing media urls when payload is not JSON.
            }
        }
    }

    if (TryReadInt(payload, "like_count", out var likeCount))
    {
        post.LikesCount = Math.Max(0, likeCount);
    }

    if (TryReadInt(payload, "repost_count", out var repostCount))
    {
        post.RepostsCount = Math.Max(0, repostCount);
    }

    if (TryReadInt(payload, "comment_count", out var commentCount))
    {
        post.CommentsCount = Math.Max(0, commentCount);
    }

    if (TryReadInt(payload, "share_count", out var shareCount))
    {
        post.SharesCount = Math.Max(0, shareCount);
    }

    if (TryReadInt(payload, "bookmark_count", out var bookmarkCount))
    {
        post.BookmarksCount = Math.Max(0, bookmarkCount);
    }

    if (TryReadInt(payload, "view_count", out var viewCount))
    {
        post.ViewsCount = Math.Max(0, viewCount);
    }

    if (TryReadBool(payload, "is_sensitive", out var isSensitive))
    {
        post.IsSensitive = isSensitive;
    }

    var status = ReadString(payload, "status");
    if (!string.IsNullOrWhiteSpace(status))
    {
        var archive = status.Equals("archived", StringComparison.OrdinalIgnoreCase);
        post.IsDeleted = archive;
        post.DeletedAt = archive ? DateTime.UtcNow : null;
    }

    if (TryReadDecimal(payload, "truth_score") is { } truthScore)
    {
        post.TruthScore = truthScore;
    }

    var truthStatus = ReadString(payload, "truth_status");
    if (!string.IsNullOrWhiteSpace(truthStatus))
    {
        post.TruthStatus = truthStatus;
    }

    post.UpdatedAt = DateTime.UtcNow;
    await _db.SaveChangesAsync();

    return Ok(new
    {
        id = post.Id,
        created_by_id = post.UserId,
        content = post.Content,
        status = post.IsDeleted ? "archived" : "published",
        created_date = post.CreatedAt,
        updated_date = post.UpdatedAt,
        like_count = post.LikesCount,
        repost_count = post.RepostsCount,
        comment_count = post.CommentsCount,
        share_count = post.SharesCount,
        bookmark_count = post.BookmarksCount,
        view_count = post.ViewsCount,
        post_type = post.Type.ToString().ToLowerInvariant(),
        media_uris = post.MediaUrls,
        external_source = post.RepostOfId,
        truth_score = post.TruthScore,
        truth_status = string.IsNullOrWhiteSpace(post.TruthStatus) ? "unverified" : post.TruthStatus.ToLowerInvariant()
    });
}

private static Guid? TryReadGuid(JsonElement body, string dotPath)
{
    var raw = ReadString(body, dotPath);
    return Guid.TryParse(raw, out var value) && value != Guid.Empty ? value : null;
}

private static decimal? TryReadDecimal(JsonElement body, string dotPath)
{
    try
    {
        var parts = dotPath.Split('.');
        var current = body;
        foreach (var part in parts)
        {
            if (!current.TryGetProperty(part, out current))
            {
                return null;
            }
        }

        if (current.ValueKind == JsonValueKind.Number && current.TryGetDecimal(out var numeric))
        {
            return numeric;
        }

        if (current.ValueKind == JsonValueKind.String && decimal.TryParse(current.GetString(), out var parsed))
        {
            return parsed;
        }

        return null;
    }
    catch
    {
        return null;
    }
}

private static string[]? TryReadStringArray(JsonElement body, string dotPath)
{
    try
    {
        var parts = dotPath.Split('.');
        var current = body;
        foreach (var part in parts)
        {
            if (!current.TryGetProperty(part, out current))
            {
                return null;
            }
        }

        if (current.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        return current
            .EnumerateArray()
            .Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString())
            .Where(item => !string.IsNullOrWhiteSpace(item))
            .Cast<string>()
            .ToArray();
    }
    catch
    {
        return null;
    }
}

private static string ReadJsonRawProperty(JsonElement body, string propertyName, string fallback)
{
    if (!body.TryGetProperty(propertyName, out var value))
    {
        return fallback;
    }

    if (value.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
    {
        return fallback;
    }

    if (value.ValueKind == JsonValueKind.String)
    {
        var raw = value.GetString();
        if (string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        try
        {
            using var parsed = JsonDocument.Parse(raw);
            return parsed.RootElement.GetRawText();
        }
        catch
        {
            return JsonSerializer.Serialize(raw);
        }
    }

    return value.GetRawText();
}

private static object DeserializeJsonField(string? raw, object fallback)
{
    if (string.IsNullOrWhiteSpace(raw))
    {
        return fallback;
    }

    try
    {
        return JsonSerializer.Deserialize<object>(raw) ?? fallback;
    }
    catch
    {
        return fallback;
    }
}

    private EntityFilterResponse FilterTeams(Guid userId, JsonElement body, int limit)
    {
        var userIdStr = ResolveCurrentUserIdString();
        var ownerId = ReadString(body, "query.owner_id");
        var id = ReadString(body, "query.id");
        var search = ReadString(body, "query.search") ?? ReadString(body, "query.$text.$search");
        var sort = ReadString(body, "options.sort");
        var isAdmin = User.IsInRole("Admin");

        var items = _teamStore.Filter(userIdStr, ownerId, id, search, limit, sort, isAdmin);
        return new EntityFilterResponse
        {
            Items = items.Cast<object>().ToList(),
            Total = items.Count
        };
    }

    private int CountTeams(Guid userId, JsonElement body)
    {
        var userIdStr = ResolveCurrentUserIdString();
        var ownerId = ReadString(body, "query.owner_id");
        var id = ReadString(body, "query.id");
        var search = ReadString(body, "query.search");
        var isAdmin = User.IsInRole("Admin");
        return _teamStore.Filter(userIdStr, ownerId, id, search, 500, null, isAdmin).Count;
    }

    private async Task<IActionResult> CreateTeamCompat(JsonElement payload)
    {
        var userIdStr = ResolveCurrentUserIdString();
        if (string.IsNullOrWhiteSpace(userIdStr))
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        var teamName = ReadString(payload, "team_name") ?? ReadString(payload, "teamName") ?? ReadString(payload, "name");
        if (string.IsNullOrWhiteSpace(teamName))
        {
            return BadRequest(new { message = "team_name is required." });
        }

        var ownerId = ReadString(payload, "owner_id") ?? ReadString(payload, "ownerId");
        if (string.IsNullOrWhiteSpace(ownerId))
        {
            ownerId = userIdStr;
        }

        var description = ReadString(payload, "description");
        var focus = ReadString(payload, "focus");
        var purpose = ReadString(payload, "purpose");

        var members = TryReadStringArray(payload, "members")?.ToList() ?? new List<string>();
        var memberDetails = ParseMemberDetails(payload);

        var displayName = ResolveCurrentUserName();

        var team = new TeamRecord
        {
            Id = ReadString(payload, "id") is { Length: > 0 } customId ? customId : Guid.NewGuid().ToString("N"),
            TeamName = teamName.Trim(),
            Description = description?.Trim(),
            Focus = focus?.Trim(),
            Purpose = purpose?.Trim(),
            OwnerId = ownerId.Trim(),
            Members = members,
            MemberDetails = memberDetails,
        };

        var created = _teamStore.Create(team, userIdStr, displayName);
        return Ok(created);
    }

    private IActionResult UpdateTeamCompat(string id, JsonElement payload)
    {
        var userIdStr = ResolveCurrentUserIdString();
        var isAdmin = User.IsInRole("Admin");

        var updated = _teamStore.Update(id, team =>
        {
            var name = ReadString(payload, "team_name") ?? ReadString(payload, "teamName");
            if (!string.IsNullOrWhiteSpace(name)) team.TeamName = name.Trim();

            var desc = ReadString(payload, "description");
            if (desc is not null) team.Description = desc.Trim();

            var focus = ReadString(payload, "focus");
            if (focus is not null) team.Focus = focus.Trim();

            var purpose = ReadString(payload, "purpose");
            if (purpose is not null) team.Purpose = purpose.Trim();

            var members = TryReadStringArray(payload, "members");
            if (members is not null)
            {
                team.Members = members.Where(m => !string.IsNullOrWhiteSpace(m)).Select(m => m.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            }

            if (payload.TryGetProperty("member_details", out _) || payload.TryGetProperty("memberDetails", out _))
            {
                team.MemberDetails = ParseMemberDetails(payload);
            }
        }, userIdStr, isAdmin);

        if (updated is null)
        {
            return NotFound(new { message = "Team not found or you do not have permission to modify it." });
        }

        return Ok(updated);
    }

    private IActionResult DeleteTeamCompat(string id)
    {
        var userIdStr = ResolveCurrentUserIdString();
        var isAdmin = User.IsInRole("Admin");

        var deleted = _teamStore.Delete(id, userIdStr, isAdmin);
        if (!deleted)
        {
            return NotFound(new { message = "Team not found or you do not have permission to delete it." });
        }

        return NoContent();
    }

    private IActionResult GetTeamCompat(string id)
    {
        var team = _teamStore.GetById(id);
        if (team is null)
        {
            return NotFound(new { message = "Team not found." });
        }

        return Ok(team);
    }

    private string ResolveCurrentUserIdString()
    {
        var guid = User.GetUserId();
        if (guid != Guid.Empty)
        {
            return guid.ToString();
        }

        var claim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value
            ?? User.FindFirst("id")?.Value
            ?? User.FindFirst(ClaimTypes.Email)?.Value
            ?? User.FindFirst("email")?.Value;

        return claim?.Trim() ?? string.Empty;
    }

    private string ResolveCurrentUserName()
    {
        var name = User.FindFirst(ClaimTypes.Name)?.Value
            ?? User.FindFirst("name")?.Value
            ?? User.FindFirst("full_name")?.Value
            ?? User.FindFirst("display_name")?.Value;
        if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
        var email = User.FindFirst(ClaimTypes.Email)?.Value ?? User.FindFirst("email")?.Value;
        if (!string.IsNullOrWhiteSpace(email)) return email.Trim();
        return "User";
    }

    private static List<TeamMemberDetail> ParseMemberDetails(JsonElement payload)
    {
        var list = new List<TeamMemberDetail>();
        JsonElement targetProp = default;
        if (!payload.TryGetProperty("member_details", out targetProp) &&
            !payload.TryGetProperty("memberDetails", out targetProp))
        {
            return list;
        }

        if (targetProp.ValueKind != JsonValueKind.Array)
        {
            return list;
        }

        foreach (var element in targetProp.EnumerateArray())
        {
            if (element.ValueKind != JsonValueKind.Object) continue;

            var uid = ReadString(element, "user_id") ?? ReadString(element, "userId") ?? string.Empty;
            var name = ReadString(element, "display_name") ?? ReadString(element, "displayName") ?? string.Empty;
            var role = ReadString(element, "role") ?? "Member";
            var resp = ReadString(element, "responsibility");
            var dev = ReadString(element, "device");

            list.Add(new TeamMemberDetail
            {
                UserId = uid,
                DisplayName = string.IsNullOrWhiteSpace(name) ? uid : name,
                Role = role,
                Responsibility = resp,
                Device = dev,
                JoinedDate = DateTime.UtcNow
            });
        }

        return list;
    }

}

public sealed class EntityFilterResponse
{
    public List<object> Items { get; set; } = [];
    public int Total { get; set; }
}

public partial class EntityCompatController
{
    private LiveStreamState SignLiveStreamMediaPaths(LiveStreamState stream)
    {
        stream.current_chunk_uri = AppendBlobSignatureIfNeeded(stream.current_chunk_uri);
        stream.final_recording_uri = AppendBlobSignatureIfNeeded(stream.final_recording_uri);
        return stream;
    }

    private string? AppendBlobSignatureIfNeeded(string? mediaPath)
    {
        if (string.IsNullOrWhiteSpace(mediaPath))
        {
            return mediaPath;
        }

        var value = mediaPath.Trim();
        if (!value.StartsWith("/api/media/blob/", StringComparison.OrdinalIgnoreCase)
            || value.Contains("sig=", StringComparison.OrdinalIgnoreCase))
        {
            return value;
        }

        const string prefix = "/api/media/blob/";
        var objectKey = Uri.UnescapeDataString(value.Split('?', 2)[0][prefix.Length..]).Trim('/');
        if (string.IsNullOrWhiteSpace(objectKey))
        {
            return value;
        }

        var signature = _signatureService.SignKey(objectKey);
        if (string.IsNullOrWhiteSpace(signature))
        {
            return value;
        }

        var separator = value.Contains('?') ? "&" : "?";
        return $"{value}{separator}sig={Uri.EscapeDataString(signature)}";
    }
}
