# Flow groups: evidence

Checked on commit 5066eaa against the dev Convex deployment, in headless Chromium at 1280×800 on the "Product in poses" recipe. The before shots come from main at aa2c757.

## Demo

`demo-groups-cmd-g-drop-zone-grow-release-rename.mp4` (about 2 minutes) shows the following in order: Cmd+G, renaming with the saved check, Group selection from the right-click menu, the drop-zone highlight and the group growing on drop, a group carrying its members, nudging a member past the edge, an unwired node leaving, a wired node held in, dropping a node from the node bar into a group, and Shift+Cmd+G.

## Before (main)

| File | What it shows |
| --- | --- |
| before-01-right-click-no-app-menu.png | Right-clicking a node opens no Flock menu, only the browser's own, which a screenshot can't capture. |
| before-02-group-name-always-an-input.png | A new group's name is a bare text field that is always on, with no saved state. |
| before-03-node-dropped-half-out-group-unchanged.png | A node dropped half over a group: the group doesn't react or grow. |
| before-04-group-dragged-node-left-behind.png | Dragging that group leaves the node behind. |

## After (this branch)

| File | What it shows |
| --- | --- |
| after-01-context-menu-selection.png | Right-clicking a selection opens Flock's menu: Group selection, Duplicate, Copy and Delete, each with its shortcut. |
| after-02-cmd-g-group.png | Cmd+G wraps the selection with 40px of padding on each side and room for the name on top. |
| after-03-rename-input.png | Clicking the group name turns it into a field. |
| after-04-rename-saved-check.png | The new name shows at once and a green check confirms the save, then fades after about 2s. |
| after-05-second-group.png | A second group made with Group selection from the menu. |
| after-06-drop-zone-highlight.png | A node dragged over a group lights it up: solid dashed primary border and a tint. |
| after-07-group-grown-after-drop.png | After the drop the group grows to fit the node with padding. |
| after-08-nudged-member-grows-group.png | A member dragged partly past the edge stays in and the group grows. |
| after-09-dragged-out-leaves.png | An unwired member dragged wholly out leaves the group. |
| after-09b-wired-node-held.png | A member wired to another member stays in when dragged out, and the group grows to keep it. |
| after-10-rail-drop-into-group.png | A Note dropped from the node bar into a group joins it, and the group grows. |
| after-11-group-context-menu-ungroup.png | Right-clicking a group offers Ungroup (Shift+Cmd+G). |
| after-12-group-wider-than-1200.png | A group around every node is 1560px wide, with no "width ≤ 1200" error. |
| after-13-flow-title-saved-check.png | The flow title uses the same rename and shows the saved check. |
| after-14-paste-here-menu.png | Right-clicking empty canvas after a copy offers Paste here. |
| after-14b-pasted-at-pointer.png | The copy lands at the pointer. |
| after-15-duplicates-inside-group.png | Cmd+D and Cmd-drag copies of members land inside the group. |
| after-16-paste-inside-group.png | Cmd+V with the pointer over a group pastes the copy inside it. |

## Finding, now fixed

On 7a4d090, after a Shift-drag box selection and Cmd+G, React Flow's selection rectangle stayed over the new group and took the first click on its name. 5066eaa clears that rectangle after grouping. On 5066eaa the first click on the name opens the field (after-03-rename-input.png is that first click).

## Checks

| Check | Result |
| --- | --- |
| packages/flows vitest | 129 passed |
| apps/web vitest (rename, flows, MCP) | 204 passed |
| pnpm lint | 0 errors (3 existing warnings) |
| a. Cmd+G and Shift+Cmd+G | Pass |
| b. Context menus and Paste here | Pass |
| c. Drop-zone highlight, grow on drop, group carries the node | Pass |
| d. Partly out grows the group; wholly out leaves; a wired node is held | Pass |
| e. Node bar drop into a group | Pass |
| f. Group wider than 1200px | Pass (1560px) |
| g. Rename (first click right after a box selection and Cmd+G), saved check, Escape cancels, reload keeps the name, flow title | Pass |
| h. Paste, Cmd+D and Cmd-drag inside a group | Pass |
| Console errors during the runs | None |
