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
