import { createStarterDocument, type BlockId, type EmailDocument, type GenerateImageCommand } from "@flock/email-sdk";
import { describe, expect, it, vi } from "vitest";
import { fulfillGenerateImageCommand } from "./generate-image-command";

/*
  The agent's generateImage on the Flows image model: what it charges, when
  it refuses, and what it hands the model. The generator is stubbed; the
  billing decision and the target check run for real.
*/

const CLOUDFLARE_ENV = { CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "token" };

function documentWithImage(): { doc: EmailDocument; imageId: BlockId; textId: BlockId } {
  const doc = createStarterDocument();
  const blocks = Object.values(doc);
  const image = blocks.find((block) => block.type === "image");
  const text = blocks.find((block) => block.type === "text");
  if (image === undefined || text === undefined) {
    throw new Error("the starter document needs an image block and a text block");
  }
  return { doc, imageId: image.id, textId: text.id };
}

function stubGenerate() {
  return vi.fn<
    (input: { referenceImageUrls?: readonly string[]; isMockForced?: boolean }) => Promise<{
      isOk: true;
      images: { src: string; alt: string }[];
      failedCount: number;
    }>
  >(async () => ({
    isOk: true as const,
    images: [{ src: "https://files.example/generated.png", alt: "a fox" }],
    failedCount: 0,
  }));
}

describe("fulfillGenerateImageCommand", () => {
  it("charges one Flows image's credits, then fills the block with the stored image", async () => {
    const { doc, imageId } = documentWithImage();
    const chargeImageCredits = vi.fn<(amount: number) => Promise<{ isAllowed: boolean; message: string }>>(async () => ({
      isAllowed: true,
      message: "",
    }));
    const generate = stubGenerate();
    const command: GenerateImageCommand = {
      type: "generateImage",
      blockId: imageId,
      prompt: "a fox",
      referenceImageUrls: ["https://files.example/ref.png"],
    };

    const fulfilled = await fulfillGenerateImageCommand({
      command,
      doc,
      sessionId: "session_me",
      isUsingMockModel: false,
      brandGenerationContext: null,
      chargeImageCredits,
      generate,
      env: CLOUDFLARE_ENV,
    });

    expect(chargeImageCredits).toHaveBeenCalledWith(3);
    expect(generate.mock.calls[0]![0].referenceImageUrls).toEqual(["https://files.example/ref.png"]);
    expect(fulfilled).toEqual({ ...command, src: "https://files.example/generated.png", alt: "a fox" });
  });

  it("refuses without generating when the person is out of credits", async () => {
    const { doc, imageId } = documentWithImage();
    const generate = stubGenerate();

    await expect(
      fulfillGenerateImageCommand({
        command: { type: "generateImage", blockId: imageId, prompt: "a fox" },
        doc,
        sessionId: null,
        isUsingMockModel: false,
        brandGenerationContext: null,
        chargeImageCredits: async () => ({ isAllowed: false, message: "You're out of credits for today." }),
        generate,
        env: CLOUDFLARE_ENV,
      }),
    ).rejects.toThrow("You're out of credits for today.");
    expect(generate).not.toHaveBeenCalled();
  });

  it("makes a free mock image on a mock chat turn", async () => {
    const { doc, imageId } = documentWithImage();
    const chargeImageCredits = vi.fn(async () => ({ isAllowed: true, message: "" }));
    const generate = stubGenerate();

    await fulfillGenerateImageCommand({
      command: { type: "generateImage", blockId: imageId, prompt: "a fox" },
      doc,
      sessionId: null,
      isUsingMockModel: true,
      brandGenerationContext: null,
      chargeImageCredits,
      generate,
      env: CLOUDFLARE_ENV,
    });

    expect(chargeImageCredits).not.toHaveBeenCalled();
    expect(generate.mock.calls[0]![0].isMockForced).toBe(true);
  });

  it("refuses a block that isn't an image before charging anything", async () => {
    const { doc, textId } = documentWithImage();
    const chargeImageCredits = vi.fn(async () => ({ isAllowed: true, message: "" }));

    await expect(
      fulfillGenerateImageCommand({
        command: { type: "generateImage", blockId: textId, prompt: "a fox" },
        doc,
        sessionId: null,
        isUsingMockModel: false,
        brandGenerationContext: null,
        chargeImageCredits,
        generate: stubGenerate(),
        env: CLOUDFLARE_ENV,
      }),
    ).rejects.toThrow(/not an image block/);
    expect(chargeImageCredits).not.toHaveBeenCalled();
  });
});
