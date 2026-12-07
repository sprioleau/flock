import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/AppShell";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { isAuthenticatedSafely } from "@/lib/auth/auth-server";
import { isAuthEnabled, LOGIN_PATH } from "@/lib/auth/config";

export const metadata: Metadata = {
  title: "Your emails — Flock",
  description: "Everything you've made in Flock, ready to pick back up.",
};

/*
  The grid of every email this identity owns. Share links never come through
  here: they point at /studio?doc= and need no gate.
*/
export default async function EmailsPage() {
  if (isAuthEnabled() && !(await isAuthenticatedSafely())) {
    redirect(LOGIN_PATH);
  }
  return (
    <AppShell>
      <DashboardShell />
    </AppShell>
  );
}
