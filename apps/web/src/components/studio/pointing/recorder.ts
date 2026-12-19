import { getSpeechErrorMessage, getSpeechRecognitionConstructor, type SpeechRecognitionLike } from "../chat/speech-input-controller";
import { createWordClock, readTranscript, type SpokenWord } from "@/lib/pointing/recording";

/*
  The microphone and the screen behind a recorded message.

  The video is for the person to play back and never leaves the browser: the
  agent gets the words, what was pointed at and pictures drawn from the
  canvas. So saying no to sharing the tab costs nothing but the video, and
  saying no to the microphone still leaves the clicks.
*/

const PREFERRED_TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm"];

export interface Recorder {
  startedAt: number;
  hasMicrophone: boolean;
  canWriteDownSpeech: boolean;
  finish: () => Promise<{ words: SpokenWord[]; media: { url: string; hasVideo: boolean } | null }>;
  cancel: () => void;
}

async function askForTab(): Promise<MediaStream | null> {
  if (typeof navigator.mediaDevices?.getDisplayMedia !== "function") {
    return null;
  }
  /*
    Asks for this tab first, so the prompt is one click and no other window
    ends up in the video. Not in the DOM types yet.
  */
  const options: DisplayMediaStreamOptions & { preferCurrentTab: boolean; selfBrowserSurface: string } = {
    video: { frameRate: 15 },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
  };
  return navigator.mediaDevices.getDisplayMedia(options).catch(() => null);
}

async function askForMicrophone(): Promise<MediaStream | null> {
  if (typeof navigator.mediaDevices?.getUserMedia !== "function") {
    return null;
  }
  return navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
}

function stopAll(streams: (MediaStream | null)[]) {
  streams.forEach((stream) => stream?.getTracks().forEach((track) => track.stop()));
}

function startMedia({ tab, microphone }: { tab: MediaStream | null; microphone: MediaStream | null }) {
  const tracks = [...(tab?.getVideoTracks() ?? []), ...(microphone?.getAudioTracks() ?? [])];
  if (tracks.length === 0 || typeof MediaRecorder === "undefined") {
    return null;
  }
  const hasVideo = tab !== null;
  const mimeType = hasVideo ? PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) : undefined;
  try {
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(new MediaStream(tracks), { ...(mimeType === undefined ? {} : { mimeType }), videoBitsPerSecond: 2_500_000 });
    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.start(1000);
    return {
      async finish(): Promise<{ url: string; hasVideo: boolean } | null> {
        if (recorder.state !== "inactive") {
          await new Promise<void>((resolve) => {
            recorder.onstop = () => resolve();
            recorder.stop();
          });
        }
        const blob = new Blob(chunks, { type: recorder.mimeType });
        return blob.size === 0 ? null : { url: URL.createObjectURL(blob), hasVideo };
      },
    };
  } catch {
    return null;
  }
}

/*
  Browsers stop listening after a pause, so this keeps starting again until
  it is told to stop or the microphone is refused.
*/
function listen({ startedAt, onTranscript, onProblem }: { startedAt: number; onTranscript: (transcript: string) => void; onProblem: (message: string) => void }) {
  const Recognition = getSpeechRecognitionConstructor();
  if (Recognition === null) {
    return null;
  }
  const clock = createWordClock();
  let isStopping = false;
  let active: SpeechRecognitionLike | null = null;
  let finishListening: (() => void) | null = null;

  function begin(Constructor: new () => SpeechRecognitionLike) {
    const recognition = new Constructor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = navigator.language;
    recognition.onresult = (event) => {
      clock.hear({ phrases: Array.from(event.results, (result) => result[0].transcript), atMs: performance.now() - startedAt });
      onTranscript(readTranscript(clock.read()));
    };
    recognition.onerror = (event) => {
      if (event.error !== "no-speech" && event.error !== "aborted") {
        isStopping = true;
        const message = getSpeechErrorMessage(event.error);
        if (message !== null) {
          onProblem(message);
        }
      }
    };
    recognition.onend = () => {
      clock.endSession();
      active = null;
      if (isStopping) {
        finishListening?.();
        return;
      }
      begin(Constructor);
    };
    active = recognition;
    try {
      recognition.start();
    } catch {
      active = null;
      isStopping = true;
    }
  }
  begin(Recognition);

  return {
    /*
      The last words are still on their way when the person stops.
    */
    async finish(): Promise<SpokenWord[]> {
      isStopping = true;
      if (active !== null) {
        const recognition = active;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1500);
          finishListening = () => {
            clearTimeout(timer);
            resolve();
          };
          recognition.stop();
        });
      }
      return clock.read();
    },
    cancel() {
      isStopping = true;
      active?.abort();
    },
  };
}

export async function startRecorder({
  onTranscript,
  onProblem,
  getIsStillWanted,
}: {
  onTranscript: (transcript: string) => void;
  onProblem: (message: string) => void;
  /*
    False when the person gave up while the browser was asking.
  */
  getIsStillWanted: () => boolean;
}): Promise<Recorder | null> {
  const tab = await askForTab();
  const microphone = getIsStillWanted() ? await askForMicrophone() : null;
  if (!getIsStillWanted()) {
    stopAll([tab, microphone]);
    return null;
  }
  const startedAt = performance.now();
  const media = startMedia({ tab, microphone });
  const speech = microphone === null ? null : listen({ startedAt, onTranscript, onProblem });
  return {
    startedAt,
    hasMicrophone: microphone !== null,
    canWriteDownSpeech: speech !== null,
    async finish() {
      const [words, made] = await Promise.all([speech?.finish() ?? [], media?.finish() ?? null]);
      stopAll([tab, microphone]);
      return { words, media: made };
    },
    cancel() {
      speech?.cancel();
      stopAll([tab, microphone]);
    },
  };
}
