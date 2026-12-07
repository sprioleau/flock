import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/AppShell";
import { HomePage } from "@/components/home/HomePage";
import { isAuthenticatedSafely } from "@/lib/auth/auth-server";
import { isAuthEnabled, LOGIN_PATH } from "@/lib/auth/config";

export const metadata: Metadata = {
  title: "Home — Flock",
  description: "Pick up your emails and flows, or start something new.",
};

/*
  The post-sign-in landing page. Same gate the old dashboard had: a visitor
  with no identity goes to the front door, and with auth off everyone gets in.
*/
export default async function Home() {
  if (isAuthEnabled() && !(await isAuthenticatedSafely())) {
    redirect(LOGIN_PATH);
  }
  return (
    <AppShell>
      <HomePage />
    </AppShell>
  );
}
