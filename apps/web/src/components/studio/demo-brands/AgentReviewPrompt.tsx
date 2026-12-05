"use client";

import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/lib/editor-store";
import { setPersonaEnabled, useEnabledPersonaSlugs } from "@/lib/personas/enabled-personas";
import { requestPersonaSweep } from "@/lib/personas/persona-sweep";

/*
  The agents ask first.

  On a demo-brand canvas, a moment after the drafts appear, the agents offer
  to review the email: "Can we check this over?". Saying yes runs a real
  review (the same manual sweep as the "Check now" button), so the visitor
  watches the agents' cursors move across the canvas, read blocks and leave
  findings. That is the human and agent collaboration the landing exists to
  show, and asking keeps it something the visitor invited rather than
  something that happened to them.

  Docked bottom-right, just above the zoom controls (owner: at the top it
  sat under every header menu that opens downward). Bottom-left is the
  brand switcher and claim control, so the two corners never compete.

  Asked once per canvas; either answer is remembered. "Not now" leaves the
  agents enabled, so they still react to the visitor's own edits.
*/
const ANSWERED_KEY_PREFIX = "flock:agent-review-prompt:";
const APPEAR_AFTER_MS = 2500;

/*
  The agents' own one-line pitch, in their voice. Unknown slugs fall back to a
  generic line, so a renamed persona still reads well.
*/
const PERSONA_PITCHES: Record<string, string> = {
  "builtin/styling-recommender": "check the layout against the brand kit",
  "builtin/tone-police": "make sure the copy sounds like the brand",
  "builtin/qa-reviewer": "catch broken links and missing pieces",
  "builtin/date-checker": "double-check every date and deadline",
};

export function AgentReviewPrompt() {
  const canvasId = useEditorStore((state) => state.canvasId);
  const documentId = useEditorStore((state) => state.documentId);
  const isDocumentReady = useEditorStore((state) => state.isDocumentReady);
  const enabledSlugs = useEnabledPersonaSlugs();
  const demoBrandSlug = useQuery(
    api.demoBrands.getCanvasDemoBrand,
    canvasId !== null ? { canvasId } : "skip",
  );
  const personas = useQuery(
    api.personas.getPersonasBySlugs,
    enabledSlugs.length > 0 ? { slugs: [...enabledSlugs] } : "skip",
  );
  const [isAnswered, setIsAnswered] = useState(true);
  const [isDue, setIsDue] = useState(false);

  /*
    Starts hidden and decides after a short delay: the visitor should see the
    drafts first, and the answered flag lives in localStorage, which the
    server cannot read.
  */
  useEffect(() => {
    if (canvasId === null || !isDocumentReady) {
      return;
    }
    const timer = window.setTimeout(() => {
      setIsAnswered(window.localStorage.getItem(`${ANSWERED_KEY_PREFIX}${canvasId}`) !== null);
      setIsDue(true);
    }, APPEAR_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [canvasId, isDocumentReady]);

  const isDemoCanvas = typeof demoBrandSlug === "string";
  if (!isDue || isAnswered || !isDemoCanvas || canvasId === null || documentId === null) {
    return null;
  }
  const shownPersonas = (personas ?? []).slice(0, 2);
  if (shownPersonas.length === 0) {
    return null;
  }

  function remember(answer: "yes" | "no") {
    try {
      window.localStorage.setItem(`${ANSWERED_KEY_PREFIX}${canvasId}`, answer);
    } catch {
      /*
        Without storage it asks again next visit; harmless.
      */
    }
    setIsAnswered(true);
  }

  function handleAccept() {
    if (documentId === null) {
      return;
    }
    const slugs = shownPersonas.map((persona) => persona.slug);
    for (const slug of slugs) {
      setPersonaEnabled({ slug, isEnabled: true });
    }
    remember("yes");
    void requestPersonaSweep({ documentId, personaSlugs: slugs });
  }

  const names = shownPersonas.map((persona) => persona.name);
  const title = names.length === 1 ? "Can I review this email?" : "Can we review this email?";

  return (
    <div
      role="dialog"
      aria-label="Agent review"
      className="absolute right-4 bottom-[4.5rem] z-20 w-[22rem] rounded-xl border bg-background/95 p-4 shadow-lg backdrop-blur animate-in fade-in-0 slide-in-from-bottom-2 duration-500"
      data-testid="agent-review-prompt"
    >
      <div className="flex items-start gap-3">
        <div className="flex -space-x-2 pt-0.5" aria-hidden>
          {shownPersonas.map((persona) => (
            <span
              key={persona.slug}
              className="flex size-7 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-background"
              style={{ backgroundColor: persona.color }}
            >
              {persona.name.charAt(0)}
            </span>
          ))}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
            {shownPersonas.map((persona) => (
              <li key={persona.slug}>
                <span className="font-medium" style={{ color: persona.color }}>
                  {persona.name}
                </span>{" "}
                will {PERSONA_PITCHES[persona.slug] ?? "look it over and suggest improvements"}.
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => remember("no")}>
          Not now
        </Button>
        <Button type="button" size="sm" onClick={handleAccept}>
          Yes, review it
        </Button>
      </div>
    </div>
  );
}
