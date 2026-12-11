import { describe, expect, it, vi } from "vitest";
import { ClefError, readClefConfig, runClef, type ClefAnswer } from "./clef-client";
import { DESIGN_GATE_QUESTIONS, runDesignJudgeGate } from "./design-judge-gate";
import { runPersonaReviewGate } from "./persona-review-gate";
import { CLEF_ROUTED_SKILL_NAMES, routeSkillsWithClef } from "./skill-routing";

const config = { accountId: "acct", apiToken: "token" };

function fakeFetch(answers: Record<string, ClefAnswer>, { status = 200 } = {}) {
  return vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
    new Response(
      JSON.stringify(
        status === 200
          ? { success: true, errors: [], result: { answers, usage: { input_tokens: 321 } } }
          : { success: false, errors: [{ code: 10000, message: "Authentication error" }], result: null },
      ),
      { status },
    ),
  );
}

function noul(probability: number): ClefAnswer {
  return { type: "noul", noul: probability };
}

describe("readClefConfig", () => {
  it("needs both the account id and the token", () => {
    expect(readClefConfig({})).toBeNull();
    expect(readClefConfig({ CLOUDFLARE_ACCOUNT_ID: "a" })).toBeNull();
    expect(readClefConfig({ CLOUDFLARE_ACCOUNT_ID: " a ", CLOUDFLARE_API_TOKEN: " t " })).toEqual({
      accountId: "a",
      apiToken: "t",
    });
  });
});

describe("runClef", () => {
  it("posts the model selector, images before state and the questions", async () => {
    const fetchImpl = fakeFetch({ q: noul(0.8) });
    const result = await runClef({
      config,
      request: {
        model: "clef-flash",
        state: "hello",
        images: ["data:image/jpeg;base64,AAAA"],
        questions: { q: { type: "noul", instructions: "Yes?" } },
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/cloudflare/clef-flash");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer token");
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["model", "images", "state", "questions"]);
    expect(body.model).toBe("clef-flash");
    expect(result.answers.q).toEqual(noul(0.8));
    expect(result.usage.inputTokens).toBe(321);
  });

  it("throws a ClefError with the status on a refused call", async () => {
    const fetchImpl = fakeFetch({}, { status: 401 });
    await expect(
      runClef({
        config,
        request: { model: "clef", state: "x", questions: { q: { type: "noul", instructions: "?" } } },
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(ClefError);
  });
});

describe("routeSkillsWithClef", () => {
  it("routes the skills at or above the threshold", async () => {
    const answers: Record<string, ClefAnswer> = {};
    for (const name of CLEF_ROUTED_SKILL_NAMES) answers[name] = noul(0.1);
    answers.images = noul(0.93);
    answers.layout = noul(0.5);
    vi.stubGlobal("fetch", fakeFetch(answers));
    const route = await routeSkillsWithClef({ config, model: "clef-flash", request: "swap the hero photo" });
    vi.unstubAllGlobals();
    expect(route.skillNames.sort()).toEqual(["images", "layout"]);
    expect(route.probabilities.images).toBe(0.93);
  });
});

describe("runDesignJudgeGate", () => {
  it("skips the judge only when every rubric question is a confident no", async () => {
    const clean: Record<string, ClefAnswer> = {};
    for (const key of Object.keys(DESIGN_GATE_QUESTIONS)) clean[key] = noul(0.05);
    vi.stubGlobal("fetch", fakeFetch(clean));
    const pass = await runDesignJudgeGate({ config, model: "clef", outline: "o", screenshotTiles: [] });
    expect(pass.needsJudge).toBe(false);

    vi.stubGlobal("fetch", fakeFetch({ ...clean, placeholderContent: noul(0.7) }));
    const fix = await runDesignJudgeGate({ config, model: "clef", outline: "o", screenshotTiles: [] });
    expect(fix.needsJudge).toBe(true);

    const missingOne = Object.fromEntries(Object.entries(clean).filter(([key]) => key !== "structure"));
    vi.stubGlobal("fetch", fakeFetch(missingOne));
    const incomplete = await runDesignJudgeGate({ config, model: "clef", outline: "o", screenshotTiles: [] });
    vi.unstubAllGlobals();
    expect(incomplete.needsJudge).toBe(true);
  });
});

describe("runPersonaReviewGate", () => {
  const personas = [
    { slug: "builtin/tone-police", name: "Tone Police", personaMarkdown: "tone" },
    { slug: "builtin/styling-recommender", name: "Styling Recommender", personaMarkdown: "style" },
  ];

  it("keeps a persona on a yes or a missing answer and drops it on a confident no", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "builtin_tone-police": noul(0.2) }));
    const gate = await runPersonaReviewGate({ config, model: "clef-flash", personas, outline: "o" });
    vi.unstubAllGlobals();
    expect(gate.slugsToReview).toEqual(["builtin/styling-recommender"]);
    expect(gate.probabilities).toEqual({ "builtin/tone-police": 0.2 });
  });
});
