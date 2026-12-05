import { redirect } from "next/navigation";
import { DASHBOARD_PATH, isAuthEnabled, START_PATH } from "@/lib/auth/config";
import { readVisitorStateSafely } from "@/lib/auth/auth-server";

/*
  The front door, which is now the editor.

  Nobody is asked who they are. Anyone without a claimed account goes to
  /start, which opens the studio on a canvas for one of the demo brands
  (components/studio/demo-brands/DemoBrandBootstrap.tsx): a real brand kit
  pulled from that brand's homepage and a few finished drafts, picked at
  random on the first visit and kept in a cookie after that. Keeping the work
  is offered from the "Claim this canvas" card in the corner of the editor.

  A CLAIMED account goes to its dashboard: that person came back for work
  they already have. Anonymous visitors go back to /start, which reopens the
  canvas they already started (or their dashboard, if they have made a brand
  of their own).

  The explicit sign-in page lives at /login (LOGIN_PATH).

  History: the FLOCK_ACCESS_PASSWORD gate that used to sit here was retired
  when anonymous entry became first-class. The credit allowance
  (convex/authCredits.ts) is what protects the API spend behind it.
*/
export default async function Home() {
  if (!isAuthEnabled()) {
    /*
      Flag off: no identity exists to establish, so the dashboard is home.
    */
    redirect(DASHBOARD_PATH);
  }
  const visitorState = await readVisitorStateSafely();
  redirect(visitorState === "claimed" ? DASHBOARD_PATH : START_PATH);
}
