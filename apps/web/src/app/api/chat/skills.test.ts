import { createDemoDocument } from "@flock/email-sdk";
import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  buildSkillsStaticInstructions,
  CHAT_SKILLS,
  CORE_TOOL_NAMES,
  createLoadSkillTool,
  getActiveToolNames,
  getSkillsLoadedByToolCalls,
  routeSkills,
} from "./skills";
import { buildSystemContext } from "./system-context";
import { buildChatTools } from "./tools";

function buildRegistryToolNames(): string[] {
  const { tools } = buildChatTools({
    writer: { write: () => {}, merge: () => {}, onError: undefined } as never,
    actionContext: { caller: "tool", authorId: "test", author: "agent", batchId: "b" } as never,
    doc: createDemoDocument(),
    sessionId: null,
    isUsingMockModel: true,
  });
  return Object.keys(tools);
}

describe("skills packaging", () => {
  it("puts every chat tool in the core or in exactly one skill", () => {
    /*
      A tool added to the registry but to no skill would be unreachable in the
      skills pipeline; one in two skills would load twice.
    */
    for (const toolName of buildRegistryToolNames()) {
      const ownerCount =
        CHAT_SKILLS.filter((skill) => skill.toolNames.includes(toolName)).length +
        (CORE_TOOL_NAMES.includes(toolName) ? 1 : 0);
      expect({ toolName, ownerCount }).toEqual({ toolName, ownerCount: 1 });
    }
  });

  it("names only tools that exist", () => {
    const registryToolNames = new Set(buildRegistryToolNames());
    const namedToolNames = [...CORE_TOOL_NAMES, ...CHAT_SKILLS.flatMap((skill) => skill.toolNames)];
    expect(namedToolNames.filter((name) => !registryToolNames.has(name))).toEqual([]);
  });

  it("swaps the full tool guidance for a shorter core prompt with the skill list", () => {
    const { staticInstructions } = buildSystemContext({ doc: createDemoDocument() });
    const skillsInstructions = buildSkillsStaticInstructions(staticInstructions);
    expect(skillsInstructions.length).toBeLessThan(staticInstructions.length * 0.8);
    for (const skill of CHAT_SKILLS) {
      expect(skillsInstructions).toContain(`- ${skill.name}:`);
    }
  });
});

describe("skill loading", () => {
  it("pre-routes from the latest user message only", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Make the brand colors warmer" },
      { role: "assistant", content: "Done." },
      { role: "user", content: "Now put the two buttons side by side" },
    ];
    expect(routeSkills(messages)).toEqual(["layout"]);
  });

  it("keeps skills loaded by earlier loadSkill calls in the thread", () => {
    const messages: ModelMessage[] = [
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "1",
            toolName: "loadSkill",
            input: { names: ["images", "bogus"] },
          },
        ],
      },
    ];
    expect(getSkillsLoadedByToolCalls(messages)).toEqual(["images"]);
  });

  it("turns a skill's tools on when loaded and reports unknown names", async () => {
    const loadedSkillNames = new Set<string>();
    expect(getActiveToolNames(loadedSkillNames)).not.toContain("listAssets");
    const loadSkill = createLoadSkillTool(loadedSkillNames);
    const result = await loadSkill.execute?.(
      { names: ["images", "nope"] },
      { toolCallId: "1", messages: [], context: {} } as never,
    );
    expect(getActiveToolNames(loadedSkillNames)).toContain("listAssets");
    expect(result).toMatchObject({ loaded: ["images"], unknown: ["nope"] });
    expect((result as { instructions: string }).instructions).toContain("Skill: images");
  });
});

describe("image generation through the agent", () => {
  it("routes image requests to the images skill", () => {
    for (const text of [
      "Generate an image of a latte on a wooden table for the hero",
      "Make a new illustration for the second section",
      "Swap the banner for a summer graphic",
    ]) {
      expect(routeSkills([{ role: "user", content: text }])).toContain("images");
    }
  });

  it("turns on generateImage once the images skill is loaded", () => {
    expect(getActiveToolNames([])).not.toContain("generateImage");
    expect(getActiveToolNames(["images"])).toContain("generateImage");
  });
});
