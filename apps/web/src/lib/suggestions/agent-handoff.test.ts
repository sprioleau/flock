import { describe, expect, it } from "vitest";
import { decideHandoffMode, getAgentsReadyToFly, getArcMidpoint } from "./agent-handoff";

const VIEWPORT = { width: 1280, height: 720 };
const INBOX = { left: 850, top: 8, right: 882, bottom: 40 };
const ON_SCREEN_TIP = { x: 500, y: 400 };

describe("decideHandoffMode", () => {
  it("flies when the agent's cursor and the inbox are both on screen", () => {
    expect(
      decideHandoffMode({
        isReducedMotion: false,
        cursorTip: ON_SCREEN_TIP,
        inboxRect: INBOX,
        viewport: VIEWPORT,
      }),
    ).toBe("fly");
  });

  it("only lands with reduced motion", () => {
    expect(
      decideHandoffMode({
        isReducedMotion: true,
        cursorTip: ON_SCREEN_TIP,
        inboxRect: INBOX,
        viewport: VIEWPORT,
      }),
    ).toBe("land");
  });

  it("lands when the agent's cursor is hidden, clipped or not drawn", () => {
    expect(
      decideHandoffMode({
        isReducedMotion: false,
        cursorTip: null,
        inboxRect: INBOX,
        viewport: VIEWPORT,
      }),
    ).toBe("land");
  });

  it("lands when the cursor's tip is outside the viewport", () => {
    expect(
      decideHandoffMode({
        isReducedMotion: false,
        cursorTip: { x: 500, y: 900 },
        inboxRect: INBOX,
        viewport: VIEWPORT,
      }),
    ).toBe("land");
  });

  it("lands when the inbox button is collapsed or off screen", () => {
    for (const inboxRect of [
      { left: 0, top: 0, right: 0, bottom: 0 },
      { left: 1300, top: 8, right: 1332, bottom: 40 },
      null,
    ]) {
      expect(
        decideHandoffMode({
          isReducedMotion: false,
          cursorTip: ON_SCREEN_TIP,
          inboxRect,
          viewport: VIEWPORT,
        }),
      ).toBe("land");
    }
  });
});

describe("getAgentsReadyToFly", () => {
  it("sends each agent once, in arrival order, however many suggestions it carries", () => {
    expect(
      getAgentsReadyToFly({
        arrivals: [{ personaSlug: "ravi" }, { personaSlug: "maya" }, { personaSlug: "ravi" }],
        flyingSlugs: [],
      }),
    ).toEqual(["ravi", "maya"]);
  });

  it("never sends an agent that is already on a trip", () => {
    expect(
      getAgentsReadyToFly({
        arrivals: [{ personaSlug: "ravi" }, { personaSlug: "maya" }],
        flyingSlugs: ["ravi"],
      }),
    ).toEqual(["maya"]);
  });
});

describe("getArcMidpoint", () => {
  it("bows the path but keeps it inside the viewport", () => {
    const midpoint = getArcMidpoint({
      from: { x: 1270, y: 700 },
      to: { x: 1270, y: 20 },
      viewport: VIEWPORT,
    });

    expect(midpoint.x).toBeLessThanOrEqual(VIEWPORT.width - 24);
    expect(midpoint.y).toBe(360);
  });
});
