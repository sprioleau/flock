import { describe, expect, it } from "vitest";
import { DESIGN_JUDGE_FIXTURES } from "./fixtures";
import { POST, resetDesignJudgeThrottle } from "./route";
import type { DesignJudgeResponseBody } from "./contract";

/*
  LIVE EVAL — opt-in, real Chromium and real Gemini, never in CI:

    DESIGN_JUDGE_LIVE_EVAL=1 GOOGLE_GENERATIVE_AI_API_KEY=… \
      pnpm vitest run src/app/api/design-judge/live-eval.test.ts

  Spends one shared-quota call per fixture. Prints each verdict so a prompt
  change can be compared run against run.
*/

const isLive =
  process.env.DESIGN_JUDGE_LIVE_EVAL === "1" && Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);

describe.skipIf(!isLive)("design judge live eval", () => {
  it.each(DESIGN_JUDGE_FIXTURES.map((fixture) => [fixture.name, fixture] as const))(
    "%s",
    async (name, fixture) => {
      resetDesignJudgeThrottle();
      const response = await POST(
        new Request("http://localhost/api/design-judge", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: `flock_session_id=eval-${name}` },
          body: JSON.stringify({ document: fixture.doc }),
        }),
      );
      const body = (await response.json()) as DesignJudgeResponseBody;
      console.info(`[design-judge eval] ${name}`, JSON.stringify(body, null, 2));
      expect(body.isChecked).toBe(true);
      if (!body.isChecked) return;
      expect(body.review.verdict).toBe(fixture.expectedVerdict);
      if (fixture.expectedBlockIds.length > 0) {
        const named = body.review.findings.flatMap((finding) => finding.blockIds);
        expect(named.some((blockId) => fixture.expectedBlockIds.includes(blockId))).toBe(true);
      }
    },
    40_000,
  );
});
