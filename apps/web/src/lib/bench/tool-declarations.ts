import { toAISDKToolDefinitions, type EmailDocument } from "@flock/email-sdk";
import { asSchema, type Tool } from "ai";
import { chatActionRegistry } from "@/app/api/chat/registry";
import { toModelInputSchema } from "@/app/api/chat/model-schema";
import {
  createEditTool,
  createMarkupLoadSkillTool,
  createReadBlockTool,
  MARKUP_SKILLS,
  TOOLS_REPLACED_BY_EDIT,
  getMarkupActiveToolNames,
  sortByMarkupToolOrder,
} from "@/app/api/chat/markup-variant";
import { EDIT_TOOL_NAME, READ_BLOCK_TOOL_NAME } from "@flock/markup";
import { LOAD_SKILL_TOOL_NAME } from "@/app/api/chat/skills";

/*
  The tool declarations the markup variant advertises to the model, built
  without a stream writer or any network.

  buildChatTools (app/api/chat/tools.ts) needs a live UI-message writer only
  to wire execute functions, which declarations do not carry. What the
  provider sees per tool is its name, description and JSON Schema, and those
  come from the same two sources here: the registry's definitions through
  toModelInputSchema, plus the three tools the markup variant adds.

  Order matters for prefix caching, so it mirrors pipeline.ts: the fixed
  markup order (core tools, loadSkill, then skill tools; see
  MARKUP_TOOL_ORDER).
*/

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: unknown;
}

function declarationFromTool(name: string, tool: Tool): ToolDeclaration {
  return {
    name,
    description: typeof tool.description === "string" ? tool.description : "",
    parameters: asSchema(tool.inputSchema).jsonSchema,
  };
}

/*
  Every tool the markup pipeline could ever offer, in pipeline order.
*/
export function buildAllMarkupToolDeclarations(doc: EmailDocument): ToolDeclaration[] {
  const registryDeclarations = toAISDKToolDefinitions(chatActionRegistry)
    .filter((definition) => !TOOLS_REPLACED_BY_EDIT.has(definition.name))
    .map((definition) => ({
      name: definition.name,
      description: definition.description,
      parameters: toModelInputSchema(definition.inputSchema, { toolName: definition.name }).jsonSchema,
    }));
  return sortByMarkupToolOrder(
    [
      ...registryDeclarations,
      declarationFromTool(EDIT_TOOL_NAME, createEditTool()),
      declarationFromTool(READ_BLOCK_TOOL_NAME, createReadBlockTool(doc)),
      declarationFromTool(LOAD_SKILL_TOOL_NAME, createMarkupLoadSkillTool(new Set())),
    ],
    (declaration) => declaration.name,
  );
}

/*
  What a repair round declared BEFORE it was narrowed to the failed tool: every
  registry action (buildChatTools' schemaOnlyTools), the markup-replaced ones
  included. Kept so the scoreboard can show the saving.
*/
export function buildAllRegistryDeclarations(): ToolDeclaration[] {
  return toAISDKToolDefinitions(chatActionRegistry).map((definition) => ({
    name: definition.name,
    description: definition.description,
    parameters: toModelInputSchema(definition.inputSchema, { toolName: definition.name }).jsonSchema,
  }));
}

/*
  The declarations active for one request, in the order the SDK keeps.
*/
export function pickActiveDeclarations(
  all: readonly ToolDeclaration[],
  activeToolNames: readonly string[],
): ToolDeclaration[] {
  const active = new Set(activeToolNames);
  return all.filter((declaration) => active.has(declaration.name));
}

export function serializeToolDeclarations(declarations: readonly ToolDeclaration[]): string {
  return JSON.stringify(declarations);
}

export function getCoreToolNames(): string[] {
  return getMarkupActiveToolNames([]);
}

export function getSkillToolNames(skillName: string): string[] {
  return [...(MARKUP_SKILLS.find((skill) => skill.name === skillName)?.toolNames ?? [])];
}
