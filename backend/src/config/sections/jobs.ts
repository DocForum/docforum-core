// Scheduler intervals for jobs moved out of src/server.ts (issue #453).
// Defaults match the previous behaviour: both timers ran hourly.
// RETENTION_PRUNE_INTERVAL_SECONDS falls back to the old
// LOGIN_THROTTLE_PRUNE_INTERVAL_SECONDS for one release so existing
// deployments keep their configured interval without changing behaviour.
const retentionPruneIntervalSeconds = Number(
  process.env.RETENTION_PRUNE_INTERVAL_SECONDS ??
    process.env.LOGIN_THROTTLE_PRUNE_INTERVAL_SECONDS ??
    60 * 60,
);
const labOrderExpirySweepIntervalSeconds = Number(
  process.env.LAB_ORDER_EXPIRY_SWEEP_INTERVAL_SECONDS ?? 60 * 60,
);

function positiveInt(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const jobs = {
  retentionPruneIntervalSeconds: positiveInt(retentionPruneIntervalSeconds, 3600),
  labOrderExpirySweepIntervalSeconds: positiveInt(labOrderExpirySweepIntervalSeconds, 3600),
} as const;
