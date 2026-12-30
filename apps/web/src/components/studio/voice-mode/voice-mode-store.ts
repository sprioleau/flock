import { create } from "zustand";
import { useVoiceLatencyStore } from "@/lib/voice-mode/voice-latency";
import { pickVoicePromptVariant, type VoicePromptVariant } from "@/lib/voice-mode/voice-prompt";

/*
  Voice mode's UI state, shared by the bar over the canvas, the hold-to-talk
  key handler and the chat transport.

  Voice mode is ONE agent, not a second one. The Flock agent that answers in
  the chat panel is the agent you talk to here: a spoken command goes down
  the same send path as a typed message and lands in the same thread. This
  store only tracks the voice side of that conversation: whether the mode is
  on, what the bar should show, and how the last message was entered.
*/

export type VoicePhase =
  /*
    Waiting for the talk key.
  */
  | "idle"
  /*
    The key is held and the microphone is open.
  */
  | "listening"
  /*
    The key is up and the recogniser is finishing its transcript.
  */
  | "finishing"
  /*
    The command went to the agent, which is still working on it.
  */
  | "working";

export type VoiceNoticeTone = "done" | "hint" | "error";

export interface VoiceNotice {
  text: string;
  tone: VoiceNoticeTone;
}

const VOICE_MODE_ON_STORAGE_KEY = "flock:voice-mode-on";

function readStoredIsOn(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(VOICE_MODE_ON_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredIsOn(isOn: boolean): void {
  try {
    window.localStorage.setItem(VOICE_MODE_ON_STORAGE_KEY, String(isOn));
  } catch {
    /*
      Private windows can refuse storage. The mode still works for the visit.
    */
  }
}

interface VoiceModeState {
  /*
    Whether the person has switched voice mode on. Remembered per browser.
  */
  isOn: boolean;
  phase: VoicePhase;
  /*
    The words heard so far in the current hold.
  */
  transcript: string;
  /*
    The line the bar shows after a command: what happened, or what to try.
  */
  notice: VoiceNotice | null;
  /*
    How the last sent chat message was entered, read by the chat transport
    at request time. ChatPanel sets it on every send.
  */
  sentInputMode: "typed" | "voice";
  /*
    The slimmer-prompt experiment arm for the last spoken message
    (lib/voice-mode/voice-prompt.ts), picked at send time. Null for typed.
  */
  sentPromptVariant: VoicePromptVariant | null;
  /*
    What the agent said back to the last spoken command, published by
    ChatPanel as the turn settles so the bar can show the answer without
    the chat panel being open.
  */
  lastReply: string | null;
  /*
    Where the spoken command in flight is on its way to the agent. A command
    spoken while the agent is busy WAITS in the chat's queue first, so the
    bar must not take the end of the turn before it for its own.
      none ─▶ handed (given to the chat) ─▶ sent (its request has gone out)
  */
  voiceTurn: "none" | "handed" | "sent";
  hydrateIsOn: () => void;
  setIsOn: (isOn: boolean) => void;
  setPhase: (phase: VoicePhase) => void;
  setTranscript: (transcript: string) => void;
  setNotice: (notice: VoiceNotice | null) => void;
  setSentInputMode: (inputMode: "typed" | "voice") => void;
  setLastReply: (lastReply: string | null) => void;
  setVoiceTurn: (voiceTurn: "none" | "handed" | "sent") => void;
}

function pickAndRecordVoicePromptVariant(): VoicePromptVariant {
  const variant = pickVoicePromptVariant();
  useVoiceLatencyStore.getState().setPromptVariant(variant);
  return variant;
}

export const useVoiceModeStore = create<VoiceModeState>()((set) => ({
  isOn: false,
  phase: "idle",
  transcript: "",
  notice: null,
  sentInputMode: "typed",
  sentPromptVariant: null,
  lastReply: null,
  voiceTurn: "none",
  /*
    Read after mount, never during render, so server and first client paint
    agree (the mode starts off and switches on a tick later if remembered).
  */
  hydrateIsOn: () => set({ isOn: readStoredIsOn() }),
  setIsOn: (isOn) => {
    writeStoredIsOn(isOn);
    set({ isOn, phase: "idle", transcript: "", notice: null, voiceTurn: "none" });
  },
  setPhase: (phase) => set({ phase }),
  setTranscript: (transcript) => set({ transcript }),
  setNotice: (notice) => set({ notice }),
  setSentInputMode: (sentInputMode) =>
    set((state) => ({
      sentInputMode,
      sentPromptVariant: sentInputMode === "voice" ? pickAndRecordVoicePromptVariant() : null,
      lastReply: null,
      voiceTurn: sentInputMode === "voice" && state.voiceTurn === "handed" ? "sent" : state.voiceTurn,
    })),
  setVoiceTurn: (voiceTurn) => set({ voiceTurn }),
  setLastReply: (lastReply) => set({ lastReply }),
}));
