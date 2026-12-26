// Real-time notification fan-out over Server-Sent Events (Phase 6, issue #97).
//
// This is the in-process part: a hub that holds open streams per user and
// delivers events to them. Cross-instance delivery (issue #330) lives in
// ./fanout.ts: every instance LISTENs on one Postgres channel and feeds the
// events it receives into this hub. Persisted replay from Last-Event-ID
// (issue #448) lives in ./index.ts + the controller.
import { HttpError } from '../../../http-error';

/** Open streams one user may hold at once. Beyond this the stream returns 429. */
export const MAX_STREAMS_PER_USER = 5;

/** Issue #448: most notifications replayed on reconnect before sending `resync`. */
export const SSE_REPLAY_LIMIT = 100;

export interface StreamEvent {
  /** Event id sent in the `id:` field. Clients echo it back as `Last-Event-ID`. */
  id?: string;
  /** Named event, e.g. `notification` or `token-expired`. Omitted means the default `message` event. */
  event?: string;
  data: unknown;
}

/**
 * Encode one event as an SSE frame. Multi-line data is split into several
 * `data:` lines, as the SSE format requires.
 */
export function formatSseEvent(event: StreamEvent): string {
  const lines: string[] = [];
  if (event.id !== undefined) lines.push(`id: ${event.id}`);
  if (event.event !== undefined) lines.push(`event: ${event.event}`);
  for (const line of JSON.stringify(event.data).split('\n')) lines.push(`data: ${line}`);
  return `${lines.join('\n')}\n\n`;
}

/** Retry hint range for clients told to reconnect on shutdown, in
 * milliseconds. Each stream gets its own random value so reconnects are
 * spread out instead of all arriving at once. */
export const SHUTDOWN_RECONNECT_RETRY_MIN_MS = 1_000;
export const SHUTDOWN_RECONNECT_RETRY_MAX_MS = 5_000;

export interface StreamSink {
  write(frame: string): void;
  /** End the stream. The hub calls this after the final reconnect frame. */
  end?(): void;
}

export class NotificationHub {
  private readonly streams = new Map<string, Set<StreamSink>>();

  /**
   * Register a stream for `userId`. Throws 429 when the user is already at
   * the cap. Returns an `unsubscribe` function that the caller must invoke
   * when the connection closes.
   */
  subscribe(userId: string, sink: StreamSink, maxPerUser = MAX_STREAMS_PER_USER): () => void {
    const existing = this.streams.get(userId) ?? new Set<StreamSink>();
    if (existing.size >= maxPerUser) {
      throw new HttpError('STREAM_LIMIT', 'Too many open notification streams. Close one and try again.');
    }
    existing.add(sink);
    this.streams.set(userId, existing);
    return () => {
      const current = this.streams.get(userId);
      if (!current) return;
      current.delete(sink);
      if (current.size === 0) this.streams.delete(userId);
    };
  }

  /** Deliver an event to every open stream for `userId`. Returns how many streams received it. */
  publish(userId: string, event: StreamEvent): number {
    const sinks = this.streams.get(userId);
    if (!sinks) return 0;
    const frame = formatSseEvent(event);
    for (const sink of sinks) sink.write(frame);
    return sinks.size;
  }

  /** Deliver an event to every open stream on this instance (issue #330:
   * the `resync` hint after the fan-out listener reconnects). */
  broadcast(event: StreamEvent): number {
    const frame = formatSseEvent(event);
    let delivered = 0;
    for (const sinks of this.streams.values()) {
      for (const sink of sinks) {
        sink.write(frame);
        delivered += 1;
      }
    }
    return delivered;
  }

  /**
   * Close every open stream with a final `reconnect` frame (issue #545).
   * Each stream gets a small random `retry:` so clients reconnect spread
   * out. Returns how many streams were closed.
   */
  closeAllForShutdown(random: () => number = Math.random): number {
    const sinks = [...this.streams.values()].flatMap((set) => [...set]);
    this.streams.clear();
    const span = SHUTDOWN_RECONNECT_RETRY_MAX_MS - SHUTDOWN_RECONNECT_RETRY_MIN_MS + 1;
    for (const sink of sinks) {
      const retryMs = SHUTDOWN_RECONNECT_RETRY_MIN_MS + Math.floor(random() * span);
      sink.write(reconnectFrame(retryMs));
      sink.end?.();
    }
    return sinks.length;
  }

  /** Open stream count for a user. Used by tests and diagnostics. */
  count(userId: string): number {
    return this.streams.get(userId)?.size ?? 0;
  }
}

export const notificationHub = new NotificationHub();

/** Write a `token-expired` event so the client knows to refresh and reconnect. */
export function tokenExpiredFrame(): string {
  return formatSseEvent({ event: 'token-expired', data: { reason: 'access-token-expired' } });
}

/** Write a `reconnect` event (issue #545) so a client reconnects after a
 * server shutdown, with `retryMs` as its reconnect delay hint. */
export function reconnectFrame(retryMs: number): string {
  return `retry: ${retryMs}\n\n${formatSseEvent({ event: 'reconnect', data: { reason: 'server-shutdown' } })}`;
}

/** Close every open notification stream before the HTTP server closes. */
export function closeAllNotificationStreams(): number {
  return notificationHub.closeAllForShutdown();
}
