import type { Metadata } from "next";
import Link from "next/link";
import { AUTH_FOOTER_LINK_CLASS_NAME, AuthPageLayout } from "@/components/auth/AuthPageLayout";
import { EMAILS_PATH } from "@/lib/auth/config";
import { OverridePanel } from "./OverridePanel";

/*
  The owner override's redemption page.

  WHY IT EXISTS: POST /api/auth/override has worked for a while and nothing in
  the app called it. Redeeming the override meant opening the browser console
  and typing a `fetch` by hand — a working feature with no door.

  UNLISTED, NOT SECRET. Nothing links here; you reach it by knowing the path.
  That is a convenience (it keeps an owner-only control out of everyone else's
  navigation), never a security measure — the password is what protects this,
  and the page is useless without it. Anyone who finds the URL sees a form
  that tells them nothing, including whether an override exists on this
  deployment at all.

  `robots: index/follow false` because an unlisted page that a crawler indexes
  is a listed page. There is no robots.ts / public/robots.txt in this repo, so
  the per-route metadata IS the whole convention — if a global one is added
  later this stays correct rather than duplicating it.

  No server-side redirect when the caller already holds an override: the page
  is where you go to GIVE IT BACK too, so bouncing an unlocked visitor away
  would remove the only way out. The panel reads the status and shows whichever
  of the two things there is to do.

  Rendered through AuthPageLayout, the same layout as /login: same grid
  backdrop, mark, title size and card. A one-field password page already
  exists in this app and inventing a second look for it would be gratuitous.
*/
export const metadata: Metadata = {
  title: "Owner access",
  description: "Lift this browser's usage limit.",
  robots: { index: false, follow: false },
};

export default function OverridePage() {
  return (
    <AuthPageLayout
      title="Owner access"
      footer={
        <Link href={EMAILS_PATH} className={AUTH_FOOTER_LINK_CLASS_NAME}>
          Back to your emails
        </Link>
      }
    >
      <OverridePanel />
    </AuthPageLayout>
  );
}
