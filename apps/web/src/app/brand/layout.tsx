import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell/AppShell";

export const metadata: Metadata = {
  title: "Brand — Flock",
  description: "Your brand kit and the standing guidance that shapes every email.",
};

/*
  The /brand workspace chrome. Its sections are listed under Brand in the
  app sidebar, so the layout only has to hold the selected section.
*/
export default function BrandLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
