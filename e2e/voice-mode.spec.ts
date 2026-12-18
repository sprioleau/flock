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
});
