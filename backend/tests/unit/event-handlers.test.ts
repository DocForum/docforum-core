import { describe, expect, it } from 'vitest';
import { eventPayloadSchemas, getHandler } from '../../src/events';
import { registerDomainEventHandlers } from '../../src/events/handlers';

describe('domain event handlers', () => {
  it('registers a handler for every event payload schema', () => {
    // Issue #446: an event type without a handler is dead-lettered as NO_HANDLER.
    // `order.expiry_reminder` is a documented hook point with no handler yet (issue #543).
    const documentedWithoutHandler = new Set(['order.expiry_reminder']);
    const unregister = registerDomainEventHandlers();
    try {
      for (const type of Object.keys(eventPayloadSchemas)) {
        if (documentedWithoutHandler.has(type)) continue;
        expect(getHandler(type), `no handler registered for ${type}`).toBeTypeOf('function');
      }
    } finally {
      unregister();
    }
  });
});
