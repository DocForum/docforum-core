RateLimit-Reset as whole seconds

## What changed

The `RateLimit-Reset` header is now sent as a whole number of seconds until the
rate limit window resets, instead of an ISO timestamp. This aligns with the IETF
draft specification that defines `RateLimit-Reset` as seconds. The `Retry-After`
header was already in seconds and is unchanged.

The value is `max(1, ceil((resetAt - now) / 1000))` on both allowed and rejected
responses, ensuring it is always at least 1 second.

## Files modified

- `backend/src/modules/rate-limit/services/index.ts` — `RateLimit-Reset` now sends
  whole seconds instead of ISO string on both allowed and rejected responses

## Backwards compatibility

Clients parsing the header as a number will now correctly get the reset delay.
Clients that previously parsed it as an ISO string will receive a number and may
need updating, but the IETF draft specifies the numeric format.
