import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell/AppShell";
import { ContentStudio } from "@/components/content/ContentStudio";

export const metadata: Metadata = {
  title: "Content Studio — Flock",
  description: "Make graphics in your brand and keep every image your emails use.",
};

export default function ContentPage() {
  return (
    <AppShell>
      <ContentStudio />
    </AppShell>
  );
}
