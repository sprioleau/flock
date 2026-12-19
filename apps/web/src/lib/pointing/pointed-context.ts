import type { ModelMessage } from "ai";
import { z } from "zod";
import {
  buildSpokenReferencesContextLine,
  spokenReferencesSchema,
} from "@/lib/voice-references/spoken-references-context";

/*
  What a person pointed at with a message: areas dragged on the canvas, a
  recording, or both. Everything is settled to block ids in the browser. The
  pictures go along so the agent sees what the person saw (spacing, a photo
  that clashes), but it edits by id and never by coordinate.
*/

export const MAX_POINTED_AREAS = 4;
export const MAX_RECORDING_STEPS = 24;
export const MAX_RECORDING_FRAMES = 6;
export const MAX_RECORDING_MS = 120_000;
const MAX_AREA_BLOCKS = 24;

/*
  A cropped JPEG as a data URL. Ten of these, the most one message can
  carry, still fit in one request.
*/
export const MAX_PICTURE_LENGTH = 340_000;
const pictureSchema = z.string().max(MAX_PICTURE_LENGTH).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/);

const pointedBlockSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().max(40),
  title: z.string().max(160),
});

export const pointedAreaSchema = z.object({
  documentId: z.string().min(1).max(64),
  draftName: z.string().max(160),
  blocks: z.array(pointedBlockSchema).max(MAX_AREA_BLOCKS),
  picture: pictureSchema.optional(),
});

export const recordingStepSchema = z.object({
  atMs: z.number().int().min(0),
  action: z.enum(["click", "point"]),
  documentId: z.string().min(1).max(64),
  draftName: z.string().max(160),
  block: pointedBlockSchema.optional(),
  /*
    The words said around the moment, when there were any.
  */
  said: z.string().max(300).optional(),
  /*
    Which picture shows it, counting from 0.
  */
  frameIndex: z.number().int().min(0).max(MAX_RECORDING_FRAMES - 1).optional(),
});

export const pointedRecordingSchema = z.object({
  durationMs: z.number().int().min(0),
  steps: z.array(recordingStepSchema).max(MAX_RECORDING_STEPS),
  frames: z.array(pictureSchema).max(MAX_RECORDING_FRAMES),
});

export const pointedContextSchema = z.object({
  areas: z.array(pointedAreaSchema).max(MAX_POINTED_AREAS).optional(),
  recording: pointedRecordingSchema.optional(),
});

export type PointedBlock = z.infer<typeof pointedBlockSchema>;
export type PointedArea = z.infer<typeof pointedAreaSchema>;
export type RecordingStep = z.infer<typeof recordingStepSchema>;
export type PointedRecording = z.infer<typeof pointedRecordingSchema>;
export type PointedContext = z.infer<typeof pointedContextSchema>;

function clean(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/"/g, "'").trim();
}

function nameBlock(block: PointedBlock): string {
  return `${clean(block.label).toLowerCase()} ${block.id} "${clean(block.title)}"`;
}

function nameDraft({ documentId, draftName, activeDocumentId }: { documentId: string; draftName: string; activeDocumentId: string | undefined }): string {
  return documentId === activeDocumentId ? "the draft you are editing" : `another draft, "${clean(draftName)}"`;
}

function formatClock(atMs: number): string {
  const seconds = Math.floor(atMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/*
  The words for the model. Pictures are numbered in the order they follow:
  areas first, then the recording's.
*/
export function describePointedContext({ context, activeDocumentId }: { context: PointedContext | undefined; activeDocumentId: string | undefined }): string | null {
  const areas = context?.areas ?? [];
  const recording = context?.recording;
  if (areas.length === 0 && recording === undefined) {
    return null;
  }
  let pictureCount = 0;
  const lines: string[] = [];
  if (areas.length > 0) {
    lines.push(
      "[POINTED AREAS — auto-attached: the user dragged a box around these on the canvas. Their message is about them, not about the selected block. Change only what is inside unless they ask for more.]",
      ...areas.map((area, index) => {
        const picture = area.picture === undefined ? "" : ` (picture ${(pictureCount += 1)})`;
        const inside = area.blocks.length === 0 ? "empty space" : area.blocks.map(nameBlock).join(", ");
        return `- Area ${index + 1}${picture} in ${nameDraft({ ...area, activeDocumentId })}: ${inside}`;
      }),
    );
  }
  if (recording !== undefined) {
    const firstPicture = pictureCount + 1;
    lines.push(
      `[RECORDED MESSAGE — auto-attached: the user recorded ${formatClock(recording.durationMs)} while talking and pointing at the canvas. Their message is the transcript. Match "this", "here" and "that" to what they clicked or pointed at as they said it, and cover every change they asked for.]`,
      ...recording.steps.map((step) => {
        const where = nameDraft({ ...step, activeDocumentId });
        const target = step.block === undefined ? `empty space in ${where}` : `${nameBlock(step.block)} in ${where}`;
        const said = step.said === undefined ? "" : ` while saying "${clean(step.said)}"`;
        const picture = step.frameIndex === undefined || recording.frames[step.frameIndex] === undefined ? "" : ` (picture ${firstPicture + step.frameIndex})`;
        return `- ${formatClock(step.atMs)} ${step.action === "click" ? "clicked" : "pointed at"} ${target}${said}${picture}`;
      }),
    );
  }
  return lines.join("\n");
}

function listPictures(context: PointedContext | undefined): string[] {
  return [...(context?.areas ?? []).flatMap((area) => (area.picture === undefined ? [] : [area.picture])), ...(context?.recording?.frames ?? [])];
}

/*
  Puts what was pointed at on the person's own latest message, so it stays
  with their words through every tool round of the turn and never disturbs
  the cached prompt ahead of it.
*/
export function attachPointedContext({
  messages,
  context,
  spokenReferences,
  activeDocumentId,
  canReadPictures,
}: {
  messages: ModelMessage[];
  context: PointedContext | undefined;
  spokenReferences: z.infer<typeof spokenReferencesSchema> | undefined;
  activeDocumentId: string | undefined;
  canReadPictures: boolean;
}): ModelMessage[] {
  const notes = [
    describePointedContext({ context: canReadPictures ? context : withoutPictures(context), activeDocumentId }),
    buildSpokenReferencesContextLine({ references: spokenReferences, activeDocumentId }),
  ].filter((note): note is string => note !== null);
  const index = messages.findLastIndex((message) => message.role === "user");
  const message = messages[index];
  if (notes.length === 0 || message === undefined || message.role !== "user") {
    return messages;
  }
  const own = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
  const pictures = canReadPictures
    ? listPictures(context).map((picture) => ({ type: "file" as const, mediaType: "image/jpeg", data: picture.slice(picture.indexOf(",") + 1) }))
    : [];
  return messages.with(index, { ...message, content: [...own, { type: "text", text: notes.join("\n\n") }, ...pictures] });
}

function withoutPictures(context: PointedContext | undefined): PointedContext | undefined {
  if (context === undefined) {
    return undefined;
  }
  return {
    ...(context.areas === undefined ? {} : { areas: context.areas.map(({ picture: _picture, ...area }) => area) }),
    ...(context.recording === undefined ? {} : { recording: { ...context.recording, frames: [] } }),
  };
}
