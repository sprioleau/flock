/*
  The words for the one "keep my work" action, in one place.

  The same form used to appear as "Claim this canvas", "Keep this canvas",
  "Log in to save your drafts" and "Continue with email". Every surface that
  offers it (the save card on the canvas, the account menus, the login card)
  reads its labels from here so they cannot drift apart again.
*/
export const SAVE_WORK_TITLE = "Save your work";
export const SAVE_WORK_SUBTITLE = "Just your email, no password. Come back to your work from any device.";
/*
  The second line under "Save your work" in the account menu. There is no
  separate "Sign in": for someone who already has an account the same email
  link signs them in and brings this browser's work along, so one action
  covers both, worded as the small step it is rather than "create an account".
*/
export const SAVE_WORK_MENU_DETAIL = "Just your email, no password";
/*
  The quiet line for returning people, wherever the form appears.
*/
export const SAVE_WORK_RETURNING = "Saved work before? Use the same email and it all comes together.";
/*
  What happens to a guest's work if they never add an email.
*/
export const GUEST_RETENTION_NOTE =
  "Only this browser can open your work, and it's deleted 7 days after your last edit.";
export const SAVE_WORK_SUBMIT = "Email me a link";
export const SAVE_WORK_SENDING = "Sending…";
export const SAVE_WORK_EMPTY_EMAIL = "Enter your email";
export const SAVE_WORK_SENT_TITLE = "Check your inbox";
export const SAVE_WORK_USE_DIFFERENT_EMAIL = "Use a different email";
export const SAVE_WORK_RESEND = "Resend";

/*
  How long Resend stays off after a link goes out. Long enough that a second
  press is a real retry rather than impatience, short enough to wait out.
*/
export const RESEND_COOLDOWN_SECONDS = 30;

const RATE_LIMITED_MESSAGE = "You've asked for a few links in a row. Wait a minute, then try again.";
const INVALID_EMAIL_MESSAGE = "That email doesn't look right. Check it and try again.";
const GENERIC_FAILURE_MESSAGE = "We couldn't send that link just now. Give it a moment and try again.";
export const OFFLINE_FAILURE_MESSAGE = "We couldn't reach Flock. Check your connection and try again.";

const INVALID_EMAIL_CODES: ReadonlySet<string> = new Set([
  "INVALID_EMAIL",
  "VALIDATION_ERROR",
  "INVALID_EMAIL_OR_PASSWORD",
]);

/*
  Better Auth hands back its own error text (rate limiter wording,
  validation codes). None of it is written for the person at the form, so
  known failures get our own sentence and everything else gets the friendly
  fallback. The raw message is never shown.
*/
export function describeMagicLinkError(error: {
  status?: number;
  code?: string;
  message?: string;
}): string {
  if (error.status === 429) {
    return RATE_LIMITED_MESSAGE;
  }
  if (error.code !== undefined && INVALID_EMAIL_CODES.has(error.code)) {
    return INVALID_EMAIL_MESSAGE;
  }
  if (error.status === 400 || error.status === 422) {
    return INVALID_EMAIL_MESSAGE;
  }
  return GENERIC_FAILURE_MESSAGE;
}
