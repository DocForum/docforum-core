// Issue #449: the scheduler around the read-notification prune. The deletes
// themselves run against a real Postgres in
// tests/integration/notifications.test.mts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pruneReadNotifications = vi.hoisted(() => vi.fn<() => Promise<number>>());
vi.mock('../../src/modules/notifications/services', () => ({ pruneReadNotifications }));

import { config } from '../../src/config';
import { startNotificationPruneJob } from '../../src/jobs/notification-prune';
import { logger } from '../../src/logger';

const INTERVAL_MS = config.notificationRetention.intervalSeconds * 1000;

describe('notification prune job', () => {
  let stop: () => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    pruneReadNotifications.mockReset().mockResolvedValue(0);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sweeps at startup and on the interval, and not after it is stopped', async () => {
    stop = startNotificationPruneJob();
    expect(pruneReadNotifications).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(pruneReadNotifications).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(pruneReadNotifications).toHaveBeenCalledTimes(2);
  });

  it('logs a failed batch by error type only and tries again on the next tick', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    pruneReadNotifications.mockRejectedValueOnce(new TypeError('violates foreign key: patient@example.com'));

    stop = startNotificationPruneJob();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledExactlyOnceWith('[jobs] notification prune failed: TypeError');

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(pruneReadNotifications).toHaveBeenCalledTimes(2);
  });

  it('does not start a second sweep while one is still running', async () => {
    let finish: (removed: number) => void = () => {};
    pruneReadNotifications.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));

    stop = startNotificationPruneJob();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2);
    expect(pruneReadNotifications).toHaveBeenCalledTimes(1);

    finish(0);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(pruneReadNotifications).toHaveBeenCalledTimes(2);
  });
});
