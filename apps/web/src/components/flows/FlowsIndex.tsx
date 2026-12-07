"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { authClient } from "@/lib/auth/auth-client";
import { isAuthEnabled } from "@/lib/auth/config";
import { ensureAnonymousIdentity } from "@/lib/auth/ensure-anonymous-identity";
import { FlowsIntroAnimation } from "./FlowsIntroAnimation";
import { useSessionId } from "./use-session-id";
import "./flows.css";

/*
  /flows: your flows, newest first, and the way to start a new one. A new
  flow opens with the starter graph from @flock/flows.
*/
export function FlowsIndex() {
  const router = useRouter();
  const sessionId = useSessionId();
  const [isCreating, setIsCreating] = useState(false);
  const createFlow = useMutation(api.flows.createFlow);
  const flows = useQuery(api.flows.listMyFlows, sessionId === null ? "skip" : { sessionId });

  async function startFlow() {
    if (sessionId === null) {
      return;
    }
    setIsCreating(true);
    try {
      /*
        Same sequencing as DemoBootstrap: the identity must exist before the
        flow is created, or a strict deployment refuses to name its owner.
      */
      await ensureAnonymousIdentity({
        isAuthEnabled: isAuthEnabled(),
        getSession: () => authClient.getSession(),
        signInAnonymously: async () => {
          await authClient.signIn.anonymous();
        },
      });
      const flowId = await createFlow({ sessionId });
      router.push(`/flows/${flowId}`);
    } catch {
      toast.error("Couldn't create a flow. Try again.");
      setIsCreating(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-10">
      <header className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Flows</h1>
          <p className="text-sm text-muted-foreground">
            Wire text, images and your brand together to make email assets.
          </p>
        </div>
        <Button onClick={() => void startFlow()} disabled={sessionId === null || isCreating}>
          <PlusIcon />
          New flow
        </Button>
      </header>
      {flows === undefined ? (
        <p className="text-sm text-muted-foreground">Loading your flows…</p>
      ) : flows.length === 0 ? (
        <section className="flex flex-col items-center gap-6 rounded-xl border bg-card px-6 py-10 text-center">
          <FlowsIntroAnimation />
          <div className="flex flex-col items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Make email assets with a flow</h2>
            <p className="max-w-md text-sm text-muted-foreground">
              Write one prompt and wire it to images. Run it once and every asset comes out in your brand,
              ready for your email.
            </p>
          </div>
          <Button size="lg" onClick={() => void startFlow()} disabled={sessionId === null || isCreating}>
            <PlusIcon />
            Create your first flow
          </Button>
        </section>
      ) : (
        <ul className="divide-y rounded-xl border">
          {flows.map((flow) => (
            <li key={flow.flowId}>
              <Link
                href={`/flows/${flow.flowId}`}
                className="flex items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-muted/60"
              >
                <span className="font-medium">{flow.title}</span>
                <span className="text-muted-foreground">{new Date(flow.updatedAtMs).toLocaleString()}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
