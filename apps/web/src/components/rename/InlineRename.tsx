"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { RenameSavedCheck } from "./RenameSavedCheck";
import { useOptimisticRename } from "./use-optimistic-rename";

/*
  A name that turns into a field when clicked. Enter or leaving the field
  saves it, Escape puts the old name back. The new name shows at once
  (useOptimisticRename) and a checkmark fades in beside it once the server
  has it. A failed save restores the old name with a toast.
*/
export function InlineRename({
  name,
  rename,
  ariaLabel,
  placeholder,
  maxLength = 80,
  className,
  labelClassName,
  inputClassName,
  testId,
}: {
  name: string;
  rename: (name: string) => Promise<unknown>;
  ariaLabel: string;
  placeholder?: string;
  maxLength?: number;
  className?: string;
  labelClassName?: string;
  inputClassName?: string;
  testId?: string;
}) {
  const { displayName, status, commit } = useOptimisticRename({ name, rename });
  const [draft, setDraft] = useState<string | null>(null);
  const isEditing = draft !== null;
  /*
    On a canvas the click that opens the field can also select the node it
    sits in, which pulls focus back to the node a moment later. A blur that
    soon after opening puts focus back in the field instead of saving.
  */
  const openedAtRef = useRef(0);
  const isCancelledRef = useRef(false);

  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      {isEditing ? (
        <input
          autoFocus
          aria-label={ariaLabel}
          placeholder={placeholder}
          maxLength={maxLength}
          value={draft}
          data-testid={testId === undefined ? undefined : `${testId}-input`}
          className={cn(
            "nodrag field-sizing-content h-7 min-w-[8ch] rounded-md border border-ring bg-background px-1.5 text-sm font-medium outline-none ring-3 ring-ring/40",
            inputClassName,
          )}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (!isCancelledRef.current && performance.now() - openedAtRef.current < 250) {
              const input = event.currentTarget;
              requestAnimationFrame(() => input.focus());
              return;
            }
            if (!isCancelledRef.current) {
              commit(draft);
            }
            isCancelledRef.current = false;
            setDraft(null);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              isCancelledRef.current = true;
              event.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          aria-label={`${ariaLabel}: ${displayName}. Click to rename`}
          data-testid={testId}
          className={cn(
            "nodrag h-7 min-w-0 truncate rounded-md border border-transparent px-1.5 text-left text-sm font-medium outline-none hover:border-border focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            labelClassName,
          )}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            openedAtRef.current = performance.now();
            isCancelledRef.current = false;
            setDraft(displayName);
          }}
        >
          {displayName}
        </button>
      )}
      <RenameSavedCheck status={status} />
    </div>
  );
}
