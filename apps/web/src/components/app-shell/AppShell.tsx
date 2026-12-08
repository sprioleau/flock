import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppSidebar } from "./AppSidebar";

/*
  Server half of the app shell: reads whether the sidebar was left
  collapsed, so a collapsed sidebar stays collapsed across pages and
  reloads without flashing open first. The cookie name is the one the
  shadcn sidebar writes.
*/
const SIDEBAR_COOKIE_NAME = "sidebar_state";

export async function AppShell({ children, isOverlay = false }: { children: ReactNode; isOverlay?: boolean }) {
  const cookieStore = await cookies();
  const isOpen = cookieStore.get(SIDEBAR_COOKIE_NAME)?.value !== "false";
  return (
    <AppSidebar isDefaultOpen={isOpen} isOverlay={isOverlay}>
      {children}
    </AppSidebar>
  );
}
