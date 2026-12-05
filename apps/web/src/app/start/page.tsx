import type { Metadata } from "next";
import { Suspense } from "react";
import { DemoBrandBootstrap } from "@/components/studio/demo-brands/DemoBrandBootstrap";

export const metadata: Metadata = {
  title: "Flock",
  description: "An AI-powered collaborative email editor.",
};

/*
  /start — where `/` sends anyone without a claimed account. See
  DemoBrandBootstrap for the whole flow. Suspense: it reads ?brand=.
*/
export default function StartPage() {
  return (
    <Suspense>
      <DemoBrandBootstrap />
    </Suspense>
  );
}
