/**
 * Server-side kill switch for NEW token launch preparation.
 * Off by default. Does NOT block confirm, status, or recovery for already-signed launches.
 */
export function isLaunchpadEnabled(): boolean {
  return process.env.LAUNCHPAD_ENABLED?.trim().toLowerCase() === "true";
}
