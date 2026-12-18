import type { Page } from "@playwright/test";

/*
  A stand-in for the browser's speech recogniser.

  Headless Chrome has no speech service, so a spec cannot talk. This puts a
  scripted recogniser where `webkitSpeechRecognition` would be: the spec
  calls `speak` to feed it words (interim results, one word at a time, the
  way Chrome streams them) and the app's own stop() then makes it finish
  with a final result and `onend`, exactly the order Chrome uses.

  Call `installFakeSpeech` BEFORE the first navigation.
*/
export async function installFakeSpeech(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface FakeResult {
      isFinal: boolean;
      0: { transcript: string };
      length: 1;
    }
    class FakeSpeechRecognition {
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      lang = "en-US";
      onresult: ((event: { resultIndex: number; results: FakeResult[] }) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onstart: (() => void) | null = null;
      private heard = "";
      private isRunning = false;

      start(): void {
        this.isRunning = true;
        this.heard = "";
        (window as unknown as { __fakeSpeech: FakeSpeechRecognition | null }).__fakeSpeech = this;
        this.onstart?.();
      }
      heardSoFar(): string {
        return this.isRunning ? this.heard : "";
      }
      hear(text: string): void {
        if (!this.isRunning) {
          return;
        }
        this.heard = text;
        this.emit(false);
      }
      stop(): void {
        if (!this.isRunning) {
          return;
        }
        this.isRunning = false;
        /*
          Chrome finalises a beat after stop(), never in the same task.
        */
        window.setTimeout(() => {
          if (this.heard.length > 0) {
            this.emit(true);
          }
          this.onend?.();
        }, 60);
      }
      abort(): void {
        this.isRunning = false;
      }
      private emit(isFinal: boolean): void {
        this.onresult?.({
          resultIndex: 0,
          results: [{ isFinal, 0: { transcript: this.heard }, length: 1 }],
        });
      }
    }
    const target = window as unknown as Record<string, unknown>;
    target.__fakeSpeech = null;
    target.webkitSpeechRecognition = FakeSpeechRecognition;
    target.SpeechRecognition = FakeSpeechRecognition;
  });
}

/*
  Says `text` into the open microphone, a word at a time, after whatever
  was already said in this hold (the way a recogniser's transcript grows).
*/
export async function speak(page: Page, text: string): Promise<void> {
  for (const word of text.split(" ")) {
    await page.evaluate((nextWord: string) => {
      const recognition = (
        window as unknown as { __fakeSpeech: { hear: (text: string) => void; heardSoFar: () => string } | null }
      ).__fakeSpeech;
      if (recognition === null) {
        throw new Error("Nothing is listening: the microphone was never opened.");
      }
      const soFar = recognition.heardSoFar();
      recognition.hear(soFar.length === 0 ? nextWord : `${soFar} ${nextWord}`);
    }, word);
    await page.waitForTimeout(40);
  }
}
