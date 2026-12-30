/*
  Live progress for slow MCP tools.

  MCP clients show a tool's latest progress message next to the running
  call (notifications/progress, sent only when the client asked for it with
  a progressToken). Three rules make that useful to a person watching:

    1. Every message comes from PROGRESS_STEPS, one plain sentence per step,
       so wording stays consistent across tools and is easy to review.
    2. Each step counts toward a total, so clients that draw a bar can.
    3. A step that waits on something slow (a model, a browser, a site)
       re-sends its message every few seconds with the time elapsed, so a
       20 second wait never looks frozen.

  progress counts finished steps. Step n starts at n - 0.9 and its
  heartbeats climb toward n without reaching it, so values always increase
  (the spec requires it) and never pass total.
*/

export const PROGRESS_STEPS = {
  "brand.lookup": "Checking whether {host} is already one of your brands",
  "brand.reading-site": "Reading {host}",
  "brand.finding-identity": "Finding the brand's colors, fonts and logo",
  "brand.building-kit": "Writing the brand kit: voice, themes and image style",
  "brand.saving": "Saving the brand kit and its images",
  "page.reading": "Reading {host} and pulling out its copy",
  "drafts.preparing": "Setting up the email and its brand",
  "drafts.composing": "Building draft {index} of {count}: {name}",
  "drafts.rendering": "Taking a screenshot of {name}",
  "draft.loading": "Opening the draft",
  "draft.editing": "Applying edit {index} of {count}: {action}",
  "draft.rendering": "Taking a screenshot of the email",
  "send.sending": "Sending the test email to {email}",
  "images.references": "Reading the reference images",
  "images.generating": "Generating {count} with Flock's image model",
  "images.rendering": "Previewing each option inside the email",
  "image.saving": "Saving the image to your content studio",
  "headline.art": "Reading the art",
  "headline.font": "Loading the brand font",
  "headline.setting": "Setting the headline into the art",
  "graphic.making": "Laying out the graphic",
  "image.downloading": "Downloading the image",
  "image.setting": "Putting the image in the email",
  /* Library: your emails and drafts */
  "library.listing": "Looking through your emails",
  "library.duplicating": "Copying the draft",
  /* content studio */
  "studio.thumbnails": "Shrinking {count} images to previews",
  /* Brands and themes */
  "brands.listing": "Reading your brand kits",
  "brands.binding": "Putting {name} on the email",
  "brands.restyling": "Restyling {count} with the brand",
  "brands.themes": "Reading the email's brand themes",
  "brands.applying": "Applying the {name} theme to {count}",
  "brands.rendering": "Taking a screenshot of {name}",
  /*
    Flows
  */
  "flow.renaming": "Renaming the flow",
  "flow.editing": "Applying change {index} of {count}: {action}",
  "flow.arranging": "Arranging the flow into columns",
  "flow.running": "Running step {index} of {count}: {name}",
  /* Import */
  "import.fetching": "Fetching the email from {host}",
  "import.converting": "Converting the email into editable blocks",
  "import.saving": "Saving the imported draft",
  "import.rendering": "Taking a screenshot of the imported draft",
  /*
    Comments
  */
  "comments.reading": "Reading the comments on your emails",
  /* Versions: history, undo and restore */
  "versions.reading": "Reading the draft's history",
  "versions.rendering": "Taking a screenshot of version {version}",
  "versions.undoing": "Undoing the latest change",
  "versions.restoring": "Restoring version {version}",
  /* Review */
  "review.reviewing": "Reviewing the draft as {names}",
  "review.collecting": "Collecting {name}'s findings",
} as const;

export type ProgressStep = keyof typeof PROGRESS_STEPS;
export type ProgressValues = Record<string, string | number>;

export function formatProgressStep(step: ProgressStep, values: ProgressValues = {}): string {
  return PROGRESS_STEPS[step].replace(/\{(\w+)\}/g, (match, key: string) =>
    values[key] === undefined ? match : String(values[key]),
  );
}

export interface ProgressNotification {
  progress: number;
  total?: number;
  message: string;
}

export interface ToolProgress {
  /*
    Announce a step that is starting now.
  */
  step(step: ProgressStep, values?: ProgressValues): Promise<void>;
  /*
    Announce a step and keep its message fresh until the work settles.
  */
  during<T>(step: ProgressStep | { step: ProgressStep; values: ProgressValues }, work: () => Promise<T>): Promise<T>;
  /*
    For a tool whose step count is known only once it starts.
  */
  setTotal(total: number): void;
}

const DEFAULT_HEARTBEAT_MS = 4_000;

function roundProgress(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function createToolProgress({
  send,
  total,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  now = () => Date.now(),
}: {
  /*
    Null when the client sent no progressToken: every call is then a no-op.
  */
  send: ((notification: ProgressNotification) => Promise<void>) | null;
  total?: number;
  heartbeatMs?: number;
  now?: () => number;
}): ToolProgress {
  let completedSteps = 0;
  let lastProgress = 0;
  let currentTotal = total;

  async function emit(progress: number, message: string) {
    if (send === null || progress <= lastProgress) {
      return;
    }
    lastProgress = progress;
    const boundedTotal =
      currentTotal === undefined ? undefined : Math.max(currentTotal, Math.ceil(progress));
    await send({ progress, message, ...(boundedTotal === undefined ? {} : { total: boundedTotal }) }).catch(
      () => undefined,
    );
  }

  async function step(name: ProgressStep, values?: ProgressValues) {
    completedSteps += 1;
    await emit(roundProgress(completedSteps - 0.9), formatProgressStep(name, values));
  }

  async function during<T>(
    label: ProgressStep | { step: ProgressStep; values: ProgressValues },
    work: () => Promise<T>,
  ): Promise<T> {
    const name = typeof label === "string" ? label : label.step;
    const values = typeof label === "string" ? undefined : label.values;
    await step(name, values);
    if (send === null) {
      return work();
    }
    const message = formatProgressStep(name, values);
    const startedAtMs = now();
    const base = completedSteps;
    let beats = 0;
    const timer = setInterval(() => {
      beats += 1;
      const seconds = Math.round((now() - startedAtMs) / 1000);
      /*
        base - 0.9/(beats + 1): 0.55, 0.7, 0.78 … of the way through this
        step, always increasing, never finishing it.
      */
      void emit(roundProgress(base - 0.9 / (beats + 1)), `${message} (${seconds}s)`);
    }, heartbeatMs);
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  return {
    step,
    during,
    setTotal(nextTotal) {
      currentTotal = nextTotal;
    },
  };
}

/*
  For callers outside a tool call (tests, scripts): reports nothing.
*/
export const silentProgress: ToolProgress = createToolProgress({ send: null });
