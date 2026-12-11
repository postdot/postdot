/**
 * Build-time ingest endpoint for the telemetry pulse (SPEC-024).
 *
 * Empty on purpose: the receiver (`services/telemetry`, a Cloudflare Worker
 * the owner deploys at telemetry.postdot.app) is not pointed at by any
 * released build yet, so released builds send nothing. Set this constant to
 * `https://telemetry.postdot.app/v1/pulse` in the first release that enables
 * sending. The environment override `POSTDOT_TELEMETRY_ENDPOINT` wins over
 * this value for testing, and an empty override disables sending for that
 * process.
 */
export const builtInUsageTelemetryEndpoint = ''
