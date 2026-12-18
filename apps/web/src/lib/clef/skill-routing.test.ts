import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

const { runClefMock } = vi.hoisted(() => ({ runClefMock: vi.fn() }));
vi.mock("./clef-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./clef-client")>()),
  runClef: runClefMock,
}));

import { MARKUP_SKILLS, routeMarkupSkills } from "@/app/api/chat/markup-variant";
import { SKILL_ROUTING_CASES } from "./eval/skill-routing-cases";
import { buildSkillRoutingQuestions, routeSkillsWithClef } from "./skill-routing";

/*
  Clef is a network call, so these pin what it is asked and how its answers
  become a route. The rule: plain in-place edits (a heading, a link, a
  color, an existing image's size or crop, "check the heading") go through
  the always-on edit tool and load no skill; adding catalog sections,
  generating or finding images, reviewing and sending do.
*/

const questions = buildSkillRoutingQuestions();

function questionText(skillName: string): string {
  return questions[skillName]!.instructions;
}

describe("Clef skill questions", () => {
  test("ask one yes or no question per markup skill", () => {
    expect(Object.keys(questions).sort()).toEqual(MARKUP_SKILLS.map((skill) => skill.name).sort());
    for (const question of Object.values(questions)) expect(question.type).toBe("noul");
  });

  test("layout excludes fixing a heading, link or color inside an existing section", () => {
    const layout = questionText("layout");
    expect(layout).toMatch(/adding a new prebuilt section/);
    expect(layout).toMatch(/heading, link, color/);
    expect(layout).toMatch(/does NOT count/);
  });

  test("images counts finding or generating an image but not editing or swapping one the email already has", () => {
    const images = questionText("images");
    expect(images).toMatch(/generating/);
    expect(images).toMatch(/library/);
    expect(images).toMatch(/size, crop, corners, alignment, alt text or link/);
    expect(images).toMatch(/URL the person gave/);
    expect(images).not.toMatch(/swapping or fixing an image or logo/);
  });

  test("review-and-send counts a review of the whole email but not checking one detail", () => {
    const review = questionText("review-and-send");
    expect(review).toMatch(/whole rendered email/);
    expect(review).toMatch(/send a test email/);
    expect(review).toMatch(/'check the heading'/);
    expect(review).toMatch(/does NOT count/);
  });
});

describe("routeSkillsWithClef decision", () => {
  test("loads only the skills Clef answers yes to at the threshold and skips missing answers", async () => {
    runClefMock.mockResolvedValueOnce({
      answers: {
        layout: { type: "noul", noul: 0.2 },
        images: { type: "noul", noul: 0.5 },
        "review-and-send": { type: "noul", noul: 0.9 },
      },
      latencyMs: 12,
      usage: { inputTokens: 100 },
    });
    const route = await routeSkillsWithClef({
      config: {} as never,
      model: "clef",
      request: "Check the heading",
    });
    expect(route.skillNames).toEqual(["images", "review-and-send"]);
    expect(route.probabilities).toEqual({ layout: 0.2, images: 0.5, "review-and-send": 0.9 });
  });
});

describe("labelled routing cases", () => {
  const plainEdits = SKILL_ROUTING_CASES.filter((routingCase) => routingCase.skills.length === 0);

  test("include the plain in-place edits the narrowed rule leaves to the edit tool", () => {
    const requests = plainEdits.map((routingCase) => routingCase.request);
    expect(requests).toContain("Check that the footer text is centered.");
    expect(requests).toContain("Fix the typo in the second heading.");
    expect(requests).toContain("Make the logo a bit smaller.");
    expect(requests).toContain("Round the corners of the hero image.");
  });

  test.each(plainEdits.map((routingCase) => [routingCase.request]))(
    "the regex fallback loads no skill for the plain edit %j",
    (request) => {
      expect(routeMarkupSkills([{ role: "user", content: request }])).toEqual([]);
    },
  );
});
