// Process shutdown state (Phase 9, issue #546). `server.ts` sets this on
// SIGTERM/SIGINT so readiness can report `draining` (503) while the process
// stops accepting new traffic. Kept in its own module so readiness and the
// server share one flag without a circular import.
let shuttingDown = false;

export function beginShutdown(): void {
  shuttingDown = true;
}

export function isShuttingDown(): boolean {
  return shuttingDown;
}

/** Test-only helper: resets the flag between cases. */
export function resetShutdownStateForTests(): void {
  shuttingDown = false;
}
