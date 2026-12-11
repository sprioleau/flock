import type { CreditBalance } from "./use-flock-auth";

/*
  The daily AI allowance in words: what is counted, how many are left and
  when it fills back up. "200 of 200 left" said none of that.
*/
export function formatAllowanceTitle(credits: Pick<CreditBalance, "remaining">): string {
  return credits.remaining === 1
    ? "1 AI request left today"
    : `${credits.remaining} AI requests left today`;
}

/*
  The clock time the allowance fills back up, in the viewer's locale
  ("3:15 PM").
*/
export function formatAllowanceResetTime(resetsAtMs: number): string {
  return new Date(resetsAtMs).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/*
  The sidebar account menu's Credits row: the short count on top and when it
  resets under it, so the menu says what the old studio header menu did
  ("Resets at 3:15 PM.") without opening Settings.
*/
export function formatAllowanceMenuDetail(credits: Pick<CreditBalance, "remaining" | "resetsAtMs">): {
  remaining: string;
  resets: string;
} {
  return {
    remaining: `${credits.remaining} left today`,
    resets: `Resets ${formatAllowanceResetTime(credits.resetsAtMs)}`,
  };
}

/*
  `canSaveWork` is false where sign in is turned off (preview deploys): there
  the promise that saving raises the allowance points at nothing.
*/
export function formatAllowanceCaption(
  credits: Pick<CreditBalance, "resetsAtMs" | "isClaimedTier">,
  { canSaveWork = true }: { canSaveWork?: boolean } = {},
): string {
  const resetTime = formatAllowanceResetTime(credits.resetsAtMs);
  return credits.isClaimedTier || !canSaveWork
    ? `Resets at ${resetTime}.`
    : `Resets at ${resetTime}. Saving your work raises it.`;
}
