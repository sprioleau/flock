import type { Page } from "@playwright/test";

/*
  Samples every agent pointer on screen once per animation frame, so a spec
  can assert on what a person would have SEEN during an animation rather
  than on the few moments Playwright happens to poll.

  An agent pointer is any rendered AgentPointer svg (the presence cursor or
  anything else that draws one). It counts as seen when it is effectively
  opaque, inside the viewport and not clipped away by a scrolling or
  overflow-hidden ancestor. Pointers are grouped by their fill color, which
  is the agent's color, so a cloned pointer counts against its agent even if
  it carries no agent attribute.
*/

export interface PointerSample {
  x: number;
  y: number;
}

export interface CursorFrameSample {
  timeMs: number;
  /*
    Agent color to the tips of that agent's visible pointers.
  */
  pointersByColor: Record<string, PointerSample[]>;
  inbox: { left: number; top: number; right: number; bottom: number } | null;
  inboxLabel: string | null;
}

export async function startAgentCursorSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const samples: unknown[] = [];
    (window as unknown as { __agentCursorSamples: unknown[] }).__agentCursorSamples = samples;
    (window as unknown as { __agentCursorSampling: boolean }).__agentCursorSampling = true;

    function readEffectiveOpacity(element: Element): number {
      let opacity = 1;
      let current: Element | null = element;
      while (current !== null) {
        opacity *= Number.parseFloat(getComputedStyle(current).opacity || "1");
        current = current.parentElement;
      }
      return opacity;
    }

    function isClippedAway(element: Element, rect: DOMRect): boolean {
      let current = element.parentElement;
      while (current !== null) {
        const style = getComputedStyle(current);
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          const clip = current.getBoundingClientRect();
          if (
            rect.right <= clip.left ||
            rect.left >= clip.right ||
            rect.bottom <= clip.top ||
            rect.top >= clip.bottom
          ) {
            return true;
          }
        }
        current = current.parentElement;
      }
      return false;
    }

    function sample(): void {
      if (!(window as unknown as { __agentCursorSampling: boolean }).__agentCursorSampling) {
        return;
      }
      const pointersByColor: Record<string, Array<{ x: number; y: number }>> = {};
      for (const svg of document.querySelectorAll("svg.flock-persona-cursor__pointer")) {
        const color = svg.querySelectorAll("path")[1]?.getAttribute("fill") ?? "unknown";
        const rect = svg.getBoundingClientRect();
        const isInViewport =
          rect.width > 0 &&
          rect.right > 0 &&
          rect.bottom > 0 &&
          rect.left < window.innerWidth &&
          rect.top < window.innerHeight;
        if (!isInViewport || readEffectiveOpacity(svg) < 0.1 || isClippedAway(svg, rect)) {
          continue;
        }
        /*
          The arrow's tip sits at (8, 7) of its 56 unit viewBox.
        */
        const tip = {
          x: rect.left + (rect.width * 8) / 56,
          y: rect.top + (rect.height * 7) / 56,
        };
        (pointersByColor[color] ??= []).push(tip);
      }
      const inbox = document.querySelector('[data-testid="suggestion-inbox-button"]');
      const inboxRect = inbox?.getBoundingClientRect() ?? null;
      samples.push({
        timeMs: performance.now(),
        pointersByColor,
        inbox:
          inboxRect === null
            ? null
            : {
                left: inboxRect.left,
                top: inboxRect.top,
                right: inboxRect.right,
                bottom: inboxRect.bottom,
              },
        inboxLabel: inbox?.getAttribute("aria-label") ?? null,
      });
      window.requestAnimationFrame(sample);
    }
    window.requestAnimationFrame(sample);
  });
}

export async function stopAgentCursorSampler(page: Page): Promise<CursorFrameSample[]> {
  return page.evaluate(() => {
    (window as unknown as { __agentCursorSampling: boolean }).__agentCursorSampling = false;
    return (window as unknown as { __agentCursorSamples: CursorFrameSample[] })
      .__agentCursorSamples;
  });
}

/*
  The most pointers any one agent showed in a single frame.
*/
export function getMaxPointersPerAgent(samples: readonly CursorFrameSample[]): number {
  return Math.max(
    0,
    ...samples.flatMap((sample) =>
      Object.values(sample.pointersByColor).map((pointers) => pointers.length),
    ),
  );
}

/*
  Whether a pointer tip lies inside the inbox button (with a little slack
  for the tip landing on its edge).
*/
export function isTipOnInbox({
  tip,
  inbox,
}: {
  tip: PointerSample;
  inbox: NonNullable<CursorFrameSample["inbox"]>;
}): boolean {
  const slackPx = 6;
  return (
    tip.x >= inbox.left - slackPx &&
    tip.x <= inbox.right + slackPx &&
    tip.y >= inbox.top - slackPx &&
    tip.y <= inbox.bottom + slackPx
  );
}
