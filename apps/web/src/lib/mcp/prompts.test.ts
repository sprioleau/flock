import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { registerFlockPrompts } = await import("./prompts");

interface CapturedPrompt {
  config: { title?: string; description?: string; argsSchema?: { safeParse: (value: unknown) => { success: boolean } } };
  callback: (args: Record<string, unknown>) => { messages: Array<{ role: string; content: { type: string; text: string } }> };
}

function registerAll() {
  const prompts = new Map<string, CapturedPrompt>();
  const server = {
    registerPrompt: (...registration: [string, CapturedPrompt["config"], CapturedPrompt["callback"]]) => {
      prompts.set(registration[0], { config: registration[1], callback: registration[2] });
    },
  };
  registerFlockPrompts({ server, caller: {}, origin: "https://flock.test" } as never);
  return prompts;
}

function render(prompts: Map<string, CapturedPrompt>, [name, args]: [string, Record<string, unknown>]) {
  const result = prompts.get(name)!.callback(args);
  expect(result.messages).toHaveLength(1);
  expect(result.messages[0]!.role).toBe("user");
  return result.messages[0]!.content.text;
}

describe("Flock prompts", () => {
  it("lists the four slash commands, each with a title and description", () => {
    const prompts = registerAll();
    expect([...prompts.keys()].sort()).toEqual(["address_comments", "draft_email", "import_and_rebrand", "review_and_fix"]);
    for (const prompt of prompts.values()) {
      expect(prompt.config.title).toBeTruthy();
      expect(prompt.config.description).toBeTruthy();
    }
  });

  it("requires url for draft_email and emailId for address_comments, and nothing else", () => {
    const prompts = registerAll();
    const accepts = (name: string, args: unknown) => prompts.get(name)!.config.argsSchema!.safeParse(args).success;
    expect(accepts("draft_email", {})).toBe(false);
    expect(accepts("draft_email", { url: "acme.com" })).toBe(true);
    expect(accepts("address_comments", {})).toBe(false);
    expect(accepts("review_and_fix", {})).toBe(true);
    expect(accepts("import_and_rebrand", {})).toBe(true);
  });

  it("draft_email carries the url and brief and walks the tools in order", () => {
    const text = render(registerAll(), ["draft_email", { url: "acme.com/sale", brief: "Cyber week, 30% off" }]);
    expect(text).toContain("acme.com/sale");
    expect(text).toContain("Cyber week, 30% off");
    const order = ["scrape_brand", "get_brand_notes", "read_web_page", "create_email_drafts", "open_live_view"].map((tool) =>
      text.indexOf(tool),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("draft_email still works without a brief", () => {
    expect(render(registerAll(), ["draft_email", { url: "acme.com" }])).toContain("No brief was given");
  });

  it("review_and_fix names the draft it was given and asks before spending the credit", () => {
    const prompts = registerAll();
    expect(render(prompts, ["review_and_fix", { documentId: "doc_9" }])).toContain("doc_9");
    const text = render(prompts, ["review_and_fix", { emailId: "email_3" }]);
    expect(text).toContain("email_3");
    expect(text).toContain("confirmationId");
    expect(text).toContain("resolve_finding");
  });

  it("address_comments lists, edits and resolves for the given email", () => {
    const text = render(registerAll(), ["address_comments", { emailId: "email_3" }]);
    expect(text).toContain("list_comments with emailId email_3");
    expect(text.indexOf("edit_email")).toBeLessThan(text.indexOf("resolve_comment"));
  });

  it("import_and_rebrand includes the html to import, and the brand kit when given", () => {
    const prompts = registerAll();
    const withHtml = render(prompts, ["import_and_rebrand", { html: "<table>hi</table>", brandKitId: "kit_1" }]);
    expect(withHtml).toContain("<table>hi</table>");
    expect(withHtml).toContain("Use the brand kit kit_1");
    const withUrl = render(prompts, ["import_and_rebrand", { url: "https://x.test/view" }]);
    expect(withUrl).toContain("https://x.test/view");
    expect(withUrl).toContain("list_brands");
  });
});
