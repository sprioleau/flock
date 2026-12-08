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

export function formatAllowanceCaption(
  credits: Pick<CreditBalance, "resetsAtMs" | "isClaimedTier">,
): string {
  const resetTime = new Date(credits.resetsAtMs).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return credits.isClaimedTier
    ? `Resets at ${resetTime}.`
    : `Resets at ${resetTime}. Saving your work raises it.`;
}
