// Whether the generated OpenAPI contract is served at GET /openapi.json.
// Off by default in production; on everywhere else. Has nothing to do with
// notifications — kept in its own section per AGENTS.md (one file per section).
const bool = (value: string | undefined, fallback: boolean) =>
  value === undefined ? fallback : value.toLowerCase() === 'true';

export const openapi = {
  expose: bool(process.env.EXPOSE_OPENAPI, process.env.NODE_ENV !== 'production'),
} as const;
