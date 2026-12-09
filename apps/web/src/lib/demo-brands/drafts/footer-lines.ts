/*
  Footer lines shared by the demo-brand drafts and the Flock starter drafts.

  The unsubscribe destination is Resend's Broadcast placeholder: a Broadcast
  swaps it for a per-contact unsubscribe link. Flock itself only sends test
  emails through Resend's transactional API, which leaves the token untouched,
  so a test send shows it as a dead link. HTML pasted into another email
  service has to have this href replaced with that service's own tag.
*/
export const UNSUBSCRIBE_HREF = "{{{RESEND_UNSUBSCRIBE_URL}}}";

/*
  Stands in for the postal address marketing footers usually carry. It is a
  place line, never a real street address.
*/
export const FOOTER_ORIGIN_LINE = "Made in Atlanta.";
