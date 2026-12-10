import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleDocument } from "@flock/email-sdk";
import { MOCK_MODEL_HEADER, MODEL_RESPONSE_HEADER } from "@/lib/chat-contract";

/*
  POST /api/design-judge with the model, the screenshot, the shared budget
  and the demo lookup stubbed: what the route spends, when it refuses to,
  and what it hands back.
*/

const generateObjectMock = vi.hoisted(() => vi.fn());
const captureEmailScreenshotMock = vi.hoisted(() => vi.fn());
const reserveModelBudgetMock = vi.hoisted(() => vi.fn());
const resolveIsDemoDocumentMock = vi.hoisted(() => vi.fn());

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: generateObjectMock,
}));
vi.mock("@ai-sdk/google", () => ({ google: (modelId: string) => ({ modelId }) }));
vi.mock("@/lib/mcp/email-screenshot", () => ({
  captureEmailScreenshot: captureEmailScreenshotMock,
}));
vi.mock("@/lib/model-budget", () => ({ reserveModelBudget: reserveModelBudgetMock }));
vi.mock("../chat/demo-document", () => ({ resolveIsDemoDocument: resolveIsDemoDocumentMock }));

import { DESIGN_JUDGE_MODEL_ID, POST, resetDesignJudgeThrottle } from "./route";

const doc = createSampleDocument();
let sessionCounter = 0;

function judgeRequest({
  body = { document: doc },
  headers = {},
  sessionId = `session-${(sessionCounter += 1)}`,
}: {
  body?: unknown;
  headers?: Record<string, string>;
  sessionId?: string | null;
} = {}): Request {
  return new Request("http://localhost/api/design-judge", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sessionId === null ? {} : { cookie: `flock_session_id=${sessionId}` }),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
  delete process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE;
  resetDesignJudgeThrottle();
  generateObjectMock.mockReset();
  generateObjectMock.mockResolvedValue({
    object: {
      verdict: "fix",
      findings: [
        {
          severity: "high",
          issue: "The hero image is a grey placeholder box.",
          blockIds: ["img_g7h8", "img_nope"],
          suggestedFix: "Replace it with a real photo.",
        },
        {
          severity: "low",
          issue: "The divider is a little close to the image.",
          blockIds: ["div_i9j0"],
          suggestedFix: "Add padding above the divider.",
        },
      ],
    },
    usage: { inputTokens: 1800, outputTokens: 120, totalTokens: 1920 },
  });
  captureEmailScreenshotMock.mockReset();
  captureEmailScreenshotMock.mockResolvedValue({
    base64: "aGVsbG8=",
    mimeType: "image/jpeg",
    widthPx: 1360,
    heightPx: 2400,
    isTruncated: false,
  });
  reserveModelBudgetMock.mockReset();
  reserveModelBudgetMock.mockResolvedValue({ isAllowed: true });
  resolveIsDemoDocumentMock.mockReset();
  resolveIsDemoDocumentMock.mockResolvedValue(false);
});

afterEach(() => {
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  delete process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE;
  vi.restoreAllMocks();
});

describe("POST /api/design-judge — a real review", () => {
  it("renders, photographs and judges the email, then returns the normalized review", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const response = await POST(
      judgeRequest({ body: { document: doc, documentId: "doc_1", brand: { name: "Trailhead" } } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get(MODEL_RESPONSE_HEADER)).toBe(DESIGN_JUDGE_MODEL_ID);
    expect(await response.json()).toEqual({
      isChecked: true,
      review: {
        verdict: "fix",
        findings: [
          {
            severity: "high",
            issue: "The hero image is a grey placeholder box.",
            blockIds: ["img_g7h8"],
            suggestedFix: "Replace it with a real photo.",
          },
          {
            severity: "low",
            issue: "The divider is a little close to the image.",
            blockIds: ["div_i9j0"],
            suggestedFix: "Add padding above the divider.",
          },
        ],
      },
    });

    expect(captureEmailScreenshotMock).toHaveBeenCalledTimes(1);
    const screenshotArgs = captureEmailScreenshotMock.mock.calls[0]![0] as { html: string; width: string };
    expect(screenshotArgs.width).toBe("desktop");
    expect(screenshotArgs.html).toContain("Welcome to Flock");

    expect(reserveModelBudgetMock).toHaveBeenCalledWith({ priority: "agent" });
    expect(generateObjectMock).toHaveBeenCalledTimes(1);
    const call = generateObjectMock.mock.calls[0]![0] as {
      model: { modelId: string };
      system: string;
      maxRetries: number;
      messages: { role: string; content: { type: string; text?: string; data?: string; mediaType?: string }[] }[];
    };
    expect(call.model.modelId).toBe("gemini-3.5-flash-lite");
    expect(call.maxRetries).toBe(0);
    expect(call.system).toContain("Mixed alignment inside one section");
    const [textPart, imagePart] = call.messages[0]!.content;
    expect(textPart!.text).toContain("<email-outline>");
    expect(textPart!.text).toContain("sec_a1b2 section");
    expect(textPart!.text).toContain("img_g7h8 image");
    expect(textPart!.text).toContain('This email is for the brand "Trailhead".');
    expect(imagePart).toEqual({ type: "file", mediaType: "image/jpeg", data: "aGVsbG8=" });

    const record = logSpy.mock.calls
      .map(([line]) => (typeof line === "string" ? line : ""))
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((parsed) => parsed?.tag === "flock.designJudge.request");
    expect(record).toMatchObject({
      model: "gemini-3.5-flash-lite",
      usage: { inputTokens: 1800, outputTokens: 120, totalTokens: 1920 },
      verdict: "fix",
      findingCount: 2,
    });
    expect(typeof record!.durationMs).toBe("number");
    expect(typeof record!.renderMs).toBe("number");
    expect(typeof record!.modelMs).toBe("number");
  });

  it("throttles a second judge from the same session", async () => {
    await POST(judgeRequest({ sessionId: "same" }));
    const second = await POST(judgeRequest({ sessionId: "same" }));
    expect(await second.json()).toEqual({ isChecked: false, reason: "throttled" });
    expect(generateObjectMock).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/design-judge — when it spends nothing", () => {
  it("is off when the flag says false", async () => {
    process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE = "false";
    const response = await POST(judgeRequest());
    expect(await response.json()).toEqual({ isChecked: false, reason: "disabled" });
    expect(captureEmailScreenshotMock).not.toHaveBeenCalled();
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it("refuses bad JSON and invalid documents", async () => {
    expect((await POST(judgeRequest({ body: "{nope" }))).status).toBe(400);
    expect((await POST(judgeRequest({ body: { document: { root: 1 } } }))).status).toBe(400);
    const orphaned = { ...doc, txt_zzzz: { ...doc.txt_e5f6!, id: "txt_zzzz", parentId: "sec_zzzz" } };
    const broken = await POST(judgeRequest({ body: { document: orphaned } }));
    expect(broken.status).toBe(400);
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it("refuses a caller without a studio session", async () => {
    const response = await POST(judgeRequest({ sessionId: null }));
    expect(response.status).toBe(401);
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it.each([
    { name: "the client asks for the mock", requestInput: { headers: { [MOCK_MODEL_HEADER]: "1" } }, isDemo: false, hasKey: true },
    { name: "the document is a demo", requestInput: {}, isDemo: true, hasKey: true },
    { name: "there is no model key", requestInput: {}, isDemo: false, hasKey: false },
  ])("skips as mock when $name", async ({ requestInput, isDemo, hasKey }) => {
    resolveIsDemoDocumentMock.mockResolvedValue(isDemo);
    if (!hasKey) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const response = await POST(judgeRequest(requestInput));
    expect(await response.json()).toEqual({ isChecked: false, reason: "mock" });
    expect(reserveModelBudgetMock).not.toHaveBeenCalled();
    expect(captureEmailScreenshotMock).not.toHaveBeenCalled();
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it("skips when the shared budget refuses, before rendering anything", async () => {
    reserveModelBudgetMock.mockResolvedValue({ isAllowed: false, reason: "budget-low", retryAfterMs: 1000 });
    const response = await POST(judgeRequest());
    expect(await response.json()).toEqual({ isChecked: false, reason: "budget" });
    expect(captureEmailScreenshotMock).not.toHaveBeenCalled();
    expect(generateObjectMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/design-judge — failures are skips, never errors", () => {
  it("answers render_failed when the screenshot fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    captureEmailScreenshotMock.mockRejectedValue(new Error("no chromium"));
    const response = await POST(judgeRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isChecked: false, reason: "render_failed" });
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it("answers model_failed when the model call throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    generateObjectMock.mockRejectedValue(new Error("timeout"));
    const response = await POST(judgeRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isChecked: false, reason: "model_failed" });
  });
});
