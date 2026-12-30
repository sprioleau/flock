import { expect, test, type Page } from "@playwright/test";
import { installFakeSpeech, speak } from "./support/fake-speech";
import {
  expectEditorSettled,
  getCanvasRoot,
  getChatComposer,
  leaveDemoNarration,
  MOCK_MODEL_ID,
  MODEL_RESPONSE_HEADER,
  openDemoDocument,
  suppressOnboardingTour,
} from "./support/studio";

/*
  Voice mode, end to end, at zero cost.

  Every agent turn here runs on a /demo document, which forces the
  deterministic mock model server-side (see chat-ops.spec.ts for the whole
  argument). Speech comes from a scripted recogniser (support/fake-speech.ts)
  because headless Chrome cannot hear.

  The mode is behind a flag. PostHog has no token in this suite, so the
  per-browser override is what turns it on, the same switch `?voice=on`
  writes on a preview deploy.
*/

const VOICE_OVERRIDE_STORAGE_KEY = "flock:voice-mode-override";

/*
  A sentence the instant matcher leaves alone and the mock model acts on.
*/
const SPOKEN_AGENT_COMMAND = "please undo that last change for me";

async function openStudio(page: Page, input: { isVoiceModeEnabled: boolean }): Promise<string> {
  await suppressOnboardingTour(page);
  await installFakeSpeech(page);
  if (input.isVoiceModeEnabled) {
    await page.addInitScript((key: string) => {
      window.localStorage.setItem(key, "on");
    }, VOICE_OVERRIDE_STORAGE_KEY);
  }
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
  return documentId;
}

async function turnVoiceModeOn(page: Page): Promise<void> {
  await page.getByTestId("voice-mode-on").click();
  await expect(page.getByTestId("voice-bar")).toBeVisible();
}

/*
  One spoken command: hold the talk key, say it, let go.
*/
async function say(page: Page, text: string): Promise<void> {
  await page.keyboard.down("Space");
  await expect(page.getByTestId("voice-bar")).toHaveAttribute("data-phase", "listening");
  await speak(page, text);
  await page.keyboard.up("Space");
}

test.describe("voice mode", () => {
  test("does not exist while its flag is off", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: false });
    await expect(page.getByTestId("voice-mode-layer")).toHaveCount(0);
    /*
      The talk key is an ordinary key again: holding it opens no microphone.
    */
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    expect(await page.evaluate(() => (window as unknown as { __fakeSpeech: unknown }).__fakeSpeech)).toBeNull();
  });

  test("turning it on folds the chat away and says it is the same agent", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    const chatPanel = page.getByTestId("chat-panel");
    await page.evaluate(() => {
      window.localStorage.setItem("flock:panel-preferences", JSON.stringify({ isChatPanelExpanded: true }));
    });
    await page.reload();
    await expect(chatPanel).toHaveAttribute("data-expanded", "true");

    await turnVoiceModeOn(page);
    await expect(chatPanel).toHaveAttribute("data-expanded", "false");
    await expect(page.getByTestId("voice-bar-notice")).toContainText("Same Flock agent");

    await page.getByTestId("voice-bar-off").click();
    await expect(page.getByTestId("voice-bar")).toHaveCount(0);
    await expect(page.getByTestId("voice-mode-on")).toBeVisible();
  });

  test("an instant command runs without a model and is timed", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);

    const chatRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/chat")) {
        chatRequests.push(request.url());
      }
    });

    const zoomIndicator = page.getByTestId("canvas-zoom-indicator");
    const zoomBefore = await zoomIndicator.textContent();
    await say(page, "zoom in");
    await expect(page.getByTestId("voice-bar-notice")).toHaveAttribute("data-tone", "done");
    await expect(zoomIndicator).not.toHaveText(zoomBefore ?? "");

    await say(page, "dark mode");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await say(page, "light mode");
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    expect(chatRequests).toHaveLength(0);

    /*
      The timing panel: every stage of the last command, and its words.
    */
    await page.getByTestId("voice-timing-chip").click();
    const panel = page.getByTestId("voice-timing-panel");
    await expect(panel).toContainText("“light mode”");
    await expect(panel.getByTestId("voice-timing-path")).toContainText("Instant");
    await expect(panel.getByTestId("voice-timing-recent").locator("li")).toHaveText([/dark mode/, /zoom in/]);
    await expect(panel.getByTestId("voice-timing-words").locator("li")).toHaveCount(2);
    for (const stage of ["finalize", "route", "action", "paint"]) {
      await expect(panel.getByTestId(`voice-timing-stage-${stage}`)).toContainText(/\d+ ms/);
    }
  });

  test("anything else goes to the Flock agent and lands in the chat thread", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);

    const chatResponse = page.waitForResponse((response) => response.url().includes("/api/chat"));
    /*
      Not one of the instant phrases, so it is the agent's to handle. The
      mock model answers any message that mentions undo with its undo tool,
      which the browser runs, so the whole path to a change is exercised.
    */
    await say(page, SPOKEN_AGENT_COMMAND);
    const response = await chatResponse;
    expect(response.headers()[MODEL_RESPONSE_HEADER]).toBe(MOCK_MODEL_ID);
    expect(response.request().postDataJSON()).toMatchObject({ inputMode: "voice" });

    /*
      The agent's answer comes back to the bar.
    */
    const notice = page.getByTestId("voice-bar-notice");
    await expect(notice).toHaveAttribute("data-tone", "done");
    await expect(notice).not.toHaveText("");
    await expectEditorSettled(page);

    await page.getByTestId("voice-timing-chip").click();
    const panel = page.getByTestId("voice-timing-panel");
    await expect(panel.getByTestId("voice-timing-path")).toContainText("Agent");
    await expect(panel.getByTestId("voice-timing-stage-action")).toContainText(/\d+(\.\d+)? m?s/);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    /*
      One agent: the spoken command is in the chat thread, like a typed one.
    */
    await say(page, "open chat");
    const chatPanel = page.getByTestId("chat-panel");
    await expect(chatPanel).toHaveAttribute("data-expanded", "true");
    await expect(chatPanel.getByText(SPOKEN_AGENT_COMMAND).first()).toBeVisible();
  });

  test("a command spoken while the agent is busy still arrives as speech", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);

    const voiceFlags: unknown[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/chat") && request.method() === "POST") {
        const body = request.postDataJSON() as { inputMode?: unknown; trigger?: unknown };
        if (body.trigger === "submit-message") {
          voiceFlags.push(body.inputMode);
        }
      }
    });
    await say(page, SPOKEN_AGENT_COMMAND);
    /*
      Straight over the first, before its turn can have finished.
    */
    await say(page, "now redo that change please");
    await expect.poll(() => voiceFlags, { timeout: 30_000 }).toEqual(["voice", "voice"]);
    await expect(page.getByTestId("voice-bar-notice")).toHaveAttribute("data-tone", "done");
  });

  test("typing is never taken for talking", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);
    await say(page, "open chat");
    await expect(page.getByTestId("chat-panel")).toHaveAttribute("data-expanded", "true");
    const composer = getChatComposer(page);
    await composer.click();
    await page.keyboard.type("two words");
    await expect(composer).toHaveValue("two words");
    await expect(page.getByTestId("voice-bar")).toHaveAttribute("data-phase", "idle");
  });

  test("Escape cancels a hold and nothing is sent", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);
    let chatRequestCount = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/chat")) {
        chatRequestCount += 1;
      }
    });
    await page.keyboard.down("Space");
    await speak(page, "delete everything");
    await page.keyboard.press("Escape");
    await page.keyboard.up("Space");
    await expect(page.getByTestId("voice-bar-notice")).toHaveText("Cancelled");
    await expect(page.getByTestId("voice-bar")).toHaveAttribute("data-phase", "idle");
    /*
      Long enough for a send to have left, had the cancel not held.
    */
    await page.waitForTimeout(1500);
    expect(chatRequestCount).toBe(0);
    await say(page, "open chat");
    await expect(page.getByTestId("chat-panel").getByText("delete everything")).toHaveCount(0);
  });

  test("a command across two drafts edits the one named last and carries what was pointed at", async ({ page }) => {
    const firstDocumentId = await openStudio(page, { isVoiceModeEnabled: true });
    /*
      A second draft beside the first, the way a person makes one.
    */
    await getCanvasRoot(page, firstDocumentId)
      .locator("xpath=ancestor::*[@data-testid='draft-frame']")
      .getByRole("button", { name: /^Draft actions for / })
      .click();
    await page.getByRole("menu", { name: /^Draft actions for / }).getByRole("menuitem", { name: "Duplicate draft" }).click();
    const frames = page.getByTestId("draft-frame");
    await expect(frames).toHaveCount(2);
    const secondDocumentId = await frames.nth(1).getAttribute("data-document-id");
    expect(secondDocumentId).not.toBeNull();
    expect(secondDocumentId).not.toBe(firstDocumentId);
    await page.getByTestId("canvas-zoom-out").click();
    await page.getByTestId("canvas-zoom-out").click();

    await turnVoiceModeOn(page);
    const imageIn = (documentId: string) =>
      page.locator(`[data-testid='draft-frame'][data-document-id='${documentId}'] [data-block-type='image']`).first();
    const pointAt = async (documentId: string) => {
      const box = await imageIn(documentId).boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    };

    /*
      "Use this image [pointing into the first draft] over here, side by
      side with this image [pointing into the second]". The pointer moves
      while the words are still coming, as it does for a person.
    */
    const chatRequest = page.waitForRequest(
      (request) => request.url().includes("/api/chat") && request.method() === "POST",
    );
    await pointAt(firstDocumentId);
    await page.keyboard.down("Space");
    await expect(page.getByTestId("voice-bar")).toHaveAttribute("data-phase", "listening");
    await speak(page, "use this image");
    await pointAt(secondDocumentId!);
    await speak(page, "and put it side by side with this image");
    await page.keyboard.up("Space");

    const body = (await chatRequest).postDataJSON() as {
      documentId: string;
      inputMode: string;
      canvasDrafts: { documentId: string; name: string }[];
      spokenReferences: { phrase: string; documentId: string; blockId?: string; markup?: string }[];
    };
    /*
      The draft named last is the one being changed, and it became the
      active draft first.
    */
    expect(body.documentId).toBe(secondDocumentId);
    expect(body.inputMode).toBe("voice");
    expect(body.canvasDrafts.map((draft) => draft.documentId)).toEqual([firstDocumentId, secondDocumentId]);
    /*
      "this image", then "it" (the same image), then the second "this image".
    */
    const source = body.spokenReferences[0];
    const destination = body.spokenReferences.at(-1);
    expect(source?.documentId).toBe(firstDocumentId);
    expect(source?.markup).toMatch(/^<image /);
    expect(destination?.documentId).toBe(secondDocumentId);
    expect(destination?.markup).toBeUndefined();
  });

  test("acts while the key is still held, one phrase per pause", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);
    const voiceBar = page.getByTestId("voice-bar");
    const zoomIndicator = page.getByTestId("canvas-zoom-indicator");
    const zoomBefore = await zoomIndicator.textContent();
    const chatBodies: { messages: { parts: { text?: string }[] }[]; inputMode?: string }[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/chat") && request.method() === "POST") {
        const body = request.postDataJSON() as { trigger?: string; messages: { role: string }[] };
        /*
          New messages only, not the same turn's tool-result rounds.
        */
        if (body.trigger === "submit-message" && body.messages.at(-1)?.role === "user") {
          chatBodies.push(body as never);
        }
      }
    });

    await page.keyboard.down("Space");
    await expect(voiceBar).toHaveAttribute("data-phase", "listening");
    await speak(page, "zoom in");
    /*
      The pause after an instant command: it runs with the key still down.
    */
    await expect(zoomIndicator).not.toHaveText(zoomBefore ?? "", { timeout: 3000 });
    await expect(voiceBar).toHaveAttribute("data-phase", "listening");

    await speak(page, SPOKEN_AGENT_COMMAND);
    /*
      The longer pause after anything else: it goes to the agent, still
      without letting go, and carries only the words after "zoom in".
    */
    await expect.poll(() => chatBodies.length, { timeout: 5000 }).toBe(1);
    await expect(voiceBar).toHaveAttribute("data-phase", "listening");
    const lastMessage = chatBodies[0]?.messages.at(-1);
    expect(lastMessage?.parts.map((part) => part.text ?? "").join("")).toBe(SPOKEN_AGENT_COMMAND);
    expect(chatBodies[0]?.inputMode).toBe("voice");
    /*
      Every spoken command is in one arm of the slimmer-prompt experiment.
    */
    expect(["full", "slim"]).toContain((chatBodies[0] as { voicePromptVariant?: string }).voicePromptVariant);

    await page.keyboard.up("Space");
    /*
      Nothing was left unsaid at release, so nothing more is sent.
    */
    await expect(page.getByTestId("voice-bar-notice")).toHaveAttribute("data-tone", "done");
    expect(chatBodies).toHaveLength(1);
  });

  test("a looping recogniser never floods the bar, and the bar stays three lines tall", async ({ page }) => {
    await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);
    const transcript = page.getByTestId("voice-bar-transcript");

    await page.keyboard.down("Space");
    await expect(page.getByTestId("voice-bar")).toHaveAttribute("data-phase", "listening");
    /*
      What Chrome's on-device model produced from "zoom in … undo" when it
      looped on boosted phrases.
    */
    await speak(page, `${"ignore that ".repeat(30)}${"undo ".repeat(40)}it`);
    await expect(transcript).toHaveText("ignore that undo it");

    /*
      A genuinely long hold: the bar keeps the newest words in three lines.
    */
    await speak(
      page,
      "and then make the heading in the first section much larger and change its colour to a deep navy blue and after that move the button under the image so it sits right below the picture with some space above it",
    );
    const box = await transcript.boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(73);
    await expect(transcript).toHaveAttribute("data-clipped", "true");
    await page.screenshot({ path: test.info().outputPath("long-hold-bar.png") });
    await page.keyboard.press("Escape");
    await page.keyboard.up("Space");
  });

  test("block commands act on what is pointed at, with no model", async ({ page }) => {
    const documentId = await openStudio(page, { isVoiceModeEnabled: true });
    await turnVoiceModeOn(page);
    const chatRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/chat") && request.method() === "POST") {
        chatRequests.push(request.url());
      }
    });
    const canvas = getCanvasRoot(page, documentId);
    const image = canvas.locator("[data-block-type='image']").first();
    const imageId = await image.getAttribute("data-block-id");
    const pointAt = async (locator: ReturnType<typeof canvas.locator>) => {
      const box = await locator.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    };
    const notice = page.getByTestId("voice-bar-notice");

    await pointAt(image);
    await say(page, "make this two columns");
    await expect(notice).toHaveText("Made two columns");
    const row = canvas.locator(`[data-block-type='row']:has([data-block-id='${imageId}'])`);
    await expect(row.locator("[data-block-type='image']")).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath("two-columns.png") });

    await say(page, "undo");
    await expect(notice).toHaveText("Undone");
    await expect(row).toHaveCount(0);

    const sections = canvas.locator("[data-block-type='section']");
    const secondSectionId = await sections.nth(1).getAttribute("data-block-id");
    await pointAt(sections.nth(1));
    await say(page, "move this section up");
    await expect(notice).toHaveText("Moved up");
    await expect(sections.first()).toHaveAttribute("data-block-id", secondSectionId!);

    await pointAt(sections.first());
    await say(page, "delete this section");
    await expect(notice).toHaveText("Deleted");
    await expect(canvas.locator(`[data-block-id='${secondSectionId}']`)).toHaveCount(0);

    expect(chatRequests).toHaveLength(0);
  });
});
