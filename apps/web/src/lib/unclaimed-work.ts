/*
  The guest retention promise, in one place, so the cleanup cron
  (convex/model/cleanup.ts DEFAULT_RETENTION_DAYS) and every line of copy a
  guest reads agree on it.
*/
export const UNCLAIMED_RETENTION_DAYS = 7;

/*
  Below this many days left, the save prompt switches from the steady
  "kept for 7 days" line to a warning.
*/
export const EXPIRY_WARNING_DAYS = 3;

export function getExpiredTitle(noun: "canvas" | "flow"): string {
  return `This ${noun} wasn't claimed in time`;
}

export const EXPIRED_DESCRIPTION =
  "Work made without an account is kept for 7 days after its last edit. Save your work next time to keep it for good.";

export const RETENTION_LINE = "Kept 7 days after your last edit";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/*
  Whole days until the cron may sweep work last edited at `updatedAtMs`,
  rounded up so a guest never sees "0 days" while the work still exists.
*/
export function getDaysLeft(updatedAtMs: number, nowMs: number): number {
  const remainingMs = updatedAtMs + UNCLAIMED_RETENTION_DAYS * MS_PER_DAY - nowMs;
  return Math.max(Math.ceil(remainingMs / MS_PER_DAY), 1);
}

/*
  The warning line, or null while there is still plenty of time.
*/
export function getExpiryWarning(updatedAtMs: number, nowMs: number): string | null {
  const daysLeft = getDaysLeft(updatedAtMs, nowMs);
  if (daysLeft > EXPIRY_WARNING_DAYS) {
    return null;
  }
  return daysLeft === 1 ? "Expires in 1 day" : `Expires in ${daysLeft} days`;
}
