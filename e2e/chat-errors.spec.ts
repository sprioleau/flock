import { expect, test, type Page } from "@playwright/test";
import {
  getCanvasRoot,
  getChatComposer,
  getChatSendButton,
  leaveDemoNarration,
  openDemoDocument,
  suppressOnboardingTour,
} from "./support/studio";

/*
  The chat error card for a refused request. /api/chat is answered by
  page.route, so no turn reaches the server or any model: the card is
  rendered from exactly the JSON the route sends on prod.
*/

const OUT_OF_CREDITS_MESSAGE =
  "You've used today's AI allowance.";

async function openStudio(page: Page): Promise<void> {
  await suppressOnboardingTour(page);
  await page.route("**/api/personas**", (route) => route.abort());
  const documentId = await openDemoDocument(page);
  await leaveDemoNarration(page);
  await expect(getCanvasRoot(page, documentId)).toBeVisible();
}

async function sendPrompt(page: Page, prompt: string): Promise<void> {
  /*
    The chat panel starts collapsed on a fresh browser.
  */
  await page.getByRole("button", { name: /^Expand chat panel/ }).click();
  await getChatComposer(page).fill(prompt);
  await getChatSendButton(page).click();
}

test.describe("chat error card", () => {
  test("shows the server's out-of-credits message with its reset time and no Retry", async ({
    page,
  }) => {
    await openStudio(page);
    const resetAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
    await page.route("**/api/chat", (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({ error: "out_of_credits", message: OUT_OF_CREDITS_MESSAGE, resetAt }),
      }),
    );

    await sendPrompt(page, "Make the headline shorter");

    const card = page.getByRole("alert").filter({ hasText: OUT_OF_CREDITS_MESSAGE });
    await expect(card).toBeVisible();
    await expect(card).toContainText("It refills in about 3 hours.");
    await expect(card.getByRole("button", { name: "Copy error details" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(page.getByText("Something went wrong while responding.")).toHaveCount(0);
  });

  test("shows another refusal's server message and keeps Retry", async ({ page }) => {
    await openStudio(page);
    const message = "Flock couldn't read that request. Reload the page, then try again.";
    await page.route("**/api/chat", (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "invalid_request", message, issues: [] }),
      }),
    );

    await sendPrompt(page, "Make the headline shorter");

    const card = page.getByRole("alert").filter({ hasText: message });
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("falls back to the generic card for a non-JSON server error", async ({ page }) => {
    await openStudio(page);
    await page.route("**/api/chat", (route) =>
      route.fulfill({ status: 504, contentType: "text/html", body: "<html><body>Gateway Timeout</body></html>" }),
    );

    await sendPrompt(page, "Make the headline shorter");

    const card = page.getByRole("alert").filter({ hasText: "Something went wrong while responding." });
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("Gateway Timeout");
    await expect(card.getByRole("button", { name: "Retry" })).toBeVisible();
  });
});
