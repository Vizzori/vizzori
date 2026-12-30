/**
 * How long a test waits before it takes something for hung. On a shared computer of the CI a command
 * that takes three seconds here can take twenty.
 */
export const PATIENCE_MS = process.env["CI"] === undefined ? 20_000 : 60_000;
