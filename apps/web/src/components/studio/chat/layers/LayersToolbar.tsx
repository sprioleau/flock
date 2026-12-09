"use client";

import {
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  LocateFixedIcon,
  Rows3Icon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { cn } from "@/lib/utils";

const FOCUS_RING_CLASS_NAME =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const ICON_BUTTON_CLASS_NAME = cn(
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
  FOCUS_RING_CLASS_NAME,
);

export type LayersToolbarActions = {
  onQueryChange: (query: string) => void;
  /*
    ArrowDown in the filter field hands focus to the tree.
  */
  onEnterTree: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onCollapseToSections: () => void;
  onFollowSelectionChange: (isFollowing: boolean) => void;
};

function ToolbarIconButton({
  icon: Icon,
  button,
}: {
  icon: LucideIcon;
  button: { label: string; onClick: () => void; isPressed?: boolean };
}) {
  return (
    <IconButtonTooltip label={button.label} side="bottom">
      <button
        type="button"
        aria-label={button.label}
        aria-pressed={button.isPressed}
        className={cn(ICON_BUTTON_CLASS_NAME, button.isPressed === true && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")}
        onClick={button.onClick}
      >
        <Icon className="size-4" aria-hidden />
      </button>
    </IconButtonTooltip>
  );
}

/*
  One compact row above the tree: a filter field, then fold and unfold
  controls and the follow-selection switch.
*/
export function LayersToolbar({
  state,
  actions,
}: {
  state: { query: string; isFollowingSelection: boolean };
  actions: LayersToolbarActions;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 border-b px-2 py-1.5">
      <div className="relative flex min-w-0 flex-1 items-center">
        <SearchIcon className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Filter layers"
          placeholder="Filter layers"
          value={state.query}
          className={cn(
            "h-7 w-full min-w-0 rounded-[7px] border border-input bg-transparent pr-7 pl-7 text-sm placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden",
            FOCUS_RING_CLASS_NAME,
          )}
          onChange={(event) => actions.onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && state.query.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              actions.onQueryChange("");
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              actions.onEnterTree();
            }
          }}
        />
        {state.query.length > 0 && (
          <button
            type="button"
            aria-label="Clear filter"
            className={cn(
              "absolute right-1 inline-flex size-5 cursor-pointer items-center justify-center rounded-[5px] text-muted-foreground hover:text-foreground",
              FOCUS_RING_CLASS_NAME,
            )}
            onClick={() => actions.onQueryChange("")}
          >
            <XIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <ToolbarIconButton icon={ChevronsUpDownIcon} button={{ label: "Expand all", onClick: actions.onExpandAll }} />
      <ToolbarIconButton icon={ChevronsDownUpIcon} button={{ label: "Collapse all", onClick: actions.onCollapseAll }} />
      <ToolbarIconButton icon={Rows3Icon} button={{ label: "Sections only", onClick: actions.onCollapseToSections }} />
      <ToolbarIconButton
        icon={LocateFixedIcon}
        button={{
          label: "Follow selection",
          isPressed: state.isFollowingSelection,
          onClick: () => actions.onFollowSelectionChange(!state.isFollowingSelection),
        }}
      />
    </div>
  );
}
