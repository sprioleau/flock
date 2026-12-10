"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2Icon } from "lucide-react";
import type { EmailDocument } from "@flock/email-sdk";
import { requestEmailRender } from "../html-preview-client";
import type { DarkModeBehavior } from "@/lib/email-dark-mode/clients";
import { CANVAS_HEADROOM_BOTTOM_CSS, CANVAS_HEADROOM_TOP_CSS } from "@/lib/email-preview/canvas-headroom";
import {
  applyDarkModeSimulation,
  disableAuthoredDarkStyles,
  enableAuthoredDarkStyles,
} from "@/lib/email-dark-mode/simulate";

/*
  How long the draft must sit still before the preview re-renders. Typing
  in the live editor would otherwise post a render per keystroke.
*/
const RENDER_DEBOUNCE_MS = 450;

export type RenderedHtmlState =
  | { status: "loading" }
  | { status: "ok"; html: string }
  | { status: "error"; message: string };

/*
  The exported HTML for a draft, kept in step with edits. The last good
  render stays on screen while the next one is in flight, so the preview
  never flashes back to a spinner mid-edit.
*/
export function useRenderedEmailHtml({
  doc,
  isEnabled,
}: {
  doc: EmailDocument;
  isEnabled: boolean;
}): RenderedHtmlState {
  const [state, setState] = useState<RenderedHtmlState>({ status: "loading" });
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    const timeoutId = setTimeout(() => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      void requestEmailRender(doc).then((result) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        if (result.isOk) {
          setState({ status: "ok", html: result.render.html });
        } else {
          setState((previous) =>
            previous.status === "ok" ? previous : { status: "error", message: result.message },
          );
        }
      });
    }, RENDER_DEBOUNCE_MS);
    return () => clearTimeout(timeoutId);
  }, [doc, isEnabled]);

  return state;
}

/*
  One rendered email in an iframe at a real inbox width, so the email's own
  mobile media queries fire exactly as they do on a phone. With a dark mode
  behavior it is recoloured after load. The sandbox allows same-origin (so
  the page can read and recolour the DOM and measure its height) and never
  allows scripts.
*/
export function RenderedEmailFrame({
  state,
  widthPx,
  darkModeBehavior,
  title,
}: {
  state: RenderedHtmlState;
  widthPx: number;
  darkModeBehavior: DarkModeBehavior | null;
  title: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [heightPx, setHeightPx] = useState(320);

  const html =
    state.status !== "ok"
      ? null
      : darkModeBehavior === "authored-only"
        ? enableAuthoredDarkStyles(state.html)
        : disableAuthoredDarkStyles(state.html);

  /*
    The colour the email's own page shows in this frame (recoloured too in
    dark mode), painted into the room above and below it.
  */
  const [pageColor, setPageColor] = useState<string | undefined>(undefined);

  const measure = useCallback(() => {
    const document = iframeRef.current?.contentDocument;
    if (document?.documentElement) {
      setHeightPx(Math.max(160, document.documentElement.scrollHeight));
    }
  }, []);

  const handleLoad = useCallback(() => {
    const document = iframeRef.current?.contentDocument;
    if (!document) {
      return;
    }
    if (darkModeBehavior !== null) {
      applyDarkModeSimulation(document, darkModeBehavior);
    }
    const view = document.defaultView;
    const bodyColor = view && document.body ? view.getComputedStyle(document.body).backgroundColor : "";
    const rootColor = view ? view.getComputedStyle(document.documentElement).backgroundColor : "";
    const isTransparent = (color: string) => color === "" || color === "rgba(0, 0, 0, 0)" || color === "transparent";
    setPageColor(!isTransparent(bodyColor) ? bodyColor : !isTransparent(rootColor) ? rootColor : undefined);
    measure();
    /*
      Images land after the load event in some engines; re-measure as each
      one arrives so the frame never crops the bottom of the email.
    */
    for (const image of Array.from(document.images)) {
      if (!image.complete) {
        image.addEventListener("load", measure, { once: true });
      }
    }
  }, [darkModeBehavior, measure]);

  if (state.status === "error") {
    return (
      <div
        className="flex h-40 items-center justify-center p-4 text-center text-xs text-destructive"
        style={{ width: widthPx }}
      >
        {state.message}
      </div>
    );
  }
  if (html === null) {
    return (
      <div className="flex h-40 items-center justify-center" style={{ width: widthPx }}>
        <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    /*
      The editor leaves room above and below the email for block tags and
      toolbars. The export has none, so the preview adds the same room here,
      in the email's page colour, so switching views never shifts the email.
    */
    <div
      style={{
        paddingTop: CANVAS_HEADROOM_TOP_CSS,
        paddingBottom: CANVAS_HEADROOM_BOTTOM_CSS,
        backgroundColor: pageColor,
      }}
      data-testid="rendered-email-frame-room"
    >
      <iframe
        /*
          The key remounts the iframe when the behavior changes: recolouring is
          one way, so switching clients must start from the original render.
        */
        key={darkModeBehavior ?? "light"}
        ref={iframeRef}
        title={title}
        sandbox="allow-same-origin"
        scrolling="no"
        srcDoc={html}
        onLoad={handleLoad}
        className="pointer-events-none block border-0"
        style={{ width: widthPx, height: heightPx }}
        data-testid="rendered-email-frame"
        data-dark-mode={darkModeBehavior ?? "off"}
      />
    </div>
  );
}
