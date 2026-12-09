# Flock MCP server changelog

The version is `MCP_SERVER_VERSION` in `config.ts`, sent to every client as `serverInfo.version`.

- **Major:** a tool is removed or renamed, or an existing call would break (a new required input, a removed input).
- **Minor:** a new tool or a new optional input.
- **Patch:** descriptions, messages, fixes and speed.

Every tool surface change also regenerates `src/app/api/mcp/mcp-tool-manifest.json`:

```bash
UPDATE_MCP_MANIFEST=1 pnpm vitest run src/app/api/mcp/route.test.ts
```

## 1.0.1 (2026-12-09)

- Slow tools stream live progress (`notifications/progress`) when the client sends a progressToken: plain-language steps from `PROGRESS_STEPS` in `progress.ts`, a step total, and a heartbeat every 4 seconds with the time elapsed during long waits.

## 1.0.0 (2026-12-09)

First production release. On by default; set `FLOCK_MCP_ENABLED=false` to turn it off.

- Brand and content: `scrape_brand` and `read_web_page`.
- Drafts: `create_email_drafts`, `list_section_templates`, `preview_email` and `get_email_outline`.
- Editing: `edit_email` and `get_edit_schema`.
- Sending: `send_test_email`, only to the signed-in person.
- Images: `generate_images`, `apply_image` and `upload_image`. Generated candidates wait in Vercel's Runtime Cache for 30 minutes and only the applied one is stored.

## 0.1.0 (2026-12-08)

Development slice behind `FLOCK_MCP_ENABLED=true`.
