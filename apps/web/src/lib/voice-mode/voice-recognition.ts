import type { SpeechRecognitionLike } from "@/components/studio/chat/speech-input-controller";
import { getVoiceBiasPhrases } from "./voice-glossary";

/*
  How voice mode sets up the browser's speech recogniser, and which engine
  it ends up on. Everything here is free: the Web Speech API costs nothing
  and needs no key.

  Two engines exist in Chrome:
  - ON-DEVICE: recognition runs on the person's machine. It is the only one
    that accepts a word list (`phrases`), which is what teaches it "Flock",
    "CTA" and "preheader". Available once Chrome has the language pack.
  - CLOUD: Chrome's default. No word list, so misheard product words are
    left to the agent (the context line in voice-glossary.ts).

  The probe below asks which one this browser can use, and the answer is
  shown in the timing panel so a slow or inaccurate session can be traced to
  its engine. Every call is feature-detected and wrapped: an unsupported
  browser, or one that changes the API again, falls back to the cloud setup
  that already works today.
*/

export type VoiceRecognitionEngine = "on-device" | "cloud";

export const VOICE_ENGINE_LABELS: Record<VoiceRecognitionEngine, string> = {
  "on-device": "On this device, with Flock's word list",
  cloud: "Chrome's built-in recognition",
};

/*
  How strongly the word list is preferred, on the API's 0 to 10 scale.
  Low in the range: a strong boost makes the model loop on listed words. Enough to win "Flock" over "flak" without forcing
  the list's words into sentences that did not contain them.
*/
const PHRASE_BOOST = 3;

interface SpeechRecognitionStatics {
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
}

type PhraseConstructor = new (phrase: string, boost?: number) => unknown;

function getRecognitionStatics(): SpeechRecognitionStatics | null {
  if (typeof window === "undefined") {
    return null;
  }
  const speechWindow = window as unknown as {
    SpeechRecognition?: SpeechRecognitionStatics;
    webkitSpeechRecognition?: SpeechRecognitionStatics;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function getPhraseConstructor(): PhraseConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  return (window as unknown as { SpeechRecognitionPhrase?: PhraseConstructor }).SpeechRecognitionPhrase ?? null;
}

/*
  Which engine this browser can run right now. "on-device" only when the
  language pack is already installed: voice mode never starts a download on
  its own.
*/
export async function probeVoiceRecognitionEngine(language: string): Promise<VoiceRecognitionEngine> {
  const statics = getRecognitionStatics();
  if (statics === null || typeof statics.available !== "function" || getPhraseConstructor() === null) {
    return "cloud";
  }
  try {
    const availability = await statics.available({ langs: [language], processLocally: true });
    return availability === "available" ? "on-device" : "cloud";
  } catch {
    return "cloud";
  }
}

/*
  Applies voice mode's settings to a recogniser the speech controller has
  already given its dictation defaults.
*/
export function configureVoiceRecognition({
  recognition,
  engine,
}: {
  recognition: SpeechRecognitionLike;
  engine: VoiceRecognitionEngine;
}): void {
  /*
    Hold-to-talk ends when the key comes up, not at the first pause, so a
    breath in the middle of "copy this... to the second one" keeps going.
  */
  recognition.continuous = true;
  if (engine !== "on-device") {
    return;
  }
  const PhraseConstructor = getPhraseConstructor();
  if (PhraseConstructor === null) {
    return;
  }
  try {
    const configurable = recognition as unknown as { processLocally?: boolean; phrases?: unknown };
    configurable.processLocally = true;
    configurable.phrases = getVoiceBiasPhrases().map((phrase) => new PhraseConstructor(phrase, PHRASE_BOOST));
  } catch {
    /*
      The word list is an improvement, never a requirement.
    */
  }
}
