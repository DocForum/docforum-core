// Issue #454: one structured completion line per HTTP request.
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { requestLog } from '../../src/middleware/request-log';

function setup(overrides: Partial<Request> = {}, elapsedMs = 25) {
  const log = { info: vi.fn(), warn: vi.fn() };
  const req = {
    method: 'GET',
    path: '/patients/search',
    baseUrl: '/patients',
    route: { path: '/search' },
    user: { id: 'user-1', role: 'patient' },
    log,
    ...overrides,
  } as unknown as Request;
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    getHeader: vi.fn(() => undefined),
  }) as unknown as Response;
  const next = vi.fn();
  const times = [1_000, 1_000 + elapsedMs];

  requestLog({ slowRequestMs: 100, now: () => times.shift() ?? 1_000 })(req, res, next);

  expect(next).toHaveBeenCalledOnce();
  return { log, req, res };
}

describe('requestLog', () => {
  it('logs a normal request once at info with the route template', () => {
    const { log, res } = setup();

    res.emit('finish');
    res.emit('close');

    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledOnce();
    expect(log.info).toHaveBeenCalledWith(
      {
        method: 'GET',
        route: '/patients/search',
        status: 200,
        durationMs: 25,
        userRole: 'patient',
        aborted: false,
      },
      'Request completed',
    );
  });

  it('logs at warn when the duration is above the slow threshold', () => {
    const { log, res } = setup({}, 101);

    res.emit('finish');

    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn.mock.calls[0]?.[0]).toMatchObject({ durationMs: 101, route: '/patients/search' });
  });

  it('logs an aborted request on close', () => {
    const { log, res } = setup({ method: 'POST', baseUrl: '/orders', route: { path: '/:id/cancel' } } as Partial<Request>);

    res.emit('close');

    expect(log.info).toHaveBeenCalledOnce();
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST', route: '/orders/:id/cancel', aborted: true }),
      'Request aborted',
    );
  });

  it('logs unmatched instead of a raw path or query string', () => {
    const { log, res } = setup({
      path: '/calendar/private-token.ics',
      baseUrl: '',
      route: undefined,
      user: undefined,
    } as Partial<Request>);

    res.emit('finish');

    const fields = log.info.mock.calls[0]?.[0];
    expect(fields).toMatchObject({ route: 'unmatched', userRole: null });
    expect(JSON.stringify(fields)).not.toContain('private-token');
  });

  it('skips health probes', () => {
    for (const path of ['/health', '/health/live', '/health/ready']) {
      const { log, res } = setup({ path, baseUrl: '', route: { path } } as Partial<Request>);
      res.emit('finish');
      expect(log.info).not.toHaveBeenCalled();
      expect(log.warn).not.toHaveBeenCalled();
    }
  });

  it('logs a long-lived event stream at info on close, not as slow', () => {
    const { log, res } = setup(
      { path: '/notifications/stream', baseUrl: '/notifications', route: { path: '/stream' } } as Partial<Request>,
      300_000,
    );
    vi.mocked(res.getHeader).mockReturnValue('text/event-stream; charset=utf-8');

    res.emit('close');

    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ route: '/notifications/stream', durationMs: 300_000, aborted: true }),
      'Request aborted',
    );
  });
});
