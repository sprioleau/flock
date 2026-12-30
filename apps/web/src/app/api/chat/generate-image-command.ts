import type { EmailDocument, GenerateImageCommand } from "@flock/email-sdk";
import type { BrandGenerationContext } from "@/lib/brand-generation-context";
import { IMAGE_GENERATION_CREDIT_COST } from "../generate-image/constants";
import { deriveImageAltFromPrompt, generateAndStoreImages, isImageGenerationMocked } from "../generate-image/generation";
import { makeGraphicForSession } from "@/lib/graphics/agent-graphic";
import { makeLayersForSession } from "@/lib/graphics/layers/create-layered-art";
import { createProductShot } from "@/lib/product-shot/create-product-shot";
import { DEFAULT_PRODUCT_SHOT_SIZE_ID } from "@/lib/product-shot/presets";

/*
  Fulfils the agent's generateImage command: checks the target, bills the
  image like a Flows Generate image run, then generates and stores it on the
  Flows image model with any reference images.

  Throws with one clean sentence on every refusal: the tool loop shows it to
  the model, which relays it or re-targets.
*/

/*
  Charges `amount` credits against this request's allowance.
*/
export type ChargeImageCredits = (amount: number) => Promise<{ isAllowed: boolean; message: string }>;

export interface FulfillGenerateImageInput {
  command: GenerateImageCommand;
  doc: EmailDocument;
  sessionId: string | null;
  documentId?: string;
  /*
    A mock chat turn makes a mock image, so scripted demos and tests never
    reach the paid model.
  */
  isUsingMockModel: boolean;
  brandGenerationContext: BrandGenerationContext | null;
  /*
    Absent means unbilled (tests, benches).
  */
  chargeImageCredits?: ChargeImageCredits;
  generate?: typeof generateAndStoreImages;
  makeProductShot?: typeof createProductShot;
  makeGraphic?: typeof makeGraphicForSession;
  makeLayers?: typeof makeLayersForSession;
  env?: Record<string, string | undefined>;
}

export async function fulfillGenerateImageCommand({
  command,
  doc,
  sessionId,
  documentId,
  isUsingMockModel,
  brandGenerationContext,
  chargeImageCredits,
  generate = generateAndStoreImages,
  makeProductShot = createProductShot,
  makeGraphic = makeGraphicForSession,
  makeLayers = makeLayersForSession,
  env = process.env,
}: FulfillGenerateImageInput): Promise<GenerateImageCommand> {
  const targetBlock = doc[command.blockId];
  if (targetBlock === undefined || targetBlock.type !== "image") {
    /*
      Retryable: the model sees this on the next step and can re-target an
      existing image block (or add one first).
    */
    throw new Error(
      `Block "${command.blockId}" is not an image block in the current document — call generateImage with the id of an existing image block.`,
    );
  }
  /*
    A product shot is not a generation: the real screenshot or photo is
    composited onto the brand's art direction (free, no model, never billed,
    and identical in mock turns).
  */
  if (command.productShot !== undefined) {
    const shot = await makeProductShot({
      sessionId,
      sourceUrl: command.productShot.sourceUrl,
      sizeId: command.productShot.size ?? DEFAULT_PRODUCT_SHOT_SIZE_ID,
      brandGenerationContext,
      alt: deriveImageAltFromPrompt(command.prompt),
      ...(command.productShot.style === undefined ? {} : { styleId: command.productShot.style }),
    });
    if (!shot.isOk) {
      throw new Error(`The product shot for ${command.blockId} wasn't made: ${shot.message}`);
    }
    return { ...command, src: shot.src, alt: shot.alt };
  }
  /*
    A graphic is free too: the brand, the words and a real product image are
    laid out, not drawn by a model.
  */
  if (command.graphic !== undefined) {
    const graphic = await makeGraphic({
      patch: command.graphic,
      currentSrc: targetBlock.properties.src ?? null,
      sessionId,
      documentId: documentId ?? null,
    });
    if (!graphic.isOk) {
      throw new Error(`The graphic for ${command.blockId} wasn't made: ${graphic.message}`);
    }
    return { ...command, src: graphic.src, alt: graphic.alt };
  }
  /*
    Layered art is free as well: shapes, photos and words are stacked and
    tilted, and the words stay editable.
  */
  if (command.layers !== undefined) {
    const picture = await makeLayers({
      patch: command.layers,
      currentSrc: targetBlock.properties.src ?? null,
      sessionId,
      documentId: documentId ?? null,
    });
    if (!picture.isOk) {
      throw new Error(`The picture for ${command.blockId} wasn't made: ${picture.message}`);
    }
    return { ...command, src: picture.src, alt: picture.alt || deriveImageAltFromPrompt(command.prompt) };
  }
  const isImageMocked = isImageGenerationMocked({ isMockForced: isUsingMockModel, env });
  if (!isImageMocked && chargeImageCredits !== undefined) {
    const charge = await chargeImageCredits(IMAGE_GENERATION_CREDIT_COST);
    if (!charge.isAllowed) {
      throw new Error(`The image for ${command.blockId} wasn't generated: ${charge.message}`);
    }
  }
  const generation = await generate({
    prompt: command.prompt,
    count: 1,
    referenceImageUrls: command.referenceImageUrls ?? [],
    sessionId,
    isMockForced: isUsingMockModel,
    brandGenerationContext,
    env,
  });
  if (!generation.isOk) {
    throw new Error(`The image for ${command.blockId} wasn't generated: ${generation.message}`);
  }
  const image = generation.images[0]!;
  return { ...command, src: image.src, alt: image.alt };
}
