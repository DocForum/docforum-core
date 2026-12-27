---
file: docs/api/README.md
after: "so the client should refetch its inbox; and `token-expired`. `/health/ready`"
---
On server shutdown, open streams receive a final `reconnect` event
(`data: { reason: "server-shutdown" }`) with a per-stream random `retry:`
hint before the response ends, so clients reconnect spread out instead of
all at once.
