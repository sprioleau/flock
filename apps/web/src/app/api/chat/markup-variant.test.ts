import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

import { createDemoDocument } from "@flock/email-sdk";
import { generateDocumentOutline } from "@flock/agent";
import {
  MARKUP_CORE_TOOL_NAMES,
  MARKUP_SKILLS,
  MARKUP_STATIC_INSTRUCTIONS,
  TOOLS_REPLACED_BY_EDIT,
  getMarkupActiveToolNames,
  MARKUP_TOOL_ORDER,
  orderMarkupTools,
  routeMarkupSkills,
  withMarkupDocumentView,
} from "./markup-variant";
import { chatActionRegistry } from "./registry";
import { buildSystemContext } from "./system-context";

describe("markup variant", () => {
  test("no replaced tool is reachable through a skill", () => {
    const everyTool = getMarkupActiveToolNames(MARKUP_SKILLS.map((skill) => skill.name));
    for (const name of TOOLS_REPLACED_BY_EDIT) expect(everyTool).not.toContain(name);
    for (const name of MARKUP_CORE_TOOL_NAMES) expect(everyTool).toContain(name);
  });

  test("every replaced tool is a real registry action (no stale names)", () => {
    for (const name of TOOLS_REPLACED_BY_EDIT) expect(chatActionRegistry.actionsByName.has(name)).toBe(true);
  });

  test("the static prompt keeps the scope rules and drops the JSON operation docs", () => {
    expect(MARKUP_STATIC_INSTRUCTIONS).toContain("## How far a request reaches");
    expect(MARKUP_STATIC_INSTRUCTIONS).toContain("## Properties by block type");
    expect(MARKUP_STATIC_INSTRUCTIONS).not.toContain("## Operation semantics");
    expect(MARKUP_STATIC_INSTRUCTIONS).not.toContain("updateBlockProperties");
  });

  test("the document context carries the full markup instead of the outline", () => {
    const doc = createDemoDocument();
    const { documentContext } = buildSystemContext({ doc });
    const markupContext = withMarkupDocumentView({ documentContext, doc });
    expect(markupContext).not.toContain(generateDocumentOutline({ doc }));
    expect(markupContext).toContain("<button id=btn_prim");
    expect(markupContext).toContain("## Selection");
  });
});

describe("markup variant: image generation", () => {
  test("keeps generateImage reachable through the images skill", () => {
    expect(MARKUP_SKILLS.find((skill) => skill.name === "images")?.toolNames).toContain(
      "generateImage",
    );
    expect(getMarkupActiveToolNames([])).not.toContain("generateImage");
    expect(getMarkupActiveToolNames(["images"])).toContain("generateImage");
  });

  test("routes an image request to the images skill", () => {
    expect(
      routeMarkupSkills([{ role: "user", content: "Generate an image of a latte for the hero" }]),
    ).toContain("images");
  });
});

describe("markup variant: deterministic tool declaration order", () => {
  const coreAndLoadSkill = [...MARKUP_CORE_TOOL_NAMES, "loadSkill"];

  test("core tools come first in a fixed order, then loadSkill, then skill tools", () => {
    expect(getMarkupActiveToolNames([])).toEqual(coreAndLoadSkill);
    const withImages = getMarkupActiveToolNames(["images"]);
    expect(withImages.slice(0, coreAndLoadSkill.length)).toEqual(coreAndLoadSkill);
  });

  test("the order does not depend on which order skills were loaded in", () => {
    const names = MARKUP_SKILLS.map((skill) => skill.name);
    expect(getMarkupActiveToolNames([...names].reverse())).toEqual(getMarkupActiveToolNames(names));
    expect(getMarkupActiveToolNames(["images", "layout"])).toEqual(getMarkupActiveToolNames(["layout", "images"]));
  });

  test("a smaller skill set is an ordered subset, so the prefix through the core tools never moves", () => {
    const all = getMarkupActiveToolNames(MARKUP_SKILLS.map((skill) => skill.name));
    const some = getMarkupActiveToolNames(["images"]);
    expect(all.filter((name) => some.includes(name))).toEqual(some);
  });

  test("orderMarkupTools reorders without adding or dropping a tool", () => {
    const shuffled = Object.fromEntries([...MARKUP_TOOL_ORDER].reverse().map((name) => [name, { name }]));
    const ordered = orderMarkupTools(shuffled);
    expect(Object.keys(ordered)).toEqual([...MARKUP_TOOL_ORDER]);
    expect(Object.keys(ordered).sort()).toEqual(Object.keys(shuffled).sort());
    expect(Object.keys(orderMarkupTools({ zzz: 1, undo: 2, edit: 3 }))).toEqual(["edit", "undo", "zzz"]);
  });
});

describe("markup variant: skills load only for turns that need them", () => {
  /*
    Plain in-place edits are all `edit` calls, so they get no skill tools and
    no skill text: smaller requests and a tool set that stays the same from
    turn to turn (Gemini's implicit cache compares the tools first).
  */
  function route(text: string): string[] {
    return routeMarkupSkills([{ role: "user", content: text }]);
  }

  test.each([
    "Make the hero section background navy",
    "Change the 'Read the story' link to say 'Read chapter one'",
    "Make the colour of the button darker",
    "Warm up the theme colors: a cream email background and a deep red for buttons and links.",
    "Fix the issue line in the header",
    "Check that the footer text is centered",
    "Center the logo.",
    "Remove the free shipping banner at the very top.",
    "Remove the two divider lines in the header.",
    "Add a line under the hero button that says: Sale prices shown in AUD.",
    "Add a third chapter after chapter two, in the same section: a heading and one sentence.",
    "Make the image corners rounded",
    "Swap the two columns so the text is on the left.",
    "Improve the headline",
  ])("routes no skill for the in-place edit %j", (text) => {
    expect(route(text)).toEqual([]);
  });

  test.each([
    ["Add a testimonials section before the footer.", "layout"],
    ["Add a short quote section from a customer after the Fresh picks section.", "layout"],
    ["Add a hero section from the section catalog at the very top", "layout"],
    ["Add a new footer", "layout"],
    ["Add a wavy divider under the hero", "layout"],
    ["Redesign the whole email", "layout"],
    ["Move the quote section so it comes right after the opening intro (the 'The making of Canvas Cruiser' part).", "layout"],
    ["Reorder the sections so the offer comes first", "layout"],
    ["Swap the two story sections", "layout"],
    ["Show me three variations of the hero", "layout"],
    ["Generate an image of a latte for the hero", "images"],
    ["Find a photo in my library for the second section", "images"],
    ["Send a test email to me", "review-and-send"],
    ["Show me the mobile preview", "review-and-send"],
    ["Review the email for problems", "review-and-send"],
    ["Create two new drafts for the spring launch", "drafts-and-versions"],
    ["Go back to the earlier version", "drafts-and-versions"],
    ["Apply this theme to my other drafts", "brand-and-style"],
    ["Make a draft from https://example.com/spring", "web-reading"],
    ["Open the brand panel", "workspace"],
  ])("routes %j to %s", (text, skillName) => {
    expect(route(text)).toContain(skillName);
  });
});
