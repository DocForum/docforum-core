Phase 6: `GET /notifications/stream` replays missed notifications when a client
reconnects with `Last-Event-ID`
([issue #448](https://github.com/DocForum/docforum-core/issues/448)). When the
id belongs to the caller, their notifications created after it are sent oldest
first (one keyset query on the existing `(userId, createdAt, id)` index, ids
and types only) before live events. More than 100 missed notifications send a
single `resync` event instead. An unknown or foreign id is treated as no
header. Live events that arrive during replay are buffered and deduplicated by
notification id.
