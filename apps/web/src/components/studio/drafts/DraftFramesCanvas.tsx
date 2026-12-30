"use client";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { useConvex, useQuery } from "convex/react";
import {
  BanIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
} from "lucide-react";
import { type EmailDocument } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getActiveEditorStore } from "@/lib/editor-store";
import { CANVAS_ZOOM_CHANGE_EVENT } from "../canvas-zoom-event";
import { CanvasCornerDock } from "../CanvasCornerDock";
import {
  CANVAS_DOCK_CLEARANCE_PX,
  CANVAS_DOCK_HEIGHT_PX,
  CANVAS_DOCK_OFFSET_PX,
  CanvasPill,
} from "../canvas-pill/CanvasPill";
import { cn } from "@/lib/utils";
import { useGenerationTargetDocumentId } from "../chat/agent-status";
import { useCanvasDragStore } from "../dnd/drag-drop-store";
import { ReadOnlyEmailPreview } from "../history/ReadOnlyEmailPreview";
import {
  EMPTY_FRAME_MIN_HEIGHT_CLASS,
  GenerationGlowBorder,
  GenerationWorkingOverlay,
  getDraftFrameSelectionClassName,
  DraftFrameLabel,
  getIsDocEmpty,
  PREVIEW_FRAME_WIDTH_PX,
} from "./draft-frame-chrome";
import {
  calculateFitCanvasViewport,
  CanvasZoomControls,
  DEFAULT_CANVAS_ZOOM_PERCENT,
  getDraftRevealScrollTarget,
  getFocalPointPreservingScrollTarget,
  getGroupFocusScrollTarget,
  getNextZoomPercent,
  getWholeFramesZoomPercent,
  type CanvasContentBounds,
} from "./canvas-zoom";
import { DraftActionsMenu, DraftContextMenu } from "./DraftActionsMenu";
import { buildDraftActionsModel, getDraftContextMenuDocumentId } from "./draft-actions";
import { DraftGroupSection } from "./DraftGroupSection";
import { useDraftGroupCanvasBridge } from "./draft-group-canvas-bridge";
import { UNGROUPED_DRAFT_GROUP_KEY, buildDraftGroupLayout } from "./draft-group-layout";
import { useDraftGroupActions } from "./use-draft-group-actions";
import { useDraftActions } from "./use-draft-actions";
import { CanvasContextMenu } from "./CanvasContextMenu";
import { getCanvasMenuAnchorPoint, getIsKeyboardContextMenu } from "./canvas-context-menu-anchor";
import { createNextDraft } from "./create-next-draft";
import { EditorDraftFrame } from "./EditorDraftFrame";
import {
  useCanvasDrafts,
  type DraftGroupListEntry,
  type DraftListEntry,
} from "./use-canvas-drafts";

/*
  Draft groups form vertical rows, while each group's drafts remain
  horizontal. One canvas scroller owns both axes and one scene-level zoom
  keeps group chrome, draft chrome, and email content spatially coherent.

  Simultaneous multi-frame editing remains bounded: the active draft and up
  to two siblings are full live editors; additional siblings become reactive
  previews and then lightweight placeholders. Activation changes styling and
  routing without remounting the active editor.
*/

/*
  Max simultaneous live editor frames (the active draft always holds a slot).
*/
const MAX_LIVE_EDITOR_FRAMES = 3;
/*
  Max sibling previews mounted with live subscriptions (demo scale ≤ 8 drafts/canvas).
*/
const MAX_LIVE_SIBLING_PREVIEWS = 8;

/*
  Canvas zoom is the actual scale applied to the natural email layout. The
  established 70% presentation remains the initial view while the complete
  frame chrome zooms with it.
*/
const CANVAS_FRAME_GAP_PX = 64;
const CANVAS_PAN_THRESHOLD_PX = 4;
const CANVAS_KEYBOARD_PAN_PX = 96;
/*
  Framing a draft (screen pixels): the gutter kept on each side of an active
  frame, which also holds its vertical toolbar, and the gap kept above the
  frame's label or group header.
*/
const DRAFT_REVEAL_GUTTER_PX = 48;
const CANVAS_TOP_INSET_PX = 16;
/*
  The first view zooms out no further than this to show whole frames, and
  in no further than 100% to hide a sliced one.
*/
const INITIAL_VIEW_MIN_ZOOM_PERCENT = 50;
const INITIAL_VIEW_MAX_ZOOM_PERCENT = 100;
const MAX_GROUP_FOCUS_ZOOM_PERCENT = 100;
/*
  The strip the dock occupies before it has measured itself.
*/
const DEFAULT_DOCK_RESERVED_PX =
  CANVAS_DOCK_OFFSET_PX + CANVAS_DOCK_HEIGHT_PX + CANVAS_DOCK_CLEARANCE_PX;

interface CanvasPanGesture {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startScrollLeft: number;
  startScrollTop: number;
  hasMoved: boolean;
}

function getIsInteractiveCanvasTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "button, a, input, textarea, select, [contenteditable='true'], [role='menuitem'], [data-testid='draft-frame']",
    ) !== null
  );
}

function getIsCanvasPanRegion(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-canvas-pan-region]") !== null;
}

export function DraftFramesCanvas({
  onActivateDraft,
  lastEditedAtMs,
}: {
  onActivateDraft: (documentId: Id<"documents">) => void;
  /*
    For the Save your work card's expiry countdown.
  */
  lastEditedAtMs?: number;
}) {
  const convexClient = useConvex();
  const { drafts, draftGroups, activeDocumentId, activeIndex } = useCanvasDrafts();
  const {
    renameGroup: updateDraftGroup,
    moveGroup: moveDraftGroup,
    moveDraftToGroup,
    createGroup,
    createGroupWithDraft,
    isCreateGroupAvailable,
  } = useDraftGroupActions();
  const [contextMenuPoint, setContextMenuPoint] = useState<{ x: number; y: number } | null>(
    null,
  );
  /*
    The right-click menu on a draft: which draft, and where it opened.
  */
  const [draftContextMenu, setDraftContextMenu] = useState<{
    documentId: string;
    point: { x: number; y: number };
  } | null>(null);
  const { getDraftActionHandlers, deleteDialog: draftDeleteDialog } = useDraftActions({
    drafts: drafts ?? [],
    activeDocumentId,
    onActivateDraft,
    onMoveDraft: moveDraftToGroup,
  });
  const renamingGroupKey = useDraftGroupCanvasBridge((state) => state.renamingGroupKey);
  const setRenamingGroupKey = useDraftGroupCanvasBridge((state) => state.setRenamingGroupKey);
  /*
    The document a live AI generation streams into (drafts menu flows) —
    only THAT frame shows the working state; clears when the turn settles.
  */
  const generationTargetDocumentId = useGenerationTargetDocumentId();
  const frameRefsById = useRef(new Map<string, HTMLDivElement>());
  const groupRefsByKey = useRef(new Map<string, HTMLElement>());
  const framesScrollerRef = useRef<HTMLDivElement>(null);
  const canvasSceneRef = useRef<HTMLDivElement>(null);
  const lastScrolledDocumentIdRef = useRef<string | null>(null);
  const pendingRevealRef = useRef<{ documentId: string; isInitialView: boolean } | null>(null);
  const pendingFocusedGroupKeyRef = useRef<string | null>(null);
  const panGestureRef = useRef<CanvasPanGesture | null>(null);
  const isSpacePressedRef = useRef(false);
  const shouldIgnoreNextCanvasClickRef = useRef(false);
  const [zoomPercent, setZoomPercent] = useState(DEFAULT_CANVAS_ZOOM_PERCENT);
  const [focusedGroupKey, setFocusedGroupKey] = useState<string | null>(null);
  const [groupPendingDelete, setGroupPendingDelete] = useState<DraftGroupListEntry | null>(null);
  const [isDeletePending, setIsDeletePending] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  /*
    How tall the bottom strip under the pill dock is right now (it grows
    while the review offer is open). The scroller pads its content by this
    much so nothing has to sit under the pills.
  */
  const [dockReservedPx, setDockReservedPx] = useState(DEFAULT_DOCK_RESERVED_PX);
  const groupRows = buildDraftGroupLayout({
    groups: draftGroups ?? [],
    drafts: drafts ?? [],
  });
  const activeDraft =
    activeDocumentId === null ? undefined : drafts?.find((draft) => draft._id === activeDocumentId);
  const activeGroupKey = activeDraft?.groupId ?? UNGROUPED_DRAFT_GROUP_KEY;
  const visibleFocusedGroupKey = focusedGroupKey ?? activeGroupKey;

  function setCanvasZoomAroundPoint({
    nextZoomPercent,
    focalPointPx,
  }: {
    nextZoomPercent: number;
    focalPointPx?: { xPx: number; yPx: number };
  }): void {
    if (nextZoomPercent === zoomPercent) {
      return;
    }
    const scroller = framesScrollerRef.current;
    if (scroller === null) {
      setZoomPercent(nextZoomPercent);
      return;
    }
    const focalPoint = focalPointPx ?? {
      xPx: scroller.clientWidth / 2,
      yPx: scroller.clientHeight / 2,
    };
    const target = getFocalPointPreservingScrollTarget({
      focalPointPx: focalPoint,
      previousZoomPercent: zoomPercent,
      nextZoomPercent,
      scrollLeftPx: scroller.scrollLeft,
      scrollTopPx: scroller.scrollTop,
    });
    setZoomPercent(nextZoomPercent);
    requestAnimationFrame(() => {
      scroller.scrollLeft = target.scrollLeftPx;
      scroller.scrollTop = target.scrollTopPx;
    });
  }

  function applyCanvasZoom(direction: "in" | "out"): void {
    setCanvasZoomAroundPoint({ nextZoomPercent: getNextZoomPercent(zoomPercent, direction) });
  }

  function fitDraftsToView(): void {
    const scroller = framesScrollerRef.current;
    const scene = canvasSceneRef.current;
    if (scroller === null || scene === null) {
      return;
    }
    const currentZoomFactor = zoomPercent / 100;
    const sceneRect = scene.getBoundingClientRect();
    const naturalWidthPx = sceneRect.width / currentZoomFactor;
    const naturalHeightPx = sceneRect.height / currentZoomFactor;
    const fitLayout = calculateFitCanvasViewport({
      viewportWidthPx: scroller.clientWidth,
      viewportHeightPx: Math.max(0, scroller.clientHeight - dockReservedPx),
      contentBounds: {
        leftPx: 0,
        topPx: 0,
        rightPx: naturalWidthPx,
        bottomPx: naturalHeightPx,
      },
      paddingPx: 0,
    });
    setZoomPercent(fitLayout.zoomPercent);
    requestAnimationFrame(() => {
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
    });
  }

  function resetCanvasZoom(): void {
    setCanvasZoomAroundPoint({ nextZoomPercent: DEFAULT_CANVAS_ZOOM_PERCENT });
  }

  function focusDraftGroup(groupKey: string): void {
    const scroller = framesScrollerRef.current;
    const groupElement = groupRefsByKey.current.get(groupKey);
    if (scroller === null || groupElement === undefined) {
      pendingFocusedGroupKeyRef.current = groupKey;
      setFocusedGroupKey(groupKey);
      return;
    }
    pendingFocusedGroupKeyRef.current = null;
    setFocusedGroupKey(groupKey);
    const groupBounds = {
      leftPx: groupElement.offsetLeft,
      topPx: groupElement.offsetTop,
      rightPx: groupElement.offsetLeft + groupElement.offsetWidth,
      bottomPx: groupElement.offsetTop + groupElement.offsetHeight,
    };
    /*
      Showing a group never zooms past 100%: a small group (a new, empty
      one) would otherwise fill the screen at the maximum zoom.
    */
    const groupZoomPercent = Math.min(
      calculateFitCanvasViewport({
        viewportWidthPx: scroller.clientWidth,
        viewportHeightPx: scroller.clientHeight,
        contentBounds: groupBounds,
        paddingPx: CANVAS_FRAME_GAP_PX,
      }).zoomPercent,
      MAX_GROUP_FOCUS_ZOOM_PERCENT,
    );
    setZoomPercent(groupZoomPercent);
    requestAnimationFrame(() => {
      const target = getGroupFocusScrollTarget({
        groupBounds,
        viewportWidthPx: scroller.clientWidth,
        viewportHeightPx: scroller.clientHeight,
        zoomPercent: groupZoomPercent,
      });
      scroller.scrollLeft = target.scrollLeftPx;
      scroller.scrollTop = target.scrollTopPx;
    });
  }

  /*
    Hands the breadcrumb's group picker and the drafts menu what only the
    canvas can do: frame a group and activate a draft. The ref always holds
    this render's handlers, so the bridge entries never go stale.
  */
  const canvasHandlersRef = useRef({ focusDraftGroup, onActivateDraft, applyCanvasZoom, fitDraftsToView });
  useLayoutEffect(() => {
    canvasHandlersRef.current = { focusDraftGroup, onActivateDraft, applyCanvasZoom, fitDraftsToView };
  });
  useEffect(() => {
    const { setCanvasHandlers } = useDraftGroupCanvasBridge.getState();
    setCanvasHandlers({
      focusGroup: (groupKey) => canvasHandlersRef.current.focusDraftGroup(groupKey),
      activateDraft: (documentId) => canvasHandlersRef.current.onActivateDraft(documentId),
      zoomCanvas: (direction) => canvasHandlersRef.current.applyCanvasZoom(direction),
      fitCanvasToView: () => canvasHandlersRef.current.fitDraftsToView(),
    });
    return () => {
      setCanvasHandlers({ focusGroup: null, activateDraft: null, zoomCanvas: null, fitCanvasToView: null });
      useDraftGroupCanvasBridge.getState().setRenamingGroupKey(null);
    };
  }, []);

  useEffect(() => {
    const pendingGroupKey = pendingFocusedGroupKeyRef.current;
    if (pendingGroupKey !== null && groupRefsByKey.current.has(pendingGroupKey)) {
      focusDraftGroup(pendingGroupKey);
    }
  }, [draftGroups]);

  function confirmDeleteDraftGroup(): void {
    if (groupPendingDelete === null || isDeletePending) {
      return;
    }
    setIsDeletePending(true);
    void convexClient
      .mutation(api.draftGroups.deleteGroup, { groupId: groupPendingDelete._id })
      .then(() => {
        setFocusedGroupKey(UNGROUPED_DRAFT_GROUP_KEY);
        getActiveEditorStore()
          .getState()
          .showNotice("Group removed. Its drafts are now in Ungrouped.");
      })
      .catch((error: unknown) => {
        console.error("delete draft group failed", error);
        getActiveEditorStore().getState().showNotice("Couldn't delete the group.");
      })
      .finally(() => {
        setIsDeletePending(false);
        setGroupPendingDelete(null);
      });
  }

  /*
    A right-click on a draft (its title bar or its email, but not text being
    edited, see getDraftContextMenuDocumentId) opens that draft's action
    menu. The canvas menu opens only on empty canvas: a right-click on a
    control or in editable text keeps the browser's own menu.
  */
  function handleCanvasContextMenu(event: ReactMouseEvent<HTMLDivElement>): void {
    const draftDocumentId = getDraftContextMenuDocumentId(event.target);
    if (draftDocumentId !== null) {
      event.preventDefault();
      setDraftContextMenu({
        documentId: draftDocumentId,
        point: { x: event.clientX, y: event.clientY },
      });
      return;
    }
    if (!getIsCanvasPanRegion(event.target) || getIsInteractiveCanvasTarget(event.target)) {
      return;
    }
    event.preventDefault();
    const nativeEvent = event.nativeEvent as MouseEvent & { pointerType?: string };
    setContextMenuPoint(
      getCanvasMenuAnchorPoint({
        clientX: event.clientX,
        clientY: event.clientY,
        isFromKeyboard: getIsKeyboardContextMenu({
          detail: event.detail,
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: nativeEvent.pointerType,
        }),
        canvasRect: event.currentTarget.getBoundingClientRect(),
      }),
    );
  }

  function createDraftFromCanvasMenu(): void {
    const canvasId = drafts?.[0]?.canvasId;
    if (canvasId === undefined) {
      return;
    }
    void createNextDraft({
      convexClient,
      canvasId,
      existingNames: (drafts ?? []).map((draft) => draft.name),
      groupId: activeDraft?.groupId,
    })
      .then((documentId) => onActivateDraft(documentId))
      .catch((error: unknown) => {
        console.error("createDocument (canvas menu) failed", error);
      });
  }

  function handleCanvasWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    event.preventDefault();
    const scrollerRect = event.currentTarget.getBoundingClientRect();
    setCanvasZoomAroundPoint({
      nextZoomPercent: getNextZoomPercent(zoomPercent, event.deltaY < 0 ? "in" : "out"),
      focalPointPx: {
        xPx: event.clientX - scrollerRect.left,
        yPx: event.clientY - scrollerRect.top,
      },
    });
  }

  /*
    Clicking the frames-surface BACKGROUND (the chrome around/between the
    frames) deselects the current block — the right rail then flips back to
    the Blocks tab (PropertyPanelSlot's deselect rule), so adding blocks is
    one click away. Scoped to this element only (never a document-level
    listener): a press that starts on a frame, a panel, or a toolbar records
    no position, and a drag released over the background moves >4px — both
    stay inert, so drops and marquee-ish gestures never clear the selection.
    An open inline editor commits first through its normal outside-click
    path: the background pointerdown blurs it before this click lands.
  */
  const backgroundPressPositionRef = useRef<{ x: number; y: number } | null>(null);
  function handleSurfacePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    const isBackground =
      getIsCanvasPanRegion(event.target) && !getIsInteractiveCanvasTarget(event.target);
    backgroundPressPositionRef.current =
      event.button === 0 && isBackground ? { x: event.clientX, y: event.clientY } : null;
    const shouldStartPan =
      event.pointerType !== "touch" &&
      useCanvasDragStore.getState().dragSource === null &&
      !getIsInteractiveCanvasTarget(event.target) &&
      (event.button === 1 || (event.button === 0 && (isSpacePressedRef.current || isBackground)));
    if (!shouldStartPan) {
      return;
    }
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    panGestureRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      startScrollTop: event.currentTarget.scrollTop,
      hasMoved: false,
    };
  }

  function handleSurfacePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const gesture = panGestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - gesture.startClientX;
    const deltaY = event.clientY - gesture.startClientY;
    if (!gesture.hasMoved && Math.hypot(deltaX, deltaY) <= CANVAS_PAN_THRESHOLD_PX) {
      return;
    }
    gesture.hasMoved = true;
    event.preventDefault();
    setIsPanning(true);
    event.currentTarget.scrollLeft = gesture.startScrollLeft - deltaX;
    event.currentTarget.scrollTop = gesture.startScrollTop - deltaY;
  }

  function endCanvasPan(event: ReactPointerEvent<HTMLDivElement>): void {
    const gesture = panGestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) {
      return;
    }
    shouldIgnoreNextCanvasClickRef.current = gesture.hasMoved;
    panGestureRef.current = null;
    setIsPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function cancelCanvasPan(scroller: HTMLDivElement): void {
    const gesture = panGestureRef.current;
    if (gesture !== null && scroller.hasPointerCapture(gesture.pointerId)) {
      scroller.releasePointerCapture(gesture.pointerId);
    }
    panGestureRef.current = null;
    backgroundPressPositionRef.current = null;
    shouldIgnoreNextCanvasClickRef.current = false;
    isSpacePressedRef.current = false;
    setIsPanning(false);
  }

  function handleSurfaceClick(event: ReactMouseEvent<HTMLDivElement>): void {
    if (shouldIgnoreNextCanvasClickRef.current) {
      shouldIgnoreNextCanvasClickRef.current = false;
      backgroundPressPositionRef.current = null;
      return;
    }
    const pressedAt = backgroundPressPositionRef.current;
    backgroundPressPositionRef.current = null;
    const isBackgroundClick =
      getIsCanvasPanRegion(event.target) &&
      !getIsInteractiveCanvasTarget(event.target) &&
      pressedAt !== null &&
      Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) <=
        CANVAS_PAN_THRESHOLD_PX;
    if (!isBackgroundClick || useCanvasDragStore.getState().dragSource !== null) {
      return;
    }
    getActiveEditorStore().getState().selectBlock(null);
  }

  function handleCanvasKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      isSpacePressedRef.current = true;
      return;
    }
    /*
      Shift+F10 and the context-menu key open the canvas menu. Handled here
      as well as through the contextmenu event, which not every browser
      fires for the keyboard; preventDefault keeps it from opening twice.
    */
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      setContextMenuPoint(
        getCanvasMenuAnchorPoint({ clientX: 0, clientY: 0, isFromKeyboard: true, canvasRect: rect }),
      );
      return;
    }
    if (event.key === "Escape") {
      cancelCanvasPan(event.currentTarget);
      return;
    }
    /*
      With a block selected the arrows walk its siblings instead
      (useBlockTreeKeyboard), so they must not also pan the canvas.
    */
    if (event.key.startsWith("Arrow") && getActiveEditorStore().getState().selectedBlockId !== null) {
      return;
    }
    const delta = event.shiftKey ? CANVAS_KEYBOARD_PAN_PX * 2 : CANVAS_KEYBOARD_PAN_PX;
    const scrollTargetByKey: Record<string, { left: number; top: number }> = {
      ArrowLeft: { left: -delta, top: 0 },
      ArrowRight: { left: delta, top: 0 },
      ArrowUp: { left: 0, top: -delta },
      ArrowDown: { left: 0, top: delta },
    };
    const target = scrollTargetByKey[event.key];
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    event.currentTarget.scrollBy({ ...target, behavior: "smooth" });
  }

  function handleCanvasKeyUp(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === " ") {
      isSpacePressedRef.current = false;
    }
  }

  /*
    Screen-size canvas chrome (the selected block's header) re-measures
    whether it fits above its block when the zoom changes.
  */
  useEffect(() => {
    window.dispatchEvent(new Event(CANVAS_ZOOM_CHANGE_EVENT));
  }, [zoomPercent]);

  function getInitialViewZoomPercent(): number {
    const scroller = framesScrollerRef.current;
    const scene = canvasSceneRef.current;
    const groupElement = groupRefsByKey.current.get(activeGroupKey);
    if (scroller === null || scene === null || groupElement === undefined) {
      return zoomPercent;
    }
    const zoomFactor = zoomPercent / 100;
    const sceneLeftPx = scene.getBoundingClientRect().left;
    const frameRightEdgesPx = Array.from(
      groupElement.querySelectorAll<HTMLElement>("[data-testid='draft-frame']"),
    )
      .map((frame) => (frame.getBoundingClientRect().right - sceneLeftPx) / zoomFactor)
      .sort((first, second) => first - second);
    return getWholeFramesZoomPercent({
      viewportWidthPx: scroller.clientWidth,
      frameRightEdgesPx,
      frameGapPx: CANVAS_FRAME_GAP_PX,
      minZoomPercent: INITIAL_VIEW_MIN_ZOOM_PERCENT,
      maxZoomPercent: INITIAL_VIEW_MAX_ZOOM_PERCENT,
    });
  }

  function revealDraft({
    documentId,
    isInitialView,
  }: {
    documentId: string;
    isInitialView: boolean;
  }): void {
    const scroller = framesScrollerRef.current;
    const frameElement = frameRefsById.current.get(documentId);
    if (scroller === null || frameElement === undefined) {
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    function toContentBounds(rect: DOMRect): CanvasContentBounds {
      return {
        leftPx: rect.left - scrollerRect.left + scroller!.scrollLeft,
        topPx: rect.top - scrollerRect.top + scroller!.scrollTop,
        rightPx: rect.right - scrollerRect.left + scroller!.scrollLeft,
        bottomPx: rect.bottom - scrollerRect.top + scroller!.scrollTop,
      };
    }
    const frameBounds = toContentBounds(frameElement.getBoundingClientRect());
    let targetRect = frameBounds;
    let isOpeningAtGroupStart = false;
    const groupElement = groupRefsByKey.current.get(activeGroupKey);
    if (isInitialView && groupElement !== undefined) {
      /*
        The opening view leads with the group header, and stays at the
        group's first frame when the active one is already in view there.
      */
      const groupBounds = toContentBounds(groupElement.getBoundingClientRect());
      isOpeningAtGroupStart = frameBounds.rightPx <= scroller.clientWidth;
      targetRect = { ...frameBounds, topPx: groupBounds.topPx };
    }
    const target = getDraftRevealScrollTarget({
      targetRect,
      viewportWidthPx: scroller.clientWidth,
      viewportHeightPx: scroller.clientHeight,
      scrollLeftPx: scroller.scrollLeft,
      scrollTopPx: scroller.scrollTop,
      gutterPx: DRAFT_REVEAL_GUTTER_PX,
      topInsetPx: CANVAS_TOP_INSET_PX,
      bottomInsetPx: dockReservedPx,
      shouldAlignTop: isInitialView,
    });
    /*
      An opening view that starts at the group's first frame stays at the
      canvas's left edge: the zoom was chosen for exactly that position.
    */
    scroller.scrollTo({
      left: isOpeningAtGroupStart ? 0 : target.scrollLeftPx,
      top: target.scrollTopPx,
      behavior: isInitialView ? "auto" : "smooth",
    });
  }

  /*
    Bring the newly activated frame into view. Depends on `drafts` too: on a
    deep link the store connects BEFORE the draft-list subscription resolves,
    so the frame element doesn't exist on the first run — the retry when the
    list arrives positions it. The ref guards against re-scrolling (yanking a
    manually scrolled view) on unrelated list updates like renames.

    The FIRST framing is the canvas's opening view: it shows whole frames
    only (getWholeFramesZoomPercent) and includes the group header. Later
    ones (switching drafts, New draft) keep the zoom and frame the draft with
    room for its toolbar (getDraftRevealScrollTarget). A zoom change has to
    render before anything can be measured, so it parks the reveal until the
    layout effect below.
  */
  const frameActiveDraft = useEffectEvent((documentId: string) => {
    if (!frameRefsById.current.has(documentId)) {
      return;
    }
    const isInitialView = lastScrolledDocumentIdRef.current === null;
    lastScrolledDocumentIdRef.current = documentId;
    if (isInitialView) {
      const initialZoomPercent = getInitialViewZoomPercent();
      if (initialZoomPercent !== zoomPercent) {
        pendingRevealRef.current = { documentId, isInitialView };
        requestAnimationFrame(() => setZoomPercent(initialZoomPercent));
        return;
      }
    }
    revealDraft({ documentId, isInitialView });
  });

  useEffect(() => {
    if (activeDocumentId === null || activeDocumentId === lastScrolledDocumentIdRef.current) {
      return;
    }
    frameActiveDraft(activeDocumentId);
  }, [activeDocumentId, drafts]);

  const revealPendingDraft = useEffectEvent(() => {
    const pending = pendingRevealRef.current;
    if (pending === null) {
      return;
    }
    pendingRevealRef.current = null;
    revealDraft(pending);
  });

  useLayoutEffect(() => {
    revealPendingDraft();
  }, [zoomPercent]);

  const previousDraft = activeIndex > 0 && drafts !== undefined ? drafts[activeIndex - 1]! : null;
  const nextDraft =
    drafts !== undefined && activeIndex >= 0 && activeIndex < drafts.length - 1
      ? drafts[activeIndex + 1]!
      : null;

  /*
    Frame tiers, precomputed in canvas order so membership stays stable as
    you walk the row: the first MAX_LIVE_EDITOR_FRAMES drafts are live
    editors (the active draft ALWAYS holds a slot, wherever it sits), then
    live previews up to their cap, then placeholders.
  */
  const liveEditorIds = new Set<string>();
  const liveSiblingPreviewIds = new Set<string>();
  if (activeDocumentId !== null) {
    liveEditorIds.add(activeDocumentId);
  }
  for (const draft of drafts ?? []) {
    if (liveEditorIds.has(draft._id)) {
      continue;
    }
    if (liveEditorIds.size < MAX_LIVE_EDITOR_FRAMES) {
      liveEditorIds.add(draft._id);
    } else if (liveSiblingPreviewIds.size < MAX_LIVE_SIBLING_PREVIEWS) {
      liveSiblingPreviewIds.add(draft._id);
    }
  }

  const moveDestinations = [
    { groupId: UNGROUPED_DRAFT_GROUP_KEY, name: "Ungrouped" },
    ...(draftGroups ?? []).map((group) => ({ groupId: group._id, name: group.name })),
  ];

  function getDraftActionsModel(draft: DraftListEntry, groupKey: string) {
    return buildDraftActionsModel({
      currentGroupId: groupKey,
      groups: moveDestinations,
      draftCount: drafts?.length ?? 0,
      isImported: draft.htmlImport?.sourceDocumentId !== undefined,
    });
  }

  const contextMenuDraft =
    draftContextMenu === null
      ? null
      : (drafts ?? []).find((draft) => draft._id === draftContextMenu.documentId) ?? null;
  const contextMenuGroupKey =
    groupRows.find((row) => row.drafts.some((draft) => draft._id === contextMenuDraft?._id))
      ?.key ?? UNGROUPED_DRAFT_GROUP_KEY;

  function renderDraftFrame(draft: DraftListEntry, groupKey: string) {
    const isActive = draft._id === activeDocumentId;
    const isGenerationTarget = draft._id === generationTargetDocumentId;
    function registerFrameRef(element: HTMLDivElement | null): void {
      if (element === null) {
        frameRefsById.current.delete(draft._id);
      } else {
        frameRefsById.current.set(draft._id, element);
      }
    }
    const frameActions = (
      <DraftActionsMenu
        draftName={draft.name}
        model={getDraftActionsModel(draft, groupKey)}
        handlers={getDraftActionHandlers({ draft, groupKey })}
      />
    );
    if (liveEditorIds.has(draft._id)) {
      return (
        <div key={draft._id} className="shrink-0" role="listitem">
          <EditorDraftFrame
            draft={draft}
            isActive={isActive}
            isGenerationTarget={isGenerationTarget}
            zoomPercent={100}
            frameActions={frameActions}
            onActivate={() => onActivateDraft(draft._id)}
            registerFrameRef={registerFrameRef}
          />
        </div>
      );
    }
    return (
      <div key={draft._id} className="shrink-0" role="listitem">
        <SiblingDraftFrame
          draft={draft}
          shouldMountLivePreview={liveSiblingPreviewIds.has(draft._id)}
          isGenerationTarget={isGenerationTarget}
          zoomPercent={100}
          frameActions={frameActions}
          onActivate={() => onActivateDraft(draft._id)}
          registerFrameRef={registerFrameRef}
        />
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-testid="draft-frames-canvas">
      {/*
        THE one scroll region (owner decision): frames grow with their
        content — no frame has an inner scroller — so this surface scrolls
        both axes: horizontally across frames, vertically through the
        tallest one. Frames stay top-aligned (items-start).
      */}
      {/*
        Chrome surface: darker-than-panels in dark mode (Figma-style canvas);
        the light value is unchanged. Email pixels inside frames come from
        document inline styles and never react to the app theme.
        data-frames-scroller: the dnd layer edge-scrolls this surface
        during palette drags (see CanvasDndContext).
      */}
      <div
        ref={framesScrollerRef}
        className={cn(
          "canvas-dotted-background relative min-h-0 flex-1 overflow-auto bg-neutral-200/70 outline-none dark:bg-black/40",
          isPanning ? "cursor-grabbing select-none" : "cursor-grab",
        )}
        tabIndex={0}
        role="region"
        aria-label="Draft groups canvas. Drag blank space or use arrow keys to pan."
        data-frames-scroller
        data-canvas-pan-region
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={endCanvasPan}
        onPointerCancel={endCanvasPan}
        onClick={handleSurfaceClick}
        onContextMenu={handleCanvasContextMenu}
        onWheel={handleCanvasWheel}
        onKeyDown={handleCanvasKeyDown}
        onKeyUp={handleCanvasKeyUp}
        onBlur={(event) => cancelCanvasPan(event.currentTarget)}
        style={{ scrollPaddingTop: CANVAS_TOP_INSET_PX, scrollPaddingBottom: dockReservedPx }}
      >
        {/*
          Padding outside the scene's zoom. Bottom: the strip under the pill
          dock, so the canvas can always scroll its last pixels above the
          pills instead of leaving them underneath. Right: the last draft can
          scroll clear of the right panel with room for its toolbar.
        */}
        <div
          className="flex w-max min-w-full justify-center"
          style={{ paddingBottom: dockReservedPx, paddingRight: DRAFT_REVEAL_GUTTER_PX }}
        >
          <div
            ref={canvasSceneRef}
            className="flex w-max min-w-max flex-col gap-16 p-16"
            style={
              {
                zoom: zoomPercent / 100,
                /*
                  Read by canvas chrome that must stay at screen size
                  (block tag, outlines, frame labels, group headers, pins):
                  they divide by it to undo the scene zoom.
                */
                "--canvas-zoom": zoomPercent / 100,
              } as CSSProperties
            }
            data-canvas-scene
            data-canvas-pan-region
          >
            {groupRows.map((row, rowIndex) => {
              const groupIndex =
                row.group === null
                  ? -1
                  : (draftGroups ?? []).findIndex((group) => group._id === row.group?._id);
              return (
                <div
                  key={row.key}
                  ref={(element) => {
                    if (element === null) {
                      groupRefsByKey.current.delete(row.key);
                    } else {
                      groupRefsByKey.current.set(row.key, element);
                    }
                  }}
                  className="w-max shrink-0"
                  data-canvas-pan-region
                  data-draft-group-row={row.key}
                >
                  <DraftGroupSection
                    groupId={row.key}
                    name={row.group?.name ?? "Ungrouped"}
                    description={row.group?.description}
                    draftCount={row.drafts.length}
                    /*
                      Ungrouped drafts sit on the bare canvas: no region, and
                      no title at all until some group exists to tell them
                      apart from.
                    */
                    isRegion={row.group !== null}
                    isTitleVisible={row.group !== null || (draftGroups?.length ?? 0) > 0}
                    isFocused={visibleFocusedGroupKey === row.key}
                    isRenaming={renamingGroupKey === row.key}
                    onRenamingChange={(isRenaming) =>
                      setRenamingGroupKey(isRenaming ? row.key : null)
                    }
                    onFocusGroup={focusDraftGroup}
                    onRenameGroup={row.group === null ? undefined : updateDraftGroup}
                    onDeleteGroup={
                      row.group === null
                        ? undefined
                        : () => {
                            setGroupPendingDelete(row.group);
                          }
                    }
                    onMoveGroup={row.group === null ? undefined : moveDraftGroup}
                    isMoveUpDisabled={groupIndex <= 0}
                    isMoveDownDisabled={
                      groupIndex < 0 || groupIndex >= (draftGroups?.length ?? 0) - 1
                    }
                    data-canvas-pan-region
                    data-group-row-index={rowIndex}
                  >
                    {row.drafts.map((draft) => renderDraftFrame(draft, row.key))}
                  </DraftGroupSection>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <CanvasContextMenu
        point={contextMenuPoint}
        onClose={() => setContextMenuPoint(null)}
        onNewDraft={createDraftFromCanvasMenu}
        onNewGroup={createGroup}
        onGroupActiveDraft={() => {
          if (activeDraft !== undefined) {
            createGroupWithDraft(activeDraft._id);
          }
        }}
        onZoomToFit={fitDraftsToView}
        activeDraftName={activeDraft?.name ?? null}
        isCreateAvailable={isCreateGroupAvailable && (drafts?.length ?? 0) > 0}
      />

      {contextMenuDraft !== null && draftContextMenu !== null ? (
        <DraftContextMenu
          point={draftContextMenu.point}
          draftName={contextMenuDraft.name}
          model={getDraftActionsModel(contextMenuDraft, contextMenuGroupKey)}
          handlers={getDraftActionHandlers({
            draft: contextMenuDraft,
            groupKey: contextMenuGroupKey,
          })}
          onClose={() => setDraftContextMenu(null)}
        />
      ) : null}
      {draftDeleteDialog}

      {/*
        The pill dock owns both bottom corners. The canvas hands it what only
        the canvas knows: the draft arrows and the zoom pill.
      */}
      <CanvasCornerDock
        lastEditedAtMs={lastEditedAtMs}
        onReservedHeightChange={setDockReservedPx}
        trailing={
          <>
            {(drafts?.length ?? 0) > 1 ? (
              <DraftArrowsPill
                onPrevious={
                  previousDraft === null ? undefined : () => onActivateDraft(previousDraft._id)
                }
                onNext={nextDraft === null ? undefined : () => onActivateDraft(nextDraft._id)}
              />
            ) : null}
            <CanvasZoomControls
              zoomPercent={zoomPercent}
              onZoomChange={applyCanvasZoom}
              onFitToView={fitDraftsToView}
              onResetZoom={resetCanvasZoom}
            />
          </>
        }
      />

      <Dialog
        open={groupPendingDelete !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen && !isDeletePending) {
            setGroupPendingDelete(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete “{groupPendingDelete?.name}”?</DialogTitle>
            <DialogDescription>
              The group will be removed, but its drafts will be kept and moved to Ungrouped.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={isDeletePending} />}>
              Cancel
            </DialogClose>
            <Button
              variant="destructive"
              disabled={isDeletePending}
              onClick={confirmDeleteDraftGroup}
            >
              {isDeletePending ? <Loader2Icon className="animate-spin" /> : null}
              Delete group
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/*
  A sibling frame past the editor cap: same-size label + live read-only
  preview (or a placeholder). Activation changes only its interaction role.
*/
function SiblingDraftFrame({
  draft,
  shouldMountLivePreview,
  isGenerationTarget,
  zoomPercent,
  frameActions,
  onActivate,
  registerFrameRef,
}: {
  draft: DraftListEntry;
  shouldMountLivePreview: boolean;
  isGenerationTarget: boolean;
  zoomPercent: number;
  frameActions?: React.ReactNode;
  onActivate: () => void;
  registerFrameRef: (element: HTMLDivElement | null) => void;
}) {
  /*
    Reject-with-affordance (owner decision §8.3 — never activate-on-hover):
    while a drag is live, preview frames dim/desaturate and show a static
    hint badge (previews are never a drop target for ANY drag source).
    Static, not hover-driven: pointer capture during a dnd gesture means
    :hover never updates on other elements.
  */
  const isDragActive = useCanvasDragStore((state) => state.dragSource !== null);
  return (
    <div
      ref={registerFrameRef}
      className="flex shrink-0 flex-col"
      style={{ width: PREVIEW_FRAME_WIDTH_PX, zoom: zoomPercent / 100 }}
      data-testid="draft-frame"
      data-active="false"
      data-document-id={draft._id}
      data-draft-name={draft.name}
      data-generation-target={isGenerationTarget || undefined}
    >
      <DraftFrameLabel
        draft={draft}
        isActive={false}
        onActivate={onActivate}
        actions={frameActions}
      />
      {/*
        Positioning wrapper for the generation glow (switch-away-mid-
        generation: ops keep landing in the target draft even as a sibling,
        so the glow follows the frame; activation stays enabled — the frame
        is read-only here anyway).
      */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {isGenerationTarget && <GenerationGlowBorder />}
        {/*
          div-with-button-semantics: the preview markup contains links/buttons
          (inert via pointer-events-none), which must not nest inside a real
          <button> (invalid interactive-content nesting → React dev warning).
        */}
        <div
          role="button"
          tabIndex={0}
          onClick={onActivate}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onActivate();
            }
          }}
          aria-label={`Activate draft ${draft.name}`}
          className={cn(
            /*
              Full scaled content, no inner scroller — consistent with the
              editor frames' height-follows-content behavior.
            */
            "relative overflow-hidden rounded-lg border text-left transition-[box-shadow,opacity,filter]",
            getDraftFrameSelectionClassName(false),
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            isDragActive
              ? "cursor-not-allowed opacity-50 saturate-50"
              : /*
                  Hover lifts the frame instead of ringing it: a coloured ring
                  read as a second active draft, and it lingered on the
                  previous draft under the pointer after New draft.
                */
                "cursor-pointer hover:shadow-md",
          )}
          data-testid="draft-frame-preview"
          data-drop-rejected={isDragActive || undefined}
        >
          {isDragActive && (
            <div className="absolute inset-0 z-10 flex items-start justify-center pt-10">
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-background/95 px-2.5 py-1 text-xs text-muted-foreground shadow-sm">
                <BanIcon className="size-3.5" aria-hidden />
                Drops go to the active draft
              </span>
            </div>
          )}
          {shouldMountLivePreview ? (
            <LiveSiblingPreview documentId={draft._id} isGenerationTarget={isGenerationTarget} />
          ) : (
            <div className="flex h-40 items-center justify-center rounded-lg border bg-background text-xs text-muted-foreground">
              Click to open this draft
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/*
  Reactive read-only preview: collaborators' edits to the sibling appear live.
*/
function LiveSiblingPreview({
  documentId,
  isGenerationTarget,
}: {
  documentId: Id<"documents">;
  isGenerationTarget: boolean;
}) {
  const snapshot = useQuery(api.documents.getDocument, { documentId });
  if (snapshot === undefined || snapshot === null) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border bg-background">
        <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  const isDocEmpty = getIsDocEmpty(snapshot.doc as EmailDocument);
  return (
    <div className={cn("relative flex flex-col", isDocEmpty && EMPTY_FRAME_MIN_HEIGHT_CLASS)}>
      <ReadOnlyEmailPreview doc={snapshot.doc as EmailDocument} />
      {isGenerationTarget && isDocEmpty && <GenerationWorkingOverlay />}
    </div>
  );
}

/*
  Previous and next draft, docked beside the zoom pill. They used to float
  at the canvas's side edges at 60% opacity, over whatever email was behind
  them. The toolbar's draft chevrons do the same job, so on a narrow canvas
  this pill is the first to step aside.
*/
function DraftArrowsPill({
  onPrevious,
  onNext,
}: {
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  return (
    <CanvasPill className="gap-0.5 px-1.5 @max-[40rem]/dock:hidden">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onPrevious}
        disabled={onPrevious === undefined}
        aria-label="Previous draft"
        title="Previous draft"
        data-testid="frames-arrow-prev"
      >
        <ChevronLeftIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onNext}
        disabled={onNext === undefined}
        aria-label="Next draft"
        title="Next draft"
        data-testid="frames-arrow-next"
      >
        <ChevronRightIcon />
      </Button>
    </CanvasPill>
  );
}
