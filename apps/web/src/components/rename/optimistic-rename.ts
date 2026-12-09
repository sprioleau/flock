/*
  The decision behind every inline rename, kept free of React so it can be
  tested on its own: what the new name is (trimmed), whether there is
  anything to save, and a promise that settles once the server has it.
*/
export type RenameStatus = "idle" | "saving" | "saved";

export interface StartedRename {
  name: string;
  settled: Promise<{ isSaved: true } | { isSaved: false; error: unknown }>;
}

/*
  Returns null when there is nothing to save: an empty name, or the name
  the item already has. Otherwise starts the save and returns the trimmed
  name to show straight away.
*/
export function startRename({
  currentName,
  nextName,
  rename,
}: {
  currentName: string;
  nextName: string;
  rename: (name: string) => Promise<unknown>;
}): StartedRename | null {
  const name = nextName.trim();
  if (name.length === 0 || name === currentName) {
    return null;
  }
  const settled = rename(name).then(
    () => ({ isSaved: true as const }),
    (error: unknown) => ({ isSaved: false as const, error }),
  );
  return { name, settled };
}

/*
  How long the saved checkmark stays before it is gone. The CSS fade
  (rename-saved in globals.css) runs over the same span.
*/
export const RENAME_SAVED_VISIBLE_MS = 2000;
