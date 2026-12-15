import "server-only";
import type { GetPromptResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { RegisterTools } from "./tool-kit";

/*
  MCP prompts: Claude Code lists them as slash commands (/mcp__flock__draft_email
  and so on). Each one returns a single user message that walks the agent
  through the right Flock tools in order. They carry no data and call nothing
  themselves, so they need no caller or ownership checks; every tool they name
  checks ownership when the agent calls it.

  Prompt arguments arrive as strings, so a field an agent could leave out is
  optional and the prompt says what to do when it is missing.
*/

function userMessage(text: string): GetPromptResult {
  return { messages: [{ role: "user", content: { type: "text", text } }] };
}

export function renderDraftEmailPrompt({ url, brief }: { url: string; brief: string | undefined }): string {
  const hasBrief = brief !== undefined && brief.trim().length > 0;
  return [
    `Design marketing email drafts in Flock for ${url}.`,
    hasBrief ? `The brief: ${brief.trim()}` : "No brief was given, so base the email on what the page is about.",
    "Do these steps in order:",
    `1. Call scrape_brand on ${url} to save the brand, then call get_brand_notes with its brand kit id and follow any notes.`,
    `2. Call read_web_page on ${url} and read it for the real offer, headline and copy. Use the page's own words.`,
    "3. Call list_section_templates if you need the section catalog.",
    "4. Call create_email_drafts with 2 to 3 genuinely different drafts (different structure and angle, not the same email reworded), passing the brand kit id. For example: a launch on a brand-color panel (hero-arch, image-trio), an editorial take (hero-collage or hero-split, image-rows, quote-portrait) and a sale led by a big headline (headline-product). Give each one call-to-action verb, repeated, and write in the brand notes' voice.",
    "5. Call open_live_view and offer to open the editor link beside the chat. Show the preview link too.",
    "6. Summarize how the drafts differ in one line each and ask which one to take further.",
  ].join("\n");
}

export function renderReviewAndFixPrompt({
  emailId,
  documentId,
}: {
  emailId: string | undefined;
  documentId: string | undefined;
}): string {
  const target =
    documentId !== undefined
      ? `the draft ${documentId}`
      : emailId !== undefined
        ? `the email ${emailId} (its first draft unless one is named)`
        : "the most recently updated email (call list_emails to find it)";
  return [
    `Review ${target} in Flock and fix what the review finds.`,
    "Do these steps in order:",
    "1. Call review_email on the draft. It costs a credit, so show the price and wait for the person's yes before calling again with the confirmationId.",
    "2. For each finding with suggestedEdits, pass those edits unchanged to edit_email, then call resolve_finding with action applied.",
    "3. For a finding without suggestedEdits, call get_email_outline, make the change with edit_email if it is clear, and otherwise ask the person.",
    "4. Dismiss a finding the person does not want with resolve_finding action dismiss.",
    "5. Call preview_email and show the preview link and the result. Say which findings you fixed and which you left.",
  ].join("\n");
}

export function renderAddressCommentsPrompt({ emailId }: { emailId: string }): string {
  return [
    `Work through the open comments on the Flock email ${emailId}.`,
    "Do these steps in order:",
    `1. Call list_comments with emailId ${emailId}.`,
    "2. For each comment, call get_email_outline for block ids if you need them, then make the change with edit_email.",
    "3. Call resolve_comment on that thread with resolution resolved and a one-sentence reply saying what changed. Use dismissed with a reply when no change is needed.",
    "4. If a comment is unclear, call reply_to_comment with a question and leave it open.",
    "5. Call open_live_view and show the preview link, then list what you changed per comment.",
  ].join("\n");
}

export function renderImportAndRebrandPrompt({
  url,
  html,
  brandKitId,
}: {
  url: string | undefined;
  html: string | undefined;
  brandKitId: string | undefined;
}): string {
  const source =
    html !== undefined && html.trim().length > 0
      ? "the HTML below"
      : url !== undefined && url.trim().length > 0
        ? `the email at ${url}`
        : "the email the person names (ask for a view-in-browser link or the HTML if none was given)";
  const brandStep =
    brandKitId !== undefined && brandKitId.trim().length > 0
      ? `Use the brand kit ${brandKitId}.`
      : "Call list_brands and use the brand the person means. If they named a website, call scrape_brand on it. If it is unclear, ask.";
  return [
    `Import ${source} into Flock and restyle it with a brand.`,
    "Do these steps in order:",
    "1. Call import_email with the html or the url. Report anything it says could not be carried over.",
    `2. ${brandStep}`,
    "3. Call get_brand_notes for that brand and follow the notes.",
    "4. Call use_brand with the email id and the brand kit id to restyle the imported draft.",
    "5. Call open_live_view and offer to open the editor. Show the preview link and the result.",
    ...(html !== undefined && html.trim().length > 0 ? ["", "HTML to import:", html] : []),
  ].join("\n");
}

export const registerFlockPrompts: RegisterTools = ({ server }) => {
  server.registerPrompt(
    "draft_email",
    {
      title: "Draft an email from a web page",
      description:
        "Scrape a brand, read a page and make 2 to 3 genuinely different email drafts, then open the live editor.",
      argsSchema: z.object({
        url: z.string().min(1).describe("The page the email is about, e.g. patagonia.com/sale."),
        brief: z.string().optional().describe("What the email should do, for whom, any offer or deadline."),
      }),
    },
    ({ url, brief }) => userMessage(renderDraftEmailPrompt({ url, brief })),
  );

  server.registerPrompt(
    "review_and_fix",
    {
      title: "Review a draft and fix the findings",
      description: "Run the persona review, apply the suggested edits, resolve the findings and show the preview link.",
      argsSchema: z.object({
        emailId: z.string().optional().describe("The email id from list_emails."),
        documentId: z.string().optional().describe("One draft's id. Use this or emailId."),
      }),
    },
    ({ emailId, documentId }) => userMessage(renderReviewAndFixPrompt({ emailId, documentId })),
  );

  server.registerPrompt(
    "address_comments",
    {
      title: "Address the comments on an email",
      description: "List the open comments, make each change with edit_email and resolve each thread with a short reply.",
      argsSchema: z.object({ emailId: z.string().min(1).describe("The email id from list_emails.") }),
    },
    ({ emailId }) => userMessage(renderAddressCommentsPrompt({ emailId })),
  );

  server.registerPrompt(
    "import_and_rebrand",
    {
      title: "Import an email and rebrand it",
      description: "Import an email from HTML or a view-in-browser link and restyle it with a brand kit.",
      argsSchema: z.object({
        url: z.string().optional().describe("Public link to the email as a web page. Use this or html."),
        html: z.string().optional().describe("The email's full HTML. Use this or url."),
        brandKitId: z.string().optional().describe("A brand kit id from list_brands."),
      }),
    },
    ({ url, html, brandKitId }) => userMessage(renderImportAndRebrandPrompt({ url, html, brandKitId })),
  );
};
