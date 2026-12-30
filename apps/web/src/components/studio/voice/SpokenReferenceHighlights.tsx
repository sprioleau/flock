"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { findTargetElement } from "@/lib/voice-references/canvas-targets";
import { cn } from "@/lib/utils";
import type { ReferenceTarget } from "@/lib/voice-references/resolve-reference";
import { targetKey, useSpokenReferencesStore } from "./spoken-references-store";

/*
  Marching outlines on the canvas around everything the open dictation
  refers to, labelled with what it is, so the person sees that "this" landed
  where they meant. They stay while the mic is on, linger a few seconds after
  it stops, and come back while a pill is hovered. An ambiguous reference
  whose choices are open draws its candidates instead, numbered to match the
  list.

  Rects are re-read every animation frame while anything is shown: the
  canvas pans, zooms and reflows under the overlay.
*/

export interface OutlineBox {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
  level: ReferenceTarget["level"];
  label: string;
  number?: number;
  /*
    Shifts the name tag into the part of the box the canvas still shows.
  */
  tagShiftX: number;
  tagInside: boolean;
}

const LEVEL_COLORS: Record<ReferenceTarget["level"], string> = {
  draft: "var(--foreground)",
  section: "var(--canvas-level-section)",
  block: "var(--canvas-level-content)",
};

const LEVEL_TAG_COLORS: Record<ReferenceTarget["level"], string> = {
  draft: "var(--foreground)",
  section: "var(--canvas-level-section-strong)",
  block: "var(--canvas-level-content-strong)",
};

/*
  The canvas viewport the outlines are clipped to, so a target scrolled out
  of view never draws over the chat panel or the toolbar.
*/
export function readCanvasClip(): { left: number; top: number; width: number; height: number } | null {
  const scroller = document.querySelector<HTMLElement>("[data-frames-scroller]");
  if (scroller === null) {
    return null;
  }
  const rect = scroller.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function readBoxes(clip: ReturnType<typeof readCanvasClip>): OutlineBox[] {
  const { matches, references, descriptions, hoveredKey, choosingKey, highlightUntil } =
    useSpokenReferencesStore.getState();
  const isLive = Date.now() < highlightUntil;
  const boxes: OutlineBox[] = [];
  const seen = new Set<string>();
  const push = ({ target, label, number }: { target: ReferenceTarget; label: string; number?: number }): void => {
    const key = `${targetKey(target)}#${number ?? ""}`;
    if (seen.has(key)) {
      return;
    }
    const found = findTargetElement(target);
    if (found === null) {
      return;
    }
    /*
      A button block spans its row; outline the button itself.
    */
    const isButton =
      (found.getAttribute("data-block-type") ?? found.getAttribute("data-flock-block-type")) === "button";
    const element = (isButton ? found.querySelector<HTMLElement>("a") : null) ?? found;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) {
      return;
    }
    seen.add(key);
    boxes.push({
      key,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      level: target.level,
      label,
      number,
      tagShiftX: clip === null ? 0 : Math.max(0, clip.left - rect.left),
      tagInside: clip !== null && rect.top - 18 < clip.top,
    });
  };
  for (const match of matches) {
    const reference = references[match.key];
    if (reference === undefined) {
      continue;
    }
    if (choosingKey === match.key) {
      reference.candidates.forEach((candidate, index) => {
        push({ target: candidate, label: descriptions[targetKey(candidate)]?.title ?? "", number: index + 1 });
      });
      continue;
    }
    if (reference.target === null || (!isLive && hoveredKey !== match.key)) {
      continue;
    }
    const description = descriptions[targetKey(reference.target)];
    push({
      target: reference.target,
      /*
        Blocks are small on a zoomed-out canvas: their tag names the kind
        only, and sits below them so it never covers neighbouring content.
      */
      label:
        description === undefined
          ? ""
          : reference.target.level === "block"
            ? description.label
            : `${description.label} · ${description.title}`,
    });
  }
  return boxes;
}

export function SpokenReferenceHighlights() {
  const [boxes, setBoxes] = useState<OutlineBox[]>([]);
  const [clip, setClip] = useState<ReturnType<typeof readCanvasClip>>(null);
  const hasSession = useSpokenReferencesStore((state) => state.fromIndex !== null);

  useEffect(() => {
    if (!hasSession) {
      return;
    }
    let frame = 0;
    let previous = "";
    const tick = (): void => {
      const nextClip = readCanvasClip();
      const next = readBoxes(nextClip);
      const signature = JSON.stringify([next, nextClip]);
      if (signature !== previous) {
        previous = signature;
        setBoxes(next);
        setClip(nextClip);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setBoxes([]);
    };
  }, [hasSession]);

  return <ReferenceOutlines boxes={boxes} clip={clip} />;
}

/*
  The one look for "this is what you mean" on the canvas, shared by voice
  mode, dictation and recording: a moving dashed outline in the colour of
  its level, with a name tag.
*/
export function ReferenceOutlines({ boxes, clip }: { boxes: OutlineBox[]; clip: ReturnType<typeof readCanvasClip> }) {
  if (boxes.length === 0 || typeof document === "undefined") {
    return null;
  }
  return createPortal(
    <div
      className="pointer-events-none fixed inset-0 z-40"
      style={
        clip === null
          ? undefined
          : {
              clipPath: `inset(${clip.top}px ${window.innerWidth - clip.left - clip.width}px ${window.innerHeight - clip.top - clip.height}px ${clip.left}px)`,
            }
      }
      data-testid="spoken-reference-highlights"
      aria-hidden
    >
      {boxes.map((box) => (
        <div
          key={box.key}
          className={box.number === undefined ? "spoken-reference-outline" : "spoken-reference-candidate"}
          data-testid={box.number === undefined ? "spoken-reference-outline" : "spoken-reference-candidate"}
          style={
            {
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              "--spoken-ref-color": box.number === undefined ? LEVEL_COLORS[box.level] : "var(--warning)",
            } as React.CSSProperties
          }
        >
          {box.number !== undefined ? (
            <span className="spoken-reference-number">{box.number}</span>
          ) : (
            box.label.length > 0 && (
              <span
                className={cn(
                  "spoken-reference-tag",
                  box.level === "block" && "is-below",
                  box.level !== "block" && box.tagInside && "is-inside",
                )}
                style={{
                  marginLeft: box.tagShiftX,
                  backgroundColor: LEVEL_TAG_COLORS[box.level],
                  color: box.level === "draft" ? "var(--background)" : "#fff",
                }}
              >
                {box.label}
              </span>
            )
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
