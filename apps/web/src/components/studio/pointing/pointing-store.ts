"use client";

import type { VoicePromptVariant } from "@/lib/voice-mode/voice-prompt";
import { create } from "zustand";
import type { PointedArea, PointedContext, PointedRecording } from "@/lib/pointing/pointed-context";
import type { Rect } from "@/lib/pointing/blocks-in-area";
import type { SpokenReference } from "@/lib/voice-references/spoken-references-context";

/*
  What the person is pointing at, shared by the canvas layers (drawing it),
  the composer (showing it before it is sent), the transcript (showing what
  went) and the chat transport (sending it).

  Pictures and recordings live in this tab's memory only. The agent gets
  the pictures with the message; nothing is stored.
*/

export type PointingMode = "off" | "area" | "record";

export interface PickedArea {
  id: string;
  /*
    The box as shares of its draft, so it stays put while the canvas
    scrolls and zooms.
  */
  box: Rect;
  area: PointedArea;
  isDrawing: boolean;
}

export interface MadeRecording {
  id: string;
  recording: PointedRecording;
  /*
    The person's own copy, to play back. Null when there was neither a
    screen nor a microphone to record.
  */
  media: { url: string; hasVideo: boolean } | null;
  isDrawing: boolean;
}

/*
  Everything that travels with one message besides its words.
*/
export interface MessageAttachment {
  spokenReferences: SpokenReference[];
  areas: PickedArea[];
  recording: MadeRecording | null;
  /*
    "voice" when the words were spoken while holding Space, so the agent
    reads them as speech. Absent means typed or dictated into the box.
  */
  inputMode?: "typed" | "voice";
  /*
    Voice only: which arm of the shorter-prompt experiment this message is in.
  */
  voicePromptVariant?: VoicePromptVariant;
}

interface PointingState {
  mode: PointingMode;
  /*
    Whether this recording also asks to share the screen as video. Off
    unless asked for (Shift+R), so recording never opens a share prompt.
  */
  shouldRecordScreen: boolean;
  areas: PickedArea[];
  recording: MadeRecording | null;
  /*
    Attachments of sent messages by message id.
  */
  sent: Record<string, MessageAttachment>;
  setMode: (mode: PointingMode, options?: { shouldRecordScreen?: boolean }) => void;
  addArea: (area: PickedArea) => void;
  setAreaPicture: (input: { id: string; picture: string | null }) => void;
  removeArea: (id: string) => void;
  setRecording: (recording: MadeRecording) => void;
  removeRecording: () => void;
  /*
    The recording again with its pictures drawn, wherever it is by now.
  */
  finishRecording: (input: { id: string; recording: PointedRecording }) => void;
  clearPicked: () => void;
  rememberSent: (input: { messageId: string; attachment: MessageAttachment }) => void;
}

function withPicture({ picked, picture }: { picked: PickedArea; picture: string | null }): PickedArea {
  return { ...picked, isDrawing: false, area: picture === null ? picked.area : { ...picked.area, picture } };
}

export const usePointingStore = create<PointingState>()((set, get) => ({
  mode: "off",
  shouldRecordScreen: false,
  areas: [],
  recording: null,
  sent: {},
  setMode: (mode, options) => set({ mode, shouldRecordScreen: mode === "record" && options?.shouldRecordScreen === true }),
  addArea: (area) => set((state) => ({ areas: [...state.areas, area] })),
  /*
    A picture can land after its message went out, so sent ones are updated
    too.
  */
  setAreaPicture: ({ id, picture }) =>
    set((state) => ({
      areas: state.areas.map((picked) => (picked.id === id ? withPicture({ picked, picture }) : picked)),
      sent: Object.fromEntries(
        Object.entries(state.sent).map(([messageId, attachment]) => [
          messageId,
          attachment.areas.some((picked) => picked.id === id)
            ? { ...attachment, areas: attachment.areas.map((picked) => (picked.id === id ? withPicture({ picked, picture }) : picked)) }
            : attachment,
        ]),
      ),
    })),
  removeArea: (id) => set((state) => ({ areas: state.areas.filter((picked) => picked.id !== id) })),
  setRecording: (recording) => {
    get().removeRecording();
    set({ recording });
  },
  /*
    Frees the video. A sent one keeps its own, since sending moves it out of
    here first.
  */
  removeRecording: () => {
    const media = get().recording?.media;
    if (media !== undefined && media !== null) {
      URL.revokeObjectURL(media.url);
    }
    set({ recording: null });
  },
  finishRecording: ({ id, recording }) =>
    set((state) => {
      function finish(made: MadeRecording | null): MadeRecording | null {
        return made?.id === id ? { ...made, recording, isDrawing: false } : made;
      }
      return {
        recording: finish(state.recording),
        sent: Object.fromEntries(Object.entries(state.sent).map(([messageId, attachment]) => [messageId, { ...attachment, recording: finish(attachment.recording) }])),
      };
    }),
  clearPicked: () => set({ areas: [], recording: null }),
  rememberSent: ({ messageId, attachment }) => set((state) => ({ sent: { ...state.sent, [messageId]: attachment } })),
}));

export const EMPTY_ATTACHMENT: MessageAttachment = { spokenReferences: [], areas: [], recording: null };

/*
  Hands what is attached to the composer over to a message and clears it.
*/
export function takePicked(): Pick<MessageAttachment, "areas" | "recording"> {
  const { areas, recording, clearPicked } = usePointingStore.getState();
  clearPicked();
  return { areas, recording };
}

export function toPointedContext(attachment: MessageAttachment): PointedContext | undefined {
  if (attachment.areas.length === 0 && attachment.recording === null) {
    return undefined;
  }
  return {
    ...(attachment.areas.length === 0 ? {} : { areas: attachment.areas.map((picked) => picked.area) }),
    ...(attachment.recording === null ? {} : { recording: attachment.recording.recording }),
  };
}

/*
  The attachment of a message about to be sent, once its pictures are in.
  Sending never waits long: the block ids carry the meaning, the picture
  helps.
*/
const MAX_PICTURE_WAIT_MS = 4000;

export async function readSentAttachment(messageId: string | undefined): Promise<MessageAttachment> {
  function read(): MessageAttachment {
    return (messageId === undefined ? undefined : usePointingStore.getState().sent[messageId]) ?? EMPTY_ATTACHMENT;
  }
  function hasPictures(): boolean {
    const { areas, recording } = read();
    return areas.every((picked) => !picked.isDrawing) && recording?.isDrawing !== true;
  }
  if (!hasPictures()) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(finish, MAX_PICTURE_WAIT_MS);
      const unsubscribe = usePointingStore.subscribe(() => {
        if (hasPictures()) {
          finish();
        }
      });
      function finish() {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
  }
  return read();
}
