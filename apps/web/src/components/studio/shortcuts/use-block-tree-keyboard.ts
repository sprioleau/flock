"use client";

import { useEffect } from "react";
import { getActiveEditorStore } from "@/lib/editor-store";
import {
  resolveBlockTreeNavigation,
  type BlockTreeNavigationAction,
} from "@/lib/block-tree-navigation";
import { scrollBlockIntoView } from "../add-blocks/scroll-block-into-view";

/*
  Marks a region whose buttons may hand arrow keys and Shift+Enter to block
  navigation (the canvas breadcrumb bar): after clicking a path segment the
  focus sits on a button, and arrows mean nothing to a plain button.
*/
export const BLOCK_TREE_NAV_SCOPE_ATTRIBUTE = "data-block-tree-nav-scope";

/*
  Marks selection chrome drawn inside a block's shell (the header row with
  the tag and action row): its controls keep their own keys.
*/
export const BLOCK_CHROME_ATTRIBUTE = "data-block-chrome";

export interface BlockTreeKeyEvent {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
}

/*
  The parts of a DOM element the guard reads (duck-typed so the mapping is
  testable without a DOM).
*/
interface KeyTargetLike {
  tagName: string;
  isContentEditable?: boolean;
  hasAttribute: (name: string) => boolean;
  closest: (selector: string) => unknown;
}

function getKeyTarget(target: EventTarget | null): KeyTargetLike | null {
  if (target === null || typeof target !== "object") {
    return null;
  }
  const candidate = target as Partial<KeyTargetLike>;
  return typeof candidate.tagName === "string" &&
    typeof candidate.hasAttribute === "function" &&
    typeof candidate.closest === "function"
    ? (candidate as KeyTargetLike)
    : null;
}

/*
  Places where focus means "the canvas" rather than a control: nothing
  focused (body), or the frames surface itself (clicking a block focuses it,
  since blocks are not focusable).
*/
function getIsCanvasFocusTarget(target: KeyTargetLike): boolean {
  if (target.isContentEditable === true) {
    return false;
  }
  if (
    target.tagName === "BODY" ||
    target.tagName === "HTML" ||
    target.hasAttribute("data-frames-scroller")
  ) {
    return true;
  }
  /*
    Email content itself: a button or link block renders a real <a>, which
    takes focus when the block is clicked. That focus still means "the
    canvas" (Enter must not follow the link, the canvas never does), except
    for form fields and the selection chrome (tag and action row) drawn
    inside the block's shell.
  */
  const isFormField =
    target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
  return (
    !isFormField &&
    target.tagName !== "BUTTON" &&
    target.closest("[data-block-id]") !== null &&
    target.closest(`[${BLOCK_CHROME_ATTRIBUTE}]`) === null
  );
}

/*
  A button inside the breadcrumb bar: arrows and Shift+Enter belong to block
  navigation there, plain Enter stays the button's own click.
*/
function getIsInNavScope(target: KeyTargetLike): boolean {
  if (target.isContentEditable === true || target.closest("[role='dialog'],[role='menu']") !== null) {
    return false;
  }
  return target.tagName === "BUTTON" && target.closest(`[${BLOCK_TREE_NAV_SCOPE_ATTRIBUTE}]`) !== null;
}

/*
  The key mapping, guards included. Never steals a key from text editing,
  form fields, menus, dialogs or any focused control: it only answers when
  focus is on the canvas itself (or, for non-Enter keys, a breadcrumb
  button). Modifier combos other than Shift+Enter are left alone.
*/
export function getBlockTreeKeyAction(event: BlockTreeKeyEvent): BlockTreeNavigationAction | null {
  if (event.defaultPrevented === true || event.isComposing === true) {
    return null;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return null;
  }
  let action: BlockTreeNavigationAction | null = null;
  if (event.key === "Enter") {
    action = event.shiftKey ? "parent" : "child";
  } else if (!event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowRight")) {
    action = "next";
  } else if (!event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowLeft")) {
    action = "previous";
  }
  if (action === null) {
    return null;
  }
  const target = getKeyTarget(event.target);
  if (target === null) {
    return null;
  }
  if (getIsCanvasFocusTarget(target)) {
    return action;
  }
  return action !== "child" && getIsInNavScope(target) ? action : null;
}

/*
  Binds the block tree keys on the window for the ACTIVE draft's store.
  While an inline editor is open nothing fires (that editor owns Enter and
  the arrows). With a block selected, arrows are consumed even at the ends
  of a sibling list so the canvas never pans by surprise.
*/
export function useBlockTreeKeyboard(): void {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      const action = getBlockTreeKeyAction(event);
      if (action === null) {
        return;
      }
      const state = getActiveEditorStore().getState();
      if (state.editingBlockId !== null) {
        return;
      }
      const result = resolveBlockTreeNavigation({
        doc: state.doc,
        selectedBlockId: state.selectedBlockId,
        action,
      });
      if (result.kind === "none") {
        if (state.selectedBlockId !== null) {
          event.preventDefault();
        }
        return;
      }
      event.preventDefault();
      if (result.kind === "edit") {
        state.startTextEditing(result.blockId);
        return;
      }
      state.selectBlock(result.blockId);
      if (result.blockId !== null) {
        scrollBlockIntoView(result.blockId);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
