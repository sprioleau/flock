import { Extension } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";

/*
  Text undo INSIDE one inline editing session: ⌘Z / Ctrl+Z undo typing,
  ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y redo it, the way any text field behaves.

  This does not compete with the canvas history. The session still commits
  ONE updateText op when the editor closes (the store's history spine stays
  the single record of document changes); this plugin only walks the
  uncommitted keystrokes of the open session, and it starts empty every time
  the editor mounts. Remote collab steps are not added to it (prosemirror
  collab marks them addToHistory false), so undo never reverts a
  collaborator's typing.

  The canvas key router ignores contenteditable targets, so these keys
  reach only this editor while it has focus.
*/
export function createSessionTextHistoryExtension(): Extension {
  return Extension.create({
    name: "sessionTextHistory",
    addProseMirrorPlugins() {
      return [history()];
    },
    addKeyboardShortcuts() {
      return {
        "Mod-z": () => undo(this.editor.state, this.editor.view.dispatch),
        "Shift-Mod-z": () => redo(this.editor.state, this.editor.view.dispatch),
        "Mod-y": () => redo(this.editor.state, this.editor.view.dispatch),
      };
    },
  });
}
