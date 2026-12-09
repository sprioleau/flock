/*
  Agents are ON by default (owner decision, 2026-12): a visitor should see
  the human and agent collaboration immediately, not find it behind a
  setting. The editor applies this only while a browser has never stored a
  choice (enabled-personas.ts); the MCP review_email tool uses it when the
  agent names no personas. A plain module so server code can import it.
*/
export const DEFAULT_ENABLED_PERSONA_SLUGS: readonly string[] = [
  "builtin/styling-recommender",
  "builtin/tone-police",
];
