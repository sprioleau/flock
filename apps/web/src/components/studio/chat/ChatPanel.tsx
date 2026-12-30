"use client";

import { usePublishSuggestionInbox } from "@/lib/suggestions/suggestion-inbox-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import {
  MessagesSquareIcon,
  MicIcon,
  MousePointerClickIcon,
  PanelLeftCloseIcon,
  ArrowUpIcon,
  BoxSelectIcon,
  XIcon,
  LayersIcon,
  VideoIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@convex/_generated/api";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditorStore } from "@/lib/editor-store";
import { useSessionBrandKit } from "../brand-kit/useActiveBrandKit";
import { usePersonaAdvisors } from "@/lib/personas/use-persona-advisors";
import { usePublishBlockSuggestion } from "@/lib/suggestions/suggestion-surface-store";
import { useSuggestions } from "@/lib/suggestions/use-suggestions";
import { cn } from "@/lib/utils";
import { ActiveDraftIndicator } from "../drafts/ActiveDraftIndicator";
import { updatePanelPreferences, usePanelPreferences } from "../panel-preferences";
import { RightRailTabButton } from "../PropertyPanelSlot";
import { ShortcutKbd } from "../shortcuts/ShortcutKbd";
import { setAgentStep, setIsAgentTurnActive } from "../agent-work/agent-work-store";
import { getLiveStep } from "../agent-work/agent-step";
import { publishAgentBusyState } from "./agent-status";
import { useIsAnyDesignCheckRunning } from "./design-check-activity";
import { getChatMessageText } from "./durable-chat";
import { ChatMessageList } from "./ChatMessageList";
import { LayersPanel } from "./LayersPanel";
import { getPromptDispatchAction } from "./chat-submit";
import { registerComposerHandoffHandlers } from "./composer-handoff";
import { QueuedMessageList } from "./QueuedMessageList";
import { SuggestionCard } from "./SuggestionCard";
import { useMessageQueue } from "./use-message-queue";
import { usePromptHistory } from "./use-prompt-history";
import { useSpeechInput } from "./use-speech-input";
import { SpokenReferenceChips, SpokenTranscript } from "../voice/SpokenTranscript";
import { SpokenReferenceHighlights } from "../voice/SpokenReferenceHighlights";
import { collectSpokenReferences, useSpokenReferencesStore } from "../voice/spoken-references-store";
import { useSpokenReferences } from "../voice/use-spoken-references";
import { AreaPickLayer } from "../pointing/AreaPickLayer";
import { RecordLayer } from "../pointing/RecordLayer";
import { HoldPointLayer } from "../pointing/HoldPointLayer";
import { PickedChips } from "../pointing/PickedChips";
import { EMPTY_ATTACHMENT, takePicked, usePointingStore, type MessageAttachment } from "../pointing/pointing-store";
import { useVoiceModeStore } from "../voice-mode/voice-mode-store";
import { useFlockChat } from "./use-flock-chat";
import { BrandKitChatArtifact } from "./widgets/BrandKitChatArtifact";
import { buildTurnArtifactNodes, getPersistedBrandKitJobIds } from "./persisted-turn-artifacts";
import { CountBadge } from "@/components/studio/CountBadge";

const EXPANDED_WIDTH_PX = 360;
const COLLAPSED_WIDTH_PX = 48;

/*
  The Phase 3 chat panel: a real AI chat whose streamed operations apply live
  to the studio canvas. Collapsible with an animated width transition —
  COLLAPSED by default (owner decision: the canvas is the product; the rail
  badge keeps recommendations visible), with the persisted per-browser
  preference winning after the first expand/collapse (panel-preferences.ts).
  The rail and the panel body cross-fade so neither state pops in. ⌘B
  toggles the panel (StudioShortcuts); ⌘K and the slash-summon overlay reach
  the composer through the handoff seam below.

  Chat-UX layer (this file wires, the hooks decide):
  - Submitting while the agent is busy QUEUES the message (FIFO, editable
    until sent — see use-message-queue.ts); the composer is never disabled.
  - ArrowUp/ArrowDown recall prompt history (see use-prompt-history.ts).
  - "Busy" includes a pending sendTestEmail approval — queued messages hold
    until the user approves/denies, and hold again if a turn errors.
*/

export function ChatPanel() {
  /*
    Persisted per-browser expand state — collapsed on a fresh profile, the
    user's last choice afterwards. Every toggle writes through the
    preference, so clicks and shortcuts persist alike.
  */
  const isExpanded = usePanelPreferences().isChatPanelExpanded;
  const setIsExpanded = useCallback((nextIsExpanded: boolean): void => {
    updatePanelPreferences({ isChatPanelExpanded: nextIsExpanded });
  }, []);
  /*
    The panel holds the chat and the draft's layers as two tabs. Anything
    that hands the composer a prompt switches back to Chat first.
  */
  const [activeView, setActiveView] = useState<"chat" | "layers">("chat");
  const [draftText, setDraftText] = useState("");
  const sessionId = useEditorStore((state) => state.authorId);
  const latestBrandKitJob = useQuery(
    api.brandKitGeneration.getLatest,
    sessionId !== null ? { sessionId } : "skip",
  );
  const { brandKit: sessionBrandKit, hasSavedKit: hasSavedSessionBrandKit } = useSessionBrandKit();
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  /*
    Live submit path for the SEND handoff (registered once below; the ref is
    refreshed every render so a queued-vs-direct decision never goes stale).
  */
  const submitPromptTextRef = useRef<(text: string, attachment?: MessageAttachment) => void>(() => {});

  /*
    SEND + SETTLEMENT bookkeeping (comments-mode fix dispatch): callbacks
    queued by the handoff fire when the agent NEXT returns to full idle
    (ready + empty queue + no pending approval) after having been busy; an
    error pause DROPS them (no "agent responded" note for a failed turn).
  */
  const settlementCallbacksRef = useRef<Array<() => void>>([]);
  const hasBeenBusySinceSettlementDispatchRef = useRef(false);

  /*
    The composer-handoff seam (composer-handoff.ts): INSERT — persona finding
    cards and the recommendations modal insert a ready-to-send prompt HERE —
    focused, caret at the end, editable, never auto-sent. SEND — the
    slash-summon overlay submits through the composer's own send path. FOCUS
    — the ⌘K shortcut. All three expand first, so a handoff works while the
    panel is collapsed.
  */
  useEffect(() => {
    return registerComposerHandoffHandlers({
      insertPrompt: (prompt, { shouldAppend = false } = {}) => {
        setIsExpanded(true);
        setActiveView("chat");
        setDraftText((current) => (shouldAppend ? [current.trim(), prompt.trim()].filter((part) => part !== "").join(" ") : prompt));
        /*
          Focus after React commits the value (and the panel un-hides).
        */
        requestAnimationFrame(() => {
          const textarea = composerTextareaRef.current;
          if (textarea !== null) {
            textarea.focus();
            textarea.setSelectionRange(textarea.value.length, textarea.value.length);
          }
        });
      },
      sendPrompt: (prompt, { shouldIncludePicked = false } = {}) => {
        setIsExpanded(true);
        setActiveView("chat");
        submitPromptTextRef.current(prompt, shouldIncludePicked ? { ...EMPTY_ATTACHMENT, ...takePicked() } : undefined);
      },
      focusComposer: () => {
        setIsExpanded(true);
        setActiveView("chat");
        requestAnimationFrame(() => composerTextareaRef.current?.focus());
      },
      sendPromptWithSettlement: ({ prompt, onTurnSettled }) => {
        setIsExpanded(true);
        setActiveView("chat");
        settlementCallbacksRef.current.push(onTurnSettled);
        submitPromptTextRef.current(prompt);
      },
      /*
        Voice mode: the same send path, no expand. The person is talking to
        the agent from the canvas, and the thread keeps the record.
      */
      sendVoicePrompt: ({ prompt, spokenReferences }) => {
        setActiveView("chat");
        /*
          What was clicked or dragged over while holding Space goes with
          the words.
        */
        submitPromptTextRef.current(prompt, { ...EMPTY_ATTACHMENT, ...takePicked(), spokenReferences, inputMode: "voice" });
      },
    });
  }, [setIsExpanded]);
  /*
    Suggestion controllers live HERE (not in SuggestionCard): the collapsed
    rail's notification badge needs the pending count, and each hook must
    mount exactly once (usePersonaAdvisors hosts the persona presence
    heartbeat + the batched runner). ChatPanel always mounts, collapsed or
    not, so hosting here preserves the always-on behavior.
  */
  const suggestions = useSuggestions();
  /*
    ...and it feeds a SECOND surface: the pill under the block that was just
    edited. Same controller, mirrored across a module store because the
    canvas is a different subtree entirely (suggestion-surface-store.ts).
  */
  usePublishBlockSuggestion(suggestions);
  const personaAdvisors = usePersonaAdvisors();
  /*
    Agent suggestions live on the canvas (pins) and in the toolbar inbox,
    not in this panel (owner decision "C: Pins plus inbox"). The panel keeps
    only their brief "Applied, Revert" rows.
  */
  usePublishSuggestionInbox(personaAdvisors);
  const pendingRecommendationCount = suggestions.visibleSuggestion !== null ? 1 : 0;
  const {
    messages,
    status,
    error,
    sendUserMessage: sendChatMessage,
    respondToApproval,
    hasPendingApproval,
    getIsAgentIdle,
    isReady: isChatReady,
    retryLastTurn,
    isRetryAvailable,
    retryNotice,
    persistenceError,
    retryPersistence,
    threadProvisioningError,
    retryThreadProvisioning,
    persistedTurnArtifacts,
  } = useFlockChat();
  const turnArtifacts = useMemo(
    () => buildTurnArtifactNodes(persistedTurnArtifacts),
    [persistedTurnArtifacts],
  );
  /*
    This browser's latest scan is drawn live below its request until the turn
    that asked for it is saved; from then on the saved card shows it, and the
    live copy steps aside so the card never appears twice.
  */
  const isLatestBrandKitJobInTranscript =
    latestBrandKitJob !== undefined &&
    latestBrandKitJob !== null &&
    getPersistedBrandKitJobIds(persistedTurnArtifacts).has(latestBrandKitJob.jobId);
  const promptHistory = usePromptHistory();

  /*
    The composer's selection-context chip: the selected block's TYPE (ids are
    never user-facing). The selection itself already rides along as request
    context — the transport reads selectedBlockId from the store at send time
    and the system prompt targets it for "this"/"the selected block" edits;
    the chip makes that context visible and dismissable.
  */
  const selectedBlockType = useEditorStore((state) =>
    state.selectedBlockId !== null ? state.doc[state.selectedBlockId]?.type : undefined,
  );
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const pointingMode = usePointingStore((state) => state.mode);

  /*
    Every send funnels through here — direct sends AND queue auto-dispatches
    record prompt history with the FINAL text (queued edits included).
  */
  const sendUserMessage = (text: string, attachment?: MessageAttachment): void => {
    promptHistory.recordPrompt(text);
    promptHistory.resetNavigation();
    /*
      Voice mode's own state (the bar, the turn) follows how this message
      was entered. Set on every send, so a typed follow-up never inherits
      "voice" from the command before it. The message itself carries the
      mode and its prompt arm, so a retry reads the same.
    */
    const inputMode = attachment?.inputMode ?? "typed";
    useVoiceModeStore.getState().setSentInputMode(inputMode);
    const voicePromptVariant = useVoiceModeStore.getState().sentPromptVariant;
    sendChatMessage(
      text,
      inputMode === "voice" && voicePromptVariant !== null
        ? { ...EMPTY_ATTACHMENT, ...attachment, voicePromptVariant }
        : attachment,
    );
  };

  const isAgentBusy =
    !isChatReady || status === "submitted" || status === "streaming" || hasPendingApproval;
  const isErrorPaused = status === "error";
  /*
    Broadcast for surfaces outside this panel (drafts menu AI items) —
    see agent-status.ts.
  */
  useEffect(() => {
    /*
      Voice mode shows the agent's answer in its bar. Hand it over BEFORE
      the busy signal drops, since that drop is what the bar waits for.
    */
    if (!isAgentBusy && useVoiceModeStore.getState().sentInputMode === "voice") {
      const lastMessage = messages.at(-1);
      if (lastMessage?.role === "assistant") {
        useVoiceModeStore.getState().setLastReply(getChatMessageText(lastMessage));
      }
    }
    publishAgentBusyState(isAgentBusy);
  }, [isAgentBusy, messages]);
  /*
    The working state on the canvas: the dot tide in the draft's header and
    the outline and cursor on the block being changed (agent-work-store.ts). Waiting on
    the user's approval is not working.
  */
  const isTurnInProgress = status === "submitted" || status === "streaming";
  const isDesignCheckRunning = useIsAnyDesignCheckRunning();
  const liveStep = isTurnInProgress ? getLiveStep(messages.at(-1)) : null;
  const liveBlockId = liveStep?.blockId ?? null;
  const liveNearBlockId = liveStep?.nearBlockId ?? null;
  const liveAction = liveStep?.action ?? null;
  useEffect(() => {
    setIsAgentTurnActive(isTurnInProgress || isDesignCheckRunning);
  }, [isTurnInProgress, isDesignCheckRunning]);
  useEffect(() => {
    setAgentStep(
      liveAction === null ? null : { blockId: liveBlockId, action: liveAction, nearBlockId: liveNearBlockId },
    );
  }, [liveBlockId, liveNearBlockId, liveAction]);
  useEffect(() => () => setIsAgentTurnActive(false), []);
  /*
    Queues are scoped per document: the panel survives drafts-bar switches,
    so an unscoped queue would fire into whichever draft is active when the
    agent goes idle (see use-message-queue.ts).
  */
  const documentId = useEditorStore((state) => state.documentId);
  const queue = useMessageQueue({
    documentId,
    getActiveDocumentId: () => useEditorStore.getState().documentId,
    isAgentIdle: isChatReady && status === "ready" && !hasPendingApproval,
    isErrorPaused,
    getIsAgentIdle,
    sendUserMessage,
  });
  const hasQueuedMessages = queue.queuedMessages.length > 0;

  /*
    Queue behind existing items even when momentarily idle (FIFO fairness);
    an error pause with an EMPTY queue sends directly (send clears the
    error), matching how native chats let you just try again. Shared by the
    composer submit and the slash-summon SEND handoff.
  */
  const submitPromptText = (text: string, attachment?: MessageAttachment): void => {
    const trimmedText = text.trim();
    if (trimmedText.length === 0) {
      return;
    }
    if (getPromptDispatchAction({ isAgentBusy, hasQueuedMessages }) === "queue") {
      queue.enqueueMessage(trimmedText, attachment);
    } else {
      sendUserMessage(trimmedText, attachment);
    }
  };
  useEffect(() => {
    submitPromptTextRef.current = submitPromptText;
  });

  /*
    The settlement watcher (see settlementCallbacksRef): observes every
    render (no dep array — the flags it reads are plain derivations), fires
    pending callbacks on the busy→fully-idle edge, drops them on error. The
    "has been busy" latch keeps the idle render BETWEEN dispatch and the
    turn's first "submitted" status from settling instantly.
  */
  useEffect(() => {
    if (settlementCallbacksRef.current.length === 0) {
      return;
    }
    if (isErrorPaused) {
      settlementCallbacksRef.current = [];
      hasBeenBusySinceSettlementDispatchRef.current = false;
      return;
    }
    if (isAgentBusy || hasQueuedMessages) {
      hasBeenBusySinceSettlementDispatchRef.current = true;
      return;
    }
    if (!hasBeenBusySinceSettlementDispatchRef.current) {
      return;
    }
    const callbacks = settlementCallbacksRef.current;
    settlementCallbacksRef.current = [];
    hasBeenBusySinceSettlementDispatchRef.current = false;
    for (const callback of callbacks) {
      callback();
    }
  });

  /*
    Voice input (Web Speech API, feature-detected — the mic renders only in
    supporting browsers): toggle-to-record from the button ONLY, so the
    single-key studio shortcuts never trip a recording; dictation streams
    into the draft appended after whatever was typed, stays editable, and is
    NEVER auto-sent. Stops on toggle, on silence (single-utterance mode), or
    on Escape below.
  */
  const { isSpeechSupported, isListening, speechErrorMessage, stopListening, toggleListening } =
    useSpeechInput({ onTranscriptChange: setDraftText });

  /*
    One thing listens at a time.
  */
  function startRecording(): void {
    if (isListening) {
      stopListening();
    }
    usePointingStore.getState().setMode("record");
  }

  /*
    Spoken references (components/studio/voice): while the mic is on, "this",
    "the third one" or "the blue section" bind to what the pointer was over
    or what is in view, show as pills in the composer and are sent to the
    agent as resolved ids with the message.
  */
  const spokenReferences = useSpokenReferences({ text: draftText, isListening });
  /*
    Voice mode's hold-to-talk opens a session on the same store with its own
    transcript (voice-mode/VoiceModeLayer.tsx). Those pills belong to the
    voice bar, so the composer shows pills only for its own dictation.
  */
  const isVoiceModeCapturing = useVoiceModeStore((state) => state.phase === "listening");
  const hasSpokenPills =
    useSpokenReferencesStore((state) => state.fromIndex !== null && state.matches.length > 0) &&
    !isVoiceModeCapturing;
  const [isEditingTranscript, setIsEditingTranscript] = useState(false);
  const isShowingSpokenTranscript = hasSpokenPills && !isEditingTranscript;
  const { endSession: endSpokenSession } = spokenReferences;
  /*
    Clearing the composer by hand ends the session (and its outlines).
  */
  const previousDraftTextRef = useRef(draftText);
  useEffect(() => {
    const wasEmptied = previousDraftTextRef.current.length > 0 && draftText.length === 0;
    previousDraftTextRef.current = draftText;
    if (wasEmptied && !isListening) {
      endSpokenSession();
    }
  }, [draftText, isListening, endSpokenSession]);

  const toggleVoiceInput = (): void => {
    if (!isListening) {
      spokenReferences.beginSession(draftText.length);
      setIsEditingTranscript(false);
    }
    toggleListening(draftText);
  };

  const editSpokenTranscript = (): void => {
    if (isListening) {
      stopListening();
    }
    setIsEditingTranscript(true);
    requestAnimationFrame(() => {
      const textarea = composerTextareaRef.current;
      textarea?.focus();
      textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    });
  };

  const submitDraft = (): void => {
    if (draftText.trim().length === 0) {
      return;
    }
    if (isListening) {
      stopListening();
    }
    submitPromptText(draftText, { ...takePicked(), spokenReferences: collectSpokenReferences({ text: draftText }) });
    setDraftText("");
    endSpokenSession();
  };

  const handleComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Escape" && isListening) {
      event.preventDefault();
      stopListening();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    const textarea = event.currentTarget;
    const recalledText = promptHistory.navigate({
      direction: event.key === "ArrowUp" ? "older" : "newer",
      draftText,
      selectionStart: textarea.selectionStart,
      selectionEnd: textarea.selectionEnd,
    });
    if (recalledText === null) {
      return; /* fall through: normal caret movement inside the draft */
    }
    event.preventDefault();
    setDraftText(recalledText);
    /*
      Caret to the end of the recalled text after React commits the value.
    */
    requestAnimationFrame(() => {
      textarea.setSelectionRange(recalledText.length, recalledText.length);
    });
  };

  return (
    <aside
      className="relative shrink-0 overflow-hidden border-r bg-background transition-[width] duration-300 ease-in-out"
      style={{ width: isExpanded ? EXPANDED_WIDTH_PX : COLLAPSED_WIDTH_PX }}
      data-expanded={isExpanded}
      data-testid="chat-panel"
    >
      {/*
        Collapsed rail
      */}
      <div
        className={cn(
          "absolute inset-y-0 left-0 flex w-12 flex-col items-center py-3 transition-opacity duration-200",
          isExpanded ? "pointer-events-none opacity-0" : "opacity-100 delay-100",
        )}
        aria-hidden={isExpanded}
        /*
          inert, not just aria-hidden: a hidden half must also leave the tab
          order, or keyboard focus lands on controls nobody can see.
        */
        inert={isExpanded}
      >
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    pendingRecommendationCount > 0
                      ? `Expand chat panel (${pendingRecommendationCount} suggestions pending)`
                      : "Expand chat panel"
                  }
                  tabIndex={isExpanded ? -1 : 0}
                  onClick={() => setIsExpanded(true)}
                  className="relative"
                />
              }
            >
              <MessagesSquareIcon />
              {/*
                Pending-recommendation badge: suggestion cards live inside the
                panel, so while collapsed this is their only signal. Reactive by
                construction (the count derives from the live controllers);
                renders nothing at zero.
              */}
              <CountBadge
                count={pendingRecommendationCount}
                data-testid="chat-rail-recommendation-badge"
              />
            </TooltipTrigger>
            <TooltipContent side="right">
              Open chat <ShortcutKbd shortcutId="toggleChatPanel" />
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <IconButtonTooltip label="Open layers" side="right">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Open layers"
            tabIndex={isExpanded ? -1 : 0}
            className="mt-1"
            onClick={() => {
              setActiveView("layers");
              setIsExpanded(true);
            }}
          >
            <LayersIcon />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Point at an area" side="right">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Point at an area"
            aria-pressed={pointingMode === "area"}
            tabIndex={isExpanded ? -1 : 0}
            className={cn("mt-1", pointingMode === "area" && "text-primary hover:text-primary")}
            onClick={() => usePointingStore.getState().setMode(pointingMode === "area" ? "off" : "area")}
          >
            <BoxSelectIcon />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Record a message. Shift+R adds screen video." side="right">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Record a message"
            disabled={pointingMode === "record"}
            tabIndex={isExpanded ? -1 : 0}
            className="mt-1"
            onClick={startRecording}
          >
            <VideoIcon />
          </Button>
        </IconButtonTooltip>
      </div>

      {/*
        Expanded panel body (fixed inner width so text never reflows mid-animation)
      */}
      <div
        className={cn(
          "flex h-full flex-col transition-opacity duration-200",
          isExpanded ? "opacity-100 delay-100" : "pointer-events-none opacity-0",
        )}
        style={{ width: EXPANDED_WIDTH_PX }}
        aria-hidden={!isExpanded}
        inert={!isExpanded}
      >
        <div className="flex h-12 shrink-0 items-stretch gap-1 border-b px-2 pt-2">
          <div role="tablist" aria-label="Chat panel" className="flex flex-1 items-stretch gap-1">
            <RightRailTabButton
              label="Chat"
              testId="chat-panel-tab-chat"
              isActive={activeView === "chat"}
              isReachable={isExpanded}
              onSelect={() => setActiveView("chat")}
            />
            <RightRailTabButton
              label="Layers"
              testId="chat-panel-tab-layers"
              isActive={activeView === "layers"}
              isReachable={isExpanded}
              onSelect={() => setActiveView("layers")}
            />
          </div>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Collapse chat panel"
                    tabIndex={isExpanded ? 0 : -1}
                    onClick={() => setIsExpanded(false)}
                    className="self-center"
                  />
                }
              >
                <PanelLeftCloseIcon />
              </TooltipTrigger>
              <TooltipContent side="right">
                Collapse <ShortcutKbd shortcutId="toggleChatPanel" />
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        {activeView === "layers" && <LayersPanel isVisible={isExpanded} />}
        <div className={cn("flex min-h-0 flex-1 flex-col", activeView !== "chat" && "hidden")} role="tabpanel">
          <ChatMessageList
            messages={messages}
            error={
              error ??
              (threadProvisioningError === undefined
                ? persistenceError === undefined
                  ? undefined
                  : new Error(persistenceError)
                : new Error(threadProvisioningError))
            }
            isRetryAvailable={
              threadProvisioningError !== undefined ||
              persistenceError !== undefined ||
              isRetryAvailable
            }
            retryNotice={retryNotice}
            onRetry={
              threadProvisioningError !== undefined
                ? retryThreadProvisioning
                : persistenceError !== undefined
                  ? retryPersistence
                  : retryLastTurn
            }
            isAwaitingResponse={status === "submitted"}
            isTurnInProgress={isTurnInProgress}
            onApprovalResponse={respondToApproval}
            turnArtifacts={turnArtifacts}
            brandKitArtifact={
              latestBrandKitJob === undefined ||
              latestBrandKitJob === null ||
              isLatestBrandKitJobInTranscript ? undefined : (
                <BrandKitChatArtifact
                  job={latestBrandKitJob}
                  brandKit={
                    latestBrandKitJob.status === "succeeded" && hasSavedSessionBrandKit
                      ? sessionBrandKit
                      : undefined
                  }
                />
              )
            }
            brandKitArtifactCreatedAtMs={latestBrandKitJob?.createdAtMs}
          />

          <QueuedMessageList
            queue={queue}
            hasPendingApproval={hasPendingApproval}
            isErrorPaused={isErrorPaused}
          />

          {/*
            Phase 7.3 proactive suggestions: quiet, dismissible cards above
            the composer (controllers owned above — see the hooks note);
            renders null when nothing is suggested.
          */}
          <SuggestionCard
            isPanelExpanded={isExpanded}
            suggestions={suggestions}
            personaAdvisors={personaAdvisors}
          />

          {/*
            §10.2 frames UX: which draft the agent will edit — activation IS
            retargeting (ops go to the store-connected document); this makes
            it visible right above the composer.
          */}
          <ActiveDraftIndicator />

          {/*
            Composer: a single bordered box holding the selection-context chip
            (when a block is selected) above a borderless textarea; the send
            button sits beside it, bottom-aligned. Without a chip the box is
            exactly 36px (size-9) single-line — py-1.75 + one text-sm line +
            1px borders — matching the size-9 send button.
          */}
          {/*
            data-testid is also the onboarding tour's anchor for its chat stop
            (lib/tour/tour-stops.ts) — the card hangs off this box. Note the
            tour has to expand this panel first: while collapsed everything
            below is still mounted, just clipped inside the 48px rail.
          */}
          <div className="shrink-0 border-t p-3" data-testid="chat-composer">
            {!isChatReady && (
              <p className="pb-2 text-xs text-muted-foreground" data-testid="chat-hydrating">
                Loading this canvas&apos;s conversation…
              </p>
            )}
            {speechErrorMessage !== null && (
              <p className="pb-2 text-xs text-destructive" data-testid="composer-speech-error">
                {speechErrorMessage}
              </p>
            )}
            <div className="flex items-end gap-2">
              <div
                className={cn(
                  "flex min-w-0 flex-1 flex-col rounded-lg border border-input transition-colors",
                  "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
                )}
              >
                {(selectedBlockType !== undefined ||
                  isListening ||
                  (hasSpokenPills && isEditingTranscript)) && (
                  <div className="flex items-center gap-1.5 px-1.5 pt-1.5">
                    {selectedBlockType !== undefined && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5",
                          "type-badge text-muted-foreground",
                        )}
                        data-testid="composer-selection-chip"
                      >
                        <MousePointerClickIcon className="size-3" />
                        <span className="capitalize">{selectedBlockType}</span>
                        <IconButtonTooltip label="Clear selected block context">
                          <button
                            type="button"
                            aria-label="Clear selected block context"
                            tabIndex={isExpanded ? 0 : -1}
                            onClick={() => selectBlock(null)}
                            className="cursor-pointer rounded-sm hover:text-foreground"
                          >
                            <XIcon className="size-3" />
                          </button>
                        </IconButtonTooltip>
                      </span>
                    )}
                    {isListening && (
                      <span
                        className="inline-flex items-center gap-1 type-badge text-destructive"
                        data-testid="composer-listening-indicator"
                        role="status"
                      >
                        <span className="size-1.5 animate-pulse rounded-full bg-destructive" />
                        Listening…
                      </span>
                    )}
                    {hasSpokenPills && isEditingTranscript && <SpokenReferenceChips text={draftText} />}
                  </div>
                )}
                <PickedChips isReachable={isExpanded} />
                {isShowingSpokenTranscript && (
                  /*
                    The dictated message with its references as pills. A
                    textarea cannot hold them, so this stands in for it until
                    the person clicks to edit by hand.
                  */
                  <div
                    role="button"
                    tabIndex={isExpanded ? 0 : -1}
                    aria-label="Edit dictated message"
                    onClick={(event) => {
                      /*
                        Clicks from a pill's portalled choice list bubble here
                        through React but are not inside this box in the DOM.
                      */
                      const target = event.target as Node;
                      if (
                        event.currentTarget.contains(target) &&
                        (target as HTMLElement).closest?.("[data-testid='spoken-reference-pill']") === null
                      ) {
                        editSpokenTranscript();
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        submitDraft();
                      } else if (event.key.length === 1 || event.key === "Backspace") {
                        editSpokenTranscript();
                      }
                    }}
                    className="max-h-48 min-h-9 cursor-text overflow-y-auto px-2.5 py-1.75 outline-none"
                    data-testid="composer-spoken-transcript"
                  >
                    <SpokenTranscript text={draftText} />
                  </div>
                )}
                <Textarea
                  ref={composerTextareaRef}
                  value={draftText}
                  disabled={!isChatReady}
                  onChange={(event) => setDraftText(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={
                    isListening
                      ? "Listening…"
                      : isAgentBusy || hasQueuedMessages
                        ? "Queue a message…"
                        : selectedBlockType !== undefined
                          ? `Describe a change to this ${selectedBlockType}…`
                          : "Describe your email…"
                  }
                  className={cn(
                    "min-h-9 resize-none border-0 bg-transparent py-1.75",
                    "focus-visible:ring-0 dark:bg-transparent",
                    isShowingSpokenTranscript && "hidden",
                  )}
                  aria-label="Chat message"
                  tabIndex={isExpanded ? 0 : -1}
                />
                <div className="flex items-center justify-between p-1">
                  <div className="flex items-center gap-0.5">
                      <IconButtonTooltip label="Point at an area">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Point at an area"
                          aria-pressed={pointingMode === "area"}
                          data-testid="composer-point-button"
                          tabIndex={isExpanded ? 0 : -1}
                          onClick={() => usePointingStore.getState().setMode(pointingMode === "area" ? "off" : "area")}
                          className={cn(pointingMode === "area" && "text-primary hover:text-primary")}
                        >
                          <BoxSelectIcon />
                        </Button>
                      </IconButtonTooltip>
                      <IconButtonTooltip label="Record a message. Shift+R adds screen video.">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Record a message"
                          aria-pressed={pointingMode === "record"}
                          disabled={pointingMode === "record"}
                          data-testid="composer-record-button"
                          tabIndex={isExpanded ? 0 : -1}
                          onClick={startRecording}
                        >
                          <VideoIcon />
                        </Button>
                      </IconButtonTooltip>
                      {isSpeechSupported && (
                        <IconButtonTooltip label={isListening ? "Stop voice input" : "Start voice input"}>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={isListening ? "Stop voice input" : "Start voice input"}
                            aria-pressed={isListening}
                            data-testid="composer-mic-button"
                            tabIndex={isExpanded ? 0 : -1}
                            onClick={toggleVoiceInput}
                            className={cn(isListening && "text-destructive hover:text-destructive")}
                          >
                            <MicIcon className={cn(isListening && "animate-pulse")} />
                          </Button>
                        </IconButtonTooltip>
                      )}
                  </div>
                  <IconButtonTooltip
                    label={isAgentBusy || hasQueuedMessages ? "Add message to queue" : "Send message"}
                  >
                    <Button
                      disabled={!isChatReady || draftText.trim().length === 0}
                      size="icon-sm"
                      aria-label={isAgentBusy || hasQueuedMessages ? "Queue message" : "Send message"}
                      tabIndex={isExpanded ? 0 : -1}
                      data-testid="chat-composer-send"
                      onClick={submitDraft}
                    >
                      <ArrowUpIcon />
                    </Button>
                  </IconButtonTooltip>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <SpokenReferenceHighlights />
      <AreaPickLayer />
      <RecordLayer />
      <HoldPointLayer />
    </aside>
  );
}
