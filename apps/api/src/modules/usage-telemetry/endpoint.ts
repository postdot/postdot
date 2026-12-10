/**
 * Build-time ingest endpoint for the weekly usage pulse (SPEC-024).
 *
 * Empty on purpose: the project ingest service does not exist yet, so released
 * builds send nothing. Set this constant in a release build once the owner
 * deploys the reference ingest (`tools/usage-ingest`). The environment override
 * `POSTDOT_TELEMETRY_ENDPOINT` wins over this value for testing, and an empty
 * override disables sending for that process.
 */
export const builtInUsageTelemetryEndpoint = ''
