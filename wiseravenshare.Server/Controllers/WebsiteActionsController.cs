using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Wiseravenshare.Server.Entities.Karaoke;
using Wiseravenshare.Server.Hubs;
using Wiseravenshare.Server.Infrastructure.Data;
using Wiseravenshare.Server.Services;
using Wiseravenshare.Server.Shared;

namespace Wiseravenshare.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/actions")]
public sealed class WebsiteActionsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly LiveStreamStateStore _liveStreamStateStore;
    private readonly IHubContext<NotificationHub> _notificationHub;
    private readonly IHubContext<GoLiveHub> _goLiveHub;
    private readonly IHubContext<LiveChatHub> _liveChatHub;

    public WebsiteActionsController(
        AppDbContext db,
        LiveStreamStateStore liveStreamStateStore,
        IHubContext<NotificationHub> notificationHub,
        IHubContext<GoLiveHub> goLiveHub,
        IHubContext<LiveChatHub> liveChatHub)
    {
        _db = db;
        _liveStreamStateStore = liveStreamStateStore;
        _notificationHub = notificationHub;
        _goLiveHub = goLiveHub;
        _liveChatHub = liveChatHub;
    }

    [HttpPost("karaoke/search_karaoke_track")]
    public async Task<IActionResult> SearchKaraokeTrack(
        [FromBody] SearchKaraokeTrackRequest request,
        CancellationToken cancellationToken)
    {
        var query = (request.Query ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(query))
        {
            return BadRequest(new { message = "query is required." });
        }

        var userId = User.GetUserId();
        var limit = Math.Clamp(request.Limit ?? 10, 1, 50);
        var like = $"%{query}%";

        var tracks = await _db.KaraokeTracks
            .AsNoTracking()
            .Where(x =>
                !x.IsDeleted &&
                x.Status == KaraokeTrackStatus.Ready &&
                x.IsPublic &&
                (EF.Functions.ILike(x.Title, like) || EF.Functions.ILike(x.Artist, like)))
            .OrderByDescending(x => x.PlayCount)
            .ThenBy(x => x.Title)
            .Take(limit)
            .Select(x => new SearchResultItem
            {
                Kind = "track",
                Id = x.Id,
                Title = x.Title,
                Artist = x.Artist,
                InstrumentalUrl = x.InstrumentalUrl
            })
            .ToListAsync(cancellationToken);

        var remaining = Math.Max(0, limit - tracks.Count);
        var songs = remaining > 0
            ? await _db.KaraokeSongFiles
                .AsNoTracking()
                .Where(x =>
                    !x.IsDeleted &&
                    (x.UploadedByUserId == userId || x.IsPublic) &&
                    (EF.Functions.ILike(x.Title, like) || EF.Functions.ILike(x.Artist ?? string.Empty, like)))
                .OrderByDescending(x => x.PlayCount)
                .ThenByDescending(x => x.CreatedAt)
                .Take(remaining)
                .Select(x => new SearchResultItem
                {
                    Kind = "song",
                    Id = x.Id,
                    Title = x.Title,
                    Artist = x.Artist,
                    StreamUrl = $"/api/karaoke/songs/{x.Id}/stream"
                })
                .ToListAsync(cancellationToken)
            : new List<SearchResultItem>();

        return Ok(new
        {
            query,
            results = tracks.Concat(songs).ToList()
        });
    }

    [HttpPost("karaoke/add_to_queue")]
    public async Task<IActionResult> AddToQueue(
        [FromBody] AddToQueueRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        if (request.SongId == Guid.Empty)
        {
            return BadRequest(new { message = "song_id is required." });
        }

        var exists = await _db.KaraokeTracks.AsNoTracking().AnyAsync(
            x => x.Id == request.SongId && !x.IsDeleted && x.IsPublic,
            cancellationToken);

        if (!exists)
        {
            exists = await _db.KaraokeSongFiles.AsNoTracking().AnyAsync(
                x => x.Id == request.SongId && !x.IsDeleted && (x.UploadedByUserId == userId || x.IsPublic),
                cancellationToken);
        }

        if (!exists)
        {
            return NotFound(new { message = "song_id was not found." });
        }

        await PublishUserActionAsync(userId, "karaoke.queue_song", new
        {
            song_id = request.SongId,
            request.SessionId
        });

        return Ok(new { queued = true, song_id = request.SongId });
    }

    [HttpPost("karaoke/play_pause_track")]
    public async Task<IActionResult> PlayPauseTrack([FromBody] PlayPauseTrackRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        await PublishUserActionAsync(userId, "karaoke.play_pause_track", new
        {
            request.IsPaused,
            request.SessionId
        });

        return Ok(new { paused = request.IsPaused });
    }

    [HttpPost("karaoke/adjust_pitch")]
    public async Task<IActionResult> AdjustPitch([FromBody] AdjustPitchRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        if (request.Semitones is < -12 or > 12)
        {
            return BadRequest(new { message = "semitones must be between -12 and 12." });
        }

        await PublishUserActionAsync(userId, "karaoke.adjust_pitch", new
        {
            request.Semitones,
            request.SessionId
        });

        return Ok(new { applied = true, semitones = request.Semitones });
    }

    [HttpPost("karaoke/transcribe_and_play_instrumental")]
    [HttpPost("karaoke/transcribe-instrumental")]
    public async Task<IActionResult> TranscribeAndPlayInstrumental(
        [FromBody] KaraokeTranscribeAndPlayRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var sessionId = string.IsNullOrWhiteSpace(request.SessionId) ? "default" : request.SessionId.Trim();
        var resolvedAudioUrl = (request.AudioUrl ?? string.Empty).Trim();
        var resolvedInstrumentalUrl = (request.InstrumentalUrl ?? string.Empty).Trim();
        var resolvedTrackTitle = (request.TrackTitle ?? string.Empty).Trim();
        var resolvedArtistName = (request.ArtistName ?? string.Empty).Trim();

        if (string.IsNullOrWhiteSpace(resolvedAudioUrl) && request.TrackId != Guid.Empty)
        {
            var publicTrack = await _db.KaraokeTracks
                .AsNoTracking()
                .Where(x => x.Id == request.TrackId && !x.IsDeleted && x.IsPublic)
                .Select(x => new { x.Title, x.Artist, x.InstrumentalUrl })
                .FirstOrDefaultAsync(cancellationToken);

            if (publicTrack is not null)
            {
                resolvedAudioUrl = publicTrack.InstrumentalUrl ?? string.Empty;
                resolvedInstrumentalUrl = publicTrack.InstrumentalUrl ?? resolvedAudioUrl;
                resolvedTrackTitle = string.IsNullOrWhiteSpace(resolvedTrackTitle) ? publicTrack.Title : resolvedTrackTitle;
                resolvedArtistName = string.IsNullOrWhiteSpace(resolvedArtistName) ? publicTrack.Artist ?? string.Empty : resolvedArtistName;
            }
            else
            {
                var ownedSong = await _db.KaraokeSongFiles
                    .AsNoTracking()
                    .Where(x => x.Id == request.TrackId && !x.IsDeleted && (x.UploadedByUserId == userId || x.IsPublic))
                    .Select(x => new { x.Title, x.Artist })
                    .FirstOrDefaultAsync(cancellationToken);

                if (ownedSong is not null)
                {
                    resolvedAudioUrl = $"/api/karaoke/songs/{request.TrackId}/stream";
                    resolvedInstrumentalUrl = resolvedAudioUrl;
                    resolvedTrackTitle = string.IsNullOrWhiteSpace(resolvedTrackTitle) ? ownedSong.Title : resolvedTrackTitle;
                    resolvedArtistName = string.IsNullOrWhiteSpace(resolvedArtistName) ? ownedSong.Artist ?? string.Empty : resolvedArtistName;
                }
            }
        }

        if (string.IsNullOrWhiteSpace(resolvedAudioUrl))
        {
            return BadRequest(new { message = "audio_url or track_id is required." });
        }

        var trackIdPayload = request.TrackId == Guid.Empty ? (Guid?)null : request.TrackId;

        var transcriptionPayload = new
        {
            session_id = sessionId,
            track_id = trackIdPayload,
            track_title = resolvedTrackTitle,
            artist_name = resolvedArtistName,
            audio_url = resolvedAudioUrl
        };

        var playbackPayload = new
        {
            session_id = sessionId,
            track_id = trackIdPayload,
            track_title = resolvedTrackTitle,
            artist_name = resolvedArtistName,
            instrumental_url = string.IsNullOrWhiteSpace(resolvedInstrumentalUrl) ? resolvedAudioUrl : resolvedInstrumentalUrl,
            beginAfter = "transcription_ready"
        };

        await PublishUserActionAsync(userId, "karaoke.transcribe_lyrics", transcriptionPayload);
        await PublishUserActionAsync(userId, "karaoke.play_instrumental", playbackPayload);

        return Ok(new
        {
            queued = true,
            session_id = sessionId,
            emitted = new object[]
            {
                new { action = "karaoke.transcribe_lyrics", payload = transcriptionPayload },
                new { action = "karaoke.play_instrumental", payload = playbackPayload }
            }
        });
    }

    [HttpGet("podcast/member_roles")]
    public IActionResult GetPodcastMemberRoles()
    {
        var roles = new[]
        {
            new { value = "creator", label = "Creator" },
            new { value = "host", label = "Host" },
            new { value = "co_host", label = "Co-Host" },
            new { value = "producer", label = "Producer" },
            new { value = "director", label = "Director" },
            new { value = "script_writer", label = "Script Writer" },
            new { value = "writer_with_ai_help", label = "Writer with AI Help" },
            new { value = "camera", label = "Camera Operator" },
            new { value = "audio", label = "Audio Engineer" },
            new { value = "editor", label = "Editor" },
            new { value = "researcher", label = "Researcher" },
            new { value = "guest", label = "Guest" }
        };

        return Ok(new { roles });
    }

    [HttpPost("podcast/add_member")]
    public async Task<IActionResult> AddPodcastMember([FromBody] PodcastAddMemberRequest request, CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var podcastId = (request.PodcastId ?? string.Empty).Trim();
        var identifier = (request.Identifier ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(podcastId) || string.IsNullOrWhiteSpace(identifier))
        {
            return BadRequest(new { message = "podcast_id and identifier are required." });
        }

        var role = string.IsNullOrWhiteSpace(request.Role) ? "guest" : request.Role.Trim().ToLowerInvariant();
        var now = DateTime.UtcNow;

        var existing = await _db.PodcastMembers
            .FirstOrDefaultAsync(x => x.PodcastId == podcastId && x.Identifier == identifier, cancellationToken);

        if (existing is null)
        {
            existing = new Wiseravenshare.Server.Entities.PodcastMember
            {
                PodcastId = podcastId,
                Identifier = identifier,
                AddedByUserId = userId,
                CreatedAtUtc = now
            };
            _db.PodcastMembers.Add(existing);
        }

        existing.DisplayName = string.IsNullOrWhiteSpace(request.DisplayName) ? identifier : request.DisplayName.Trim();
        existing.Role = role;
        existing.Responsibility = string.IsNullOrWhiteSpace(request.Responsibility) ? null : request.Responsibility.Trim();
        existing.Device = string.IsNullOrWhiteSpace(request.Device) ? null : request.Device.Trim();
        existing.UpdatedAtUtc = now;

        await _db.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            member_id = existing.Id,
            podcast_id = existing.PodcastId,
            identifier = existing.Identifier,
            role = existing.Role,
            responsibility = existing.Responsibility,
            device = existing.Device
        });
    }

    [HttpPost("podcast/writer_ai/start")]
    public async Task<IActionResult> StartWriterAiSession([FromBody] PodcastWriterAiStartRequest request, CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var podcastId = (request.PodcastId ?? string.Empty).Trim();
        var writerIdentifier = (request.WriterIdentifier ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(podcastId) || string.IsNullOrWhiteSpace(writerIdentifier))
        {
            return BadRequest(new { message = "podcast_id and writer_identifier are required." });
        }

        var questions = BuildWriterAiQuestions(request.ContextHint);
        var now = DateTime.UtcNow;
        var session = new Wiseravenshare.Server.Entities.PodcastWriterAiSession
        {
            PodcastId = podcastId,
            WriterIdentifier = writerIdentifier,
            Status = "awaiting_answers",
            QuestionsJson = JsonSerializer.Serialize(questions),
            AnswersJson = "[]",
            CreatedByUserId = userId,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };

        _db.PodcastWriterAiSessions.Add(session);
        await _db.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            session_id = session.Id,
            podcast_id = podcastId,
            writer_identifier = writerIdentifier,
            status = session.Status,
            questions
        });
    }

    [HttpPost("podcast/writer_ai/submit_answers")]
    public async Task<IActionResult> SubmitWriterAiAnswers([FromBody] PodcastWriterAiSubmitAnswersRequest request, CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        if (request.SessionId == Guid.Empty)
        {
            return BadRequest(new { message = "session_id is required." });
        }

        var session = await _db.PodcastWriterAiSessions.FirstOrDefaultAsync(x => x.Id == request.SessionId, cancellationToken);
        if (session is null)
        {
            return NotFound(new { message = "writer_ai session was not found." });
        }

        var answers = (request.Answers ?? [])
            .Select(x => (x ?? string.Empty).Trim())
            .Where(x => !string.IsNullOrWhiteSpace(x))
            .ToList();

        if (answers.Count == 0)
        {
            return BadRequest(new { message = "answers are required." });
        }

        session.AnswersJson = JsonSerializer.Serialize(answers);
        session.UpdatedAtUtc = DateTime.UtcNow;

        var canDraft = answers.Count >= 3;
        if (canDraft)
        {
            var draft = BuildDraftScriptFromAnswers(answers);
            session.DraftScript = draft;
            session.Status = "draft_ready";
        }
        else
        {
            session.Status = "awaiting_answers";
        }

        await _db.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            session_id = session.Id,
            status = session.Status,
            answer_count = answers.Count,
            draft_script = canDraft ? session.DraftScript : null
        });
    }

    [HttpPost("podcast/writer_ai/approve_script")]
    public async Task<IActionResult> ApproveWriterAiScript([FromBody] PodcastWriterAiApproveScriptRequest request, CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        if (request.SessionId == Guid.Empty)
        {
            return BadRequest(new { message = "session_id is required." });
        }

        var session = await _db.PodcastWriterAiSessions.FirstOrDefaultAsync(x => x.Id == request.SessionId, cancellationToken);
        if (session is null)
        {
            return NotFound(new { message = "writer_ai session was not found." });
        }

        var approvedScript = string.IsNullOrWhiteSpace(request.ApprovedScript)
            ? session.DraftScript
            : request.ApprovedScript.Trim();
        if (string.IsNullOrWhiteSpace(approvedScript))
        {
            return BadRequest(new { message = "No script is available to approve." });
        }

        var now = DateTime.UtcNow;
        session.ApprovedScript = approvedScript;
        session.Status = "approved";
        session.SendToHostImmediately = request.SendToHostImmediately;
        session.DispatchIntervalMinutes = request.DispatchIntervalMinutes is > 0 ? request.DispatchIntervalMinutes : null;
        session.NextDispatchAtUtc = session.DispatchIntervalMinutes.HasValue
            ? now.AddMinutes(session.DispatchIntervalMinutes.Value)
            : null;
        session.UpdatedAtUtc = now;

        await _db.SaveChangesAsync(cancellationToken);

        if (request.SendToHostImmediately)
        {
            await PublishUserActionAsync(userId, "podcast.writer_ai.host_script_ready", new
            {
                session_id = session.Id,
                podcast_id = session.PodcastId,
                writer_identifier = session.WriterIdentifier,
                script = session.ApprovedScript
            });
            session.LastDispatchedAtUtc = now;
            await _db.SaveChangesAsync(cancellationToken);
        }

        return Ok(new
        {
            session_id = session.Id,
            status = session.Status,
            dispatched_now = request.SendToHostImmediately,
            next_dispatch_at_utc = session.NextDispatchAtUtc
        });
    }

    [HttpPost("podcast/writer_ai/dispatch_due")]
    public async Task<IActionResult> DispatchDueWriterAiScripts(CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var now = DateTime.UtcNow;
        var dueSessions = await _db.PodcastWriterAiSessions
            .Where(x =>
                x.Status == "approved"
                && x.NextDispatchAtUtc != null
                && x.NextDispatchAtUtc <= now
                && !string.IsNullOrWhiteSpace(x.ApprovedScript))
            .OrderBy(x => x.NextDispatchAtUtc)
            .Take(100)
            .ToListAsync(cancellationToken);

        foreach (var session in dueSessions)
        {
            await PublishUserActionAsync(userId, "podcast.writer_ai.host_script_ready", new
            {
                session_id = session.Id,
                podcast_id = session.PodcastId,
                writer_identifier = session.WriterIdentifier,
                script = session.ApprovedScript,
                dispatch_type = "scheduled"
            });

            session.LastDispatchedAtUtc = now;
            session.NextDispatchAtUtc = session.DispatchIntervalMinutes.HasValue
                ? now.AddMinutes(session.DispatchIntervalMinutes.Value)
                : null;
            session.UpdatedAtUtc = now;
        }

        if (dueSessions.Count > 0)
        {
            await _db.SaveChangesAsync(cancellationToken);
        }

        return Ok(new { dispatched = dueSessions.Count });
    }

    [HttpPost("podcast/start_recording")]
    public async Task<IActionResult> StartRecording([FromBody] StartRecordingRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        await PublishUserActionAsync(userId, "podcast.start_recording", new
        {
            request.SessionId,
            request.TeamId
        });

        return Ok(new { started = true, request.SessionId });
    }

    [HttpPost("podcast/stop_recording")]
    public async Task<IActionResult> StopRecording([FromBody] StopRecordingRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        await PublishUserActionAsync(userId, "podcast.stop_recording", new
        {
            request.SessionId
        });

        return Ok(new { stopped = true, request.SessionId });
    }

    [HttpPost("podcast/insert_chapter_marker")]
    public async Task<IActionResult> InsertChapterMarker([FromBody] InsertChapterMarkerRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var title = (request.Title ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(title))
        {
            return BadRequest(new { message = "title is required." });
        }

        await PublishUserActionAsync(userId, "podcast.insert_chapter_marker", new
        {
            request.SessionId,
            title,
            request.TimestampSeconds
        });

        return Ok(new { created = true, title });
    }

    [HttpPost("podcast/play_episode")]
    public async Task<IActionResult> PlayEpisode(
        [FromBody] PlayEpisodeRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        if (request.EpisodeId == Guid.Empty)
        {
            return BadRequest(new { message = "episode_id is required." });
        }

        var episode = await _db.RadioStationEpisodes
            .AsNoTracking()
            .Where(x => x.Id == request.EpisodeId && !x.IsDeleted && x.IsPublished)
            .Select(x => new { x.Id, x.Title, x.AudioUrl })
            .FirstOrDefaultAsync(cancellationToken);

        if (episode is null)
        {
            return NotFound(new { message = "episode_id was not found." });
        }

        await PublishUserActionAsync(userId, "podcast.play_episode", new
        {
            episode_id = episode.Id,
            episode_title = episode.Title,
            audio_url = episode.AudioUrl
        });

        return Ok(new { playing = true, episode_id = episode.Id, episode_title = episode.Title });
    }

    [HttpPost("live/toggle_live_stream")]
    public IActionResult ToggleLiveStream([FromBody] ToggleLiveStreamRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.StreamId))
        {
            return BadRequest(new { message = "stream_id is required." });
        }

        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var streamId = request.StreamId.Trim();
        if (request.Status)
        {
            if (_liveStreamStateStore.TryGet(streamId, out var existingStream)
                && !(Guid.TryParse(existingStream.created_by_id, out var ownerId) && ownerId == userId))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Not your stream." });
            }

            var now = DateTime.UtcNow;
            var stream = _liveStreamStateStore.Update(streamId, s =>
            {
                s.status = "live";
                s.ended_at = null;
                s.deleted_at = null;
                s.started_at ??= now;
                if (!string.IsNullOrWhiteSpace(request.Title))
                {
                    s.title = request.Title.Trim();
                }
            });

            if (stream is null)
            {
                _liveStreamStateStore.Create(new LiveStreamState
                {
                    id = streamId,
                    created_by_id = userId.ToString(),
                    streamer_id = userId.ToString(),
                    title = string.IsNullOrWhiteSpace(request.Title) ? "Untitled live" : request.Title.Trim(),
                    status = "live",
                    started_at = now,
                    created_date = now,
                    updated_date = now
                });
            }
        }
        else
        {
            if (!CanControlStream(streamId, userId))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Not your stream." });
            }

            var stream = _liveStreamStateStore.Update(streamId, s =>
            {
                s.status = "ended";
                s.ended_at ??= DateTime.UtcNow;
                if (!s.kept_permanently)
                {
                    s.expires_at = s.ended_at.Value.AddHours(24);
                }
            });

            if (stream is null)
            {
                return NotFound(new { message = "stream_id was not found." });
            }
        }

        return Ok(new { stream_id = streamId, status = request.Status ? "live" : "ended" });
    }

    [HttpPost("live/switch_scene")]
    public async Task<IActionResult> SwitchScene([FromBody] SwitchSceneRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var streamId = (request.StreamId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(streamId))
        {
            return BadRequest(new { message = "stream_id is required." });
        }

        if (!CanControlStream(streamId, userId))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Not your stream." });
        }

        var sceneName = (request.SceneName ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(sceneName))
        {
            return BadRequest(new { message = "scene_name is required." });
        }

        await _goLiveHub.Clients.Group(BuildGoLiveGroup(streamId)).SendAsync("SwitchSceneCommand", new
        {
            stream_id = streamId,
            scene_name = sceneName
        });

        return Ok(new { switched = true, stream_id = streamId, scene_name = sceneName });
    }

    [HttpPost("live/mute_mic")]
    public async Task<IActionResult> MuteMic([FromBody] MuteMicRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var streamId = (request.StreamId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(streamId))
        {
            return BadRequest(new { message = "stream_id is required." });
        }

        if (!CanControlStream(streamId, userId))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Not your stream." });
        }

        await _goLiveHub.Clients.Group(BuildGoLiveGroup(streamId)).SendAsync("MuteMicCommand", new
        {
            stream_id = streamId,
            muted = request.Muted
        });

        return Ok(new { stream_id = streamId, muted = request.Muted });
    }

    [HttpPost("live/pin_chat_message")]
    public async Task<IActionResult> PinChatMessage([FromBody] PinChatMessageRequest request)
    {
        var userId = User.GetUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var streamId = (request.StreamId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(streamId))
        {
            return BadRequest(new { message = "stream_id is required." });
        }

        if (!CanControlStream(streamId, userId))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Not your stream." });
        }

        var messageId = (request.MessageId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(messageId))
        {
            return BadRequest(new { message = "message_id is required." });
        }

        await _liveChatHub.Clients.Group(BuildLiveChatGroup(streamId)).SendAsync("PinChatMessageCommand", new
        {
            stream_id = streamId,
            message_id = messageId
        });

        return Ok(new { pinned = true, stream_id = streamId, message_id = messageId });
    }

    private Task PublishUserActionAsync(Guid userId, string action, object payload)
    {
        var group = NotificationHub.BuildUserGroup(userId.ToString());
        return _notificationHub.Clients.Group(group).SendAsync("WebsiteAction", new
        {
            action,
            payload
        });
    }

    private static string BuildGoLiveGroup(string streamId) => $"golive:{streamId.Trim().ToUpperInvariant()}";

    private static string BuildLiveChatGroup(string streamId) => $"livechat:{streamId.Trim().ToUpperInvariant()}";

    private bool CanControlStream(string streamId, Guid userId)
    {
        if (!_liveStreamStateStore.TryGet(streamId, out var stream))
        {
            return false;
        }

        return Guid.TryParse(stream.created_by_id, out var ownerId) && ownerId == userId;
    }

    public sealed class SearchKaraokeTrackRequest
    {
        public string? Query { get; set; }
        public int? Limit { get; set; }
    }

    public sealed class SearchResultItem
    {
        public string Kind { get; set; } = string.Empty;
        public Guid Id { get; set; }
        public string Title { get; set; } = string.Empty;
        public string? Artist { get; set; }
        public string? InstrumentalUrl { get; set; }
        public string? StreamUrl { get; set; }
    }

    public sealed class AddToQueueRequest
    {
        public Guid SongId { get; set; }
        public string? SessionId { get; set; }
    }

    public sealed class PlayPauseTrackRequest
    {
        public bool IsPaused { get; set; }
        public string? SessionId { get; set; }
    }

    public sealed class AdjustPitchRequest
    {
        public int Semitones { get; set; }
        public string? SessionId { get; set; }
    }

    public sealed class KaraokeTranscribeAndPlayRequest
    {
        public Guid TrackId { get; set; }
        public string? SessionId { get; set; }
        public string? AudioUrl { get; set; }
        public string? InstrumentalUrl { get; set; }
        public string? TrackTitle { get; set; }
        public string? ArtistName { get; set; }
    }

    public sealed class PodcastAddMemberRequest
    {
        public string? PodcastId { get; set; }
        public string? Identifier { get; set; }
        public string? DisplayName { get; set; }
        public string? Role { get; set; }
        public string? Responsibility { get; set; }
        public string? Device { get; set; }
    }

    public sealed class PodcastWriterAiStartRequest
    {
        public string? PodcastId { get; set; }
        public string? WriterIdentifier { get; set; }
        public string? ContextHint { get; set; }
    }

    public sealed class PodcastWriterAiSubmitAnswersRequest
    {
        public Guid SessionId { get; set; }
        public List<string>? Answers { get; set; }
    }

    public sealed class PodcastWriterAiApproveScriptRequest
    {
        public Guid SessionId { get; set; }
        public string? ApprovedScript { get; set; }
        public bool SendToHostImmediately { get; set; }
        public int? DispatchIntervalMinutes { get; set; }
    }

    public sealed class StartRecordingRequest
    {
        public string? SessionId { get; set; }
        public string? TeamId { get; set; }
    }

    public sealed class StopRecordingRequest
    {
        public string? SessionId { get; set; }
    }

    public sealed class InsertChapterMarkerRequest
    {
        public string? SessionId { get; set; }
        public string? Title { get; set; }
        public int? TimestampSeconds { get; set; }
    }

    public sealed class PlayEpisodeRequest
    {
        public Guid EpisodeId { get; set; }
    }

    public sealed class ToggleLiveStreamRequest
    {
        public string? StreamId { get; set; }
        public bool Status { get; set; }
        public string? Title { get; set; }
    }

    public sealed class SwitchSceneRequest
    {
        public string? StreamId { get; set; }
        public string? SceneName { get; set; }
    }

    public sealed class MuteMicRequest
    {
        public string? StreamId { get; set; }
        public bool Muted { get; set; }
    }

    public sealed class PinChatMessageRequest
    {
        public string? StreamId { get; set; }
        public string? MessageId { get; set; }
    }

    private static List<string> BuildWriterAiQuestions(string? contextHint)
    {
        var context = string.IsNullOrWhiteSpace(contextHint) ? "this episode" : contextHint.Trim();
        return new List<string>
        {
            $"What is the central story arc for {context}?",
            "Who is the core audience and what should they feel by the end?",
            "What are the 3 strongest talking points to cover in order?",
            "Which call-to-action should the host deliver before the outro?",
            "Are there tone or wording constraints to keep in the script?"
        };
    }

    private static string BuildDraftScriptFromAnswers(IReadOnlyList<string> answers)
    {
        var lines = new List<string>
        {
            "Opening Hook",
            answers.Count > 0 ? answers[0] : "Introduce the episode topic in one compelling line.",
            "",
            "Main Segment",
            answers.Count > 1 ? answers[1] : "Cover the primary audience problem and key context.",
            answers.Count > 2 ? answers[2] : "Deliver core points with practical examples.",
            "",
            "Closing & Call to Action",
            answers.Count > 3 ? answers[3] : "Summarize key takeaways and invite listeners to engage.",
            answers.Count > 4 ? answers[4] : "Close with a concise outro."
        };

        return string.Join('\n', lines.Where(x => !string.IsNullOrWhiteSpace(x)));
    }
}
