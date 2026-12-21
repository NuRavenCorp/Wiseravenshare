using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Wiseravenshare.Server.DTOs.Post;
using Wiseravenshare.Server.Entities;
using Wiseravenshare.Server.Infrastructure.Data;
using Wiseravenshare.Server.Services;

namespace Wiseravenshare.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/messages")]
[Produces("application/json")]
public sealed class MessagesController(
    AppDbContext db,
    IPostService postService,
    ILogger<MessagesController> logger) : ControllerBase
{
    [HttpPost("direct")]
    public async Task<IActionResult> SendDirect(
        [FromBody] SendDirectMessageRequest request,
        CancellationToken cancellationToken)
    {
        var senderId = await ResolveSenderIdAsync(cancellationToken);
        if (senderId == Guid.Empty)
        {
            return Unauthorized(new { message = "Invalid user session." });
        }

        var content = request.Content?.Trim();
        if (string.IsNullOrWhiteSpace(content))
        {
            return BadRequest(new { message = "content is required." });
        }

        if (content.Length > 2000)
        {
            return BadRequest(new { message = "Messages cannot exceed 2000 characters." });
        }

        var recipientId = request.RecipientId;
        if (!recipientId.HasValue && !string.IsNullOrWhiteSpace(request.RecipientEmail))
        {
            var normalizedEmail = request.RecipientEmail.Trim().ToLower();
            recipientId = await db.Users
                .AsNoTracking()
                .Where(user => user.Email.ToLower() == normalizedEmail)
                .Select(user => (Guid?)user.Id)
                .FirstOrDefaultAsync(cancellationToken);
        }

        if (!recipientId.HasValue || recipientId == Guid.Empty || recipientId == senderId)
        {
            return BadRequest(new { message = "A valid recipient is required." });
        }

        var recipientExists = await db.Users
            .AsNoTracking()
            .AnyAsync(user => user.Id == recipientId.Value, cancellationToken);
        if (!recipientExists)
        {
            return NotFound(new { message = "Recipient not found." });
        }

        var conversation = request.ConversationId is { } requestedConversationId
            ? await db.Conversations
                .Include(item => item.Participants)
                .FirstOrDefaultAsync(item => item.Id == requestedConversationId, cancellationToken)
            : await db.Conversations
                .Include(item => item.Participants)
                .Where(item => !item.IsGroup
                    && item.Participants.Any(participant => participant.UserId == senderId)
                    && item.Participants.Any(participant => participant.UserId == recipientId.Value))
                .FirstOrDefaultAsync(cancellationToken);

        if (conversation is not null && !conversation.Participants.Any(item => item.UserId == senderId))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You are not a participant in this conversation." });
        }

        if (conversation is not null
            && !conversation.Participants.Any(item => item.UserId == recipientId.Value))
        {
            return BadRequest(new { message = "Recipient is not part of this conversation." });
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        if (conversation is null)
        {
            conversation = new Conversation
            {
                Id = Guid.NewGuid(),
                IsGroup = false,
                CreatedBy = senderId,
                LastMessageAt = DateTime.UtcNow,
                Participants =
                {
                    new ConversationParticipant { UserId = senderId, JoinedAt = DateTime.UtcNow },
                    new ConversationParticipant { UserId = recipientId.Value, JoinedAt = DateTime.UtcNow }
                }
            };
            db.Conversations.Add(conversation);
            await db.SaveChangesAsync(cancellationToken);
        }

        if (request.ParentMessageId is { } parentMessageId)
        {
            var validParent = await db.Messages
                .AsNoTracking()
                .AnyAsync(
                    message => message.Id == parentMessageId && message.ConversationId == conversation.Id,
                    cancellationToken);
            if (!validParent)
            {
                await transaction.RollbackAsync(cancellationToken);
                return BadRequest(new { message = "The replied-to message is not in this conversation." });
            }
        }

        var message = new Message
        {
            Id = Guid.NewGuid(),
            ConversationId = conversation.Id,
            SenderId = senderId,
            Content = content,
            Type = MessageType.Text,
            ReplyToId = request.ParentMessageId
        };
        db.Messages.Add(message);
        conversation.LastMessageAt = DateTime.UtcNow;
        conversation.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        return Ok(MapMessage(message));
    }

    [HttpGet("{conversationId:guid}")]
    public async Task<IActionResult> GetTimeline(Guid conversationId, CancellationToken cancellationToken)
    {
        var userId = await ResolveSenderIdAsync(cancellationToken);
        var isParticipant = await db.ConversationParticipants
            .AsNoTracking()
            .AnyAsync(
                participant => participant.ConversationId == conversationId && participant.UserId == userId,
                cancellationToken);
        if (!isParticipant)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You are not a participant in this conversation." });
        }

        var messages = await db.Messages
            .AsNoTracking()
            .Where(message => message.ConversationId == conversationId && !message.IsDeleted)
            .OrderBy(message => message.CreatedAt)
            .Select(message => new
            {
                id = message.Id,
                conversation_id = message.ConversationId,
                content = message.Content,
                created_by_id = message.SenderId,
                created_date = message.CreatedAt,
                updated_at = message.UpdatedAt,
                parent_message_id = message.ReplyToId
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items = messages, canCreateThread = true });
    }

    [HttpPost("{messageId:guid}/publish-thread")]
    public async Task<IActionResult> PublishThread(
        Guid messageId,
        CancellationToken cancellationToken)
    {
        var userId = await ResolveSenderIdAsync(cancellationToken);
        var root = await db.Messages
            .AsNoTracking()
            .FirstOrDefaultAsync(message => message.Id == messageId && !message.IsDeleted, cancellationToken);
        if (root is null)
        {
            return NotFound(new { message = "Message not found." });
        }

        var isParticipant = await db.ConversationParticipants
            .AsNoTracking()
            .AnyAsync(
                participant => participant.ConversationId == root.ConversationId && participant.UserId == userId,
                cancellationToken);
        if (!isParticipant)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "You are not a participant in this conversation." });
        }

        if (root.SenderId != userId)
        {
            return StatusCode(
                StatusCodes.Status403Forbidden,
                new { message = "Only your own message branch can be published to your feed." });
        }

        var conversationMessages = await db.Messages
            .AsNoTracking()
            .Where(message => message.ConversationId == root.ConversationId && !message.IsDeleted)
            .OrderBy(message => message.CreatedAt)
            .ToListAsync(cancellationToken);

        var descendants = GetDescendantMessages(root.Id, conversationMessages, userId)
            .Take(20)
            .ToList();
        var branch = new[] { root }.Concat(descendants).ToList();

        Guid? previousPostId = null;
        var postIds = new List<Guid>();
        foreach (var message in branch)
        {
            var post = await postService.CreatePostAsync(
                userId,
                new CreatePostDto
                {
                    Content = message.Content,
                    Type = "Text",
                    ReplyToId = previousPostId
                });
            previousPostId = post.Id;
            postIds.Add(post.Id);
        }

        logger.LogInformation(
            "Published private message branch {MessageId} as {PostCount} feed posts for user {UserId}.",
            messageId,
            postIds.Count,
            userId);

        return Ok(new { post_id = postIds.First(), post_ids = postIds });
    }

    private async Task<Guid> ResolveSenderIdAsync(CancellationToken cancellationToken)
    {
        var claimId = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub")
            ?? User.FindFirstValue("id");
        if (Guid.TryParse(claimId, out var userId) && userId != Guid.Empty)
        {
            var exists = await db.Users
                .AsNoTracking()
                .AnyAsync(user => user.Id == userId, cancellationToken);
            if (exists)
            {
                return userId;
            }
        }

        var email = (User.FindFirstValue(ClaimTypes.Email) ?? User.FindFirstValue("email"))?.Trim();
        if (!string.IsNullOrWhiteSpace(email))
        {
            var normalizedEmail = email.ToLower();
            var emailUserId = await db.Users
                .AsNoTracking()
                .Where(user => user.Email.ToLower() == normalizedEmail)
                .Select(user => (Guid?)user.Id)
                .FirstOrDefaultAsync(cancellationToken);
            if (emailUserId.HasValue)
            {
                return emailUserId.Value;
            }
        }

        return Guid.Empty;
    }

    private static IEnumerable<Message> GetDescendantMessages(
        Guid parentId,
        IReadOnlyCollection<Message> messages,
        Guid authorId)
    {
        var directReplies = messages
            .Where(message => message.ReplyToId == parentId);
        foreach (var reply in directReplies)
        {
            if (reply.SenderId != authorId)
            {
                continue;
            }

            yield return reply;
            foreach (var descendant in GetDescendantMessages(reply.Id, messages, authorId))
            {
                yield return descendant;
            }
        }
    }

    private static object MapMessage(Message message) => new
    {
        id = message.Id,
        conversation_id = message.ConversationId,
        content = message.Content,
        created_by_id = message.SenderId,
        created_date = message.CreatedAt,
        updated_at = message.UpdatedAt,
        parent_message_id = message.ReplyToId
    };
}

public sealed class SendDirectMessageRequest
{
    public Guid? ConversationId { get; set; }
    public Guid? RecipientId { get; set; }
    public string? RecipientEmail { get; set; }
    public string? Content { get; set; }
    public Guid? ParentMessageId { get; set; }
}
