import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DASHBOARD_PATH, isAuthEnabled } from "@/lib/auth/config";
import { readVisitorStateSafely } from "@/lib/auth/auth-server";
import { LoginPanel } from "./LoginPanel";
import { AuthPageLayout } from "@/components/auth/AuthPageLayout";

export const metadata: Metadata = {
  title: "Sign in — Flock",
  description: "An AI-powered collaborative email editor.",
};

/*
  The explicit sign-in page (formerly the front door at `/`).

  Only a CLAIMED account is sent on to the dashboard. An anonymous visitor
  stays here on purpose: they came to this page to reach an existing account,
  and the magic link they request links this browser's anonymous work onto it
  (convex/auth.ts, onLinkAccount).
*/
export default async function LoginPage() {
  if (!isAuthEnabled() || (await readVisitorStateSafely()) === "claimed") {
    redirect(DASHBOARD_PATH);
  }

  return (
    <AuthPageLayout
      title="Welcome to Flock"
      description="An AI-powered collaborative email editor. You describe, your flock builds."
      footer={
        <p>Have a link to a shared email? Open it directly and it takes you straight there.</p>
      }
    >
      <LoginPanel />
    </AuthPageLayout>
  );
}
