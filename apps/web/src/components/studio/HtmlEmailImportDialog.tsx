"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useConvex } from "convex/react";
import { AlertTriangleIcon, ImageUpIcon, Loader2, UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { api } from "@convex/_generated/api";
import {
  MAX_HTML_IMPORT_BYTES,
  type HtmlEmailImportResult,
} from "@/lib/html-email-import";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/lib/editor-store";
import { useToolbarSurfaceOpenRequest } from "@/lib/ui-surfaces";
import { getOrCreateSessionId } from "@/lib/session";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { EmailDocument } from "@flock/email-sdk";
import { isPictureFile, MAX_PICTURE_BYTES } from "@/lib/picture-import/limits";
import { toImportWarnings, type PictureImportResult } from "@/lib/picture-import/report";
import { cn } from "@/lib/utils";
import { ReadOnlyEmailPreview } from "./history/ReadOnlyEmailPreview";
import { PictureImportPreview } from "./PictureImportPreview";

interface HtmlImportPreviewContentProps {
  result: HtmlEmailImportResult;
  isSaving: boolean;
  errorMessage: string | null;
  onConfirm: () => void;
}

/*
  The conversion result is rendered as SDK blocks and sanitized HTML is kept
  in a text node. This means imported source cannot execute scripts or
  navigate the studio while a person evaluates the conversion.
*/
export function HtmlImportPreviewContent({
  result,
  isSaving,
  errorMessage,
  onConfirm,
}: HtmlImportPreviewContentProps) {
  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.7fr)]">
      <section
        className="min-w-0"
        aria-labelledby="html-import-converted-title"
        data-testid="html-import-converted-email"
      >
        <h3 id="html-import-converted-title" className="mb-2 text-sm font-medium">
          Converted email
        </h3>
        <ReadOnlyEmailPreview doc={result.document} />
      </section>
      <aside className="min-w-0 space-y-4" aria-label="HTML import conversion report">
        <section className="rounded-md border bg-muted/30 p-3">
          <h3 className="text-sm font-medium">Conversion report</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {result.report.blockCount} editable blocks represented · importer v{result.report.importerVersion}
          </p>
          {result.report.warnings.length > 0 ? (
            <ul className="mt-3 space-y-2 text-xs" aria-label="Import warnings">
              {result.report.warnings.map((warning, index) => (
                <li key={`${warning.code}-${index}`} className="flex gap-2">
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                  <span>{warning.detail}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">No conversion warnings.</p>
          )}
          {result.report.unsupportedFeatures.length > 0 && (
            <div className="mt-3 border-t pt-3">
              <h4 className="text-xs font-medium">Unsupported constructs</h4>
              <p className="mt-1 text-xs text-muted-foreground">
                {result.report.unsupportedFeatures.join(", ")}
              </p>
            </div>
          )}
        </section>
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Sanitized source HTML</summary>
          <pre
            className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap break-words type-caption text-muted-foreground"
            data-testid="html-import-sanitized-source"
          >
            {result.sanitizedHtml}
          </pre>
        </details>
        <div className="rounded-md border border-amber-300/70 bg-amber-50/60 p-3 text-xs text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
          Imported remote images keep their safe source URLs. Flock does not silently copy them into your asset library.
        </div>
        {errorMessage !== null && <p className="text-sm text-destructive">{errorMessage}</p>}
        <Button type="button" className="w-full" onClick={onConfirm} disabled={isSaving}>
          {isSaving ? "Importing…" : "Import as new draft"}
        </Button>
      </aside>
    </div>
  );
}

/*
  "spring-email_final.png" makes the draft "spring email final".
*/
export function getDraftNameFromFile(fileName: string | null): string {
  const name = (fileName ?? "").replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return name === "" ? "Imported picture" : name;
}

export function isHtmlImportFile(file: Pick<File, "name" | "type" | "size">): boolean {
  return (
    file.size <= MAX_HTML_IMPORT_BYTES &&
    (file.name.toLowerCase().endsWith(".html") || file.type === "text/html")
  );
}

export function HtmlEmailImportDialog({
  isTriggerHidden = false,
}: {
  /*
    The studio header opens this from its Brand menu
    (requestToolbarSurfaceOpen) instead of showing its own button.
  */
  isTriggerHidden?: boolean;
} = {}) {
  const convexClient = useConvex();
  const router = useRouter();
  const canvasId = useEditorStore((state) => state.canvasId);
  const documentId = useEditorStore((state) => state.documentId);
  const [isOpen, setIsOpen] = useState(false);
  const [sourceHtml, setSourceHtml] = useState("");
  const [result, setResult] = useState<HtmlEmailImportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPreviewPending, setIsPreviewPending] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pictureResult, setPictureResult] = useState<PictureImportResult | null>(null);
  const [pictureName, setPictureName] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const previewRequestIdRef = useRef(0);

  function reset(): void {
    setSourceHtml("");
    setResult(null);
    setPictureResult(null);
    setPictureName(null);
    setIsDragOver(false);
    setErrorMessage(null);
    setIsPreviewPending(false);
    setIsSaving(false);
    previewRequestIdRef.current += 1;
  }

  function handleOpenChange(nextIsOpen: boolean): void {
    setIsOpen(nextIsOpen);
    if (!nextIsOpen) {
      reset();
    }
  }
  useToolbarSurfaceOpenRequest("html-import", () => handleOpenChange(true));

  async function openFile(file: File): Promise<void> {
    if (isPictureFile(file)) {
      requestPicturePreview(file);
      return;
    }
    if (!isHtmlImportFile(file)) {
      setErrorMessage("Choose a PNG or JPEG up to 10 MB, or an .html file up to 512 KB.");
      return;
    }
    setErrorMessage(null);
    try {
      setSourceHtml(await file.text());
      setResult(null);
      setIsSaving(false);
    } catch {
      setErrorMessage("That HTML file could not be read.");
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    /*
      Cleared so choosing the same file again still counts as a change.
    */
    event.target.value = "";
    if (file !== undefined) {
      void openFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    setIsDragOver(false);
    const file = event.dataTransfer.files[0];
    if (file !== undefined && !isPreviewPending) {
      void openFile(file);
    }
  }

  function requestPicturePreview(file: File): void {
    if (file.size > MAX_PICTURE_BYTES) {
      setErrorMessage("That picture is larger than 10 MB. Save a smaller copy and try again.");
      return;
    }
    setIsPreviewPending(true);
    setPictureName(file.name);
    setErrorMessage(null);
    const requestId = previewRequestIdRef.current + 1;
    previewRequestIdRef.current = requestId;
    getOrCreateSessionId();
    void fetch("/api/picture-import/preview", { method: "POST", body: file })
      .then(async (response) => {
        const payload = (await response.json()) as PictureImportResult & { message?: string };
        if (!response.ok) {
          throw new Error(payload.message ?? "That picture could not be imported.");
        }
        if (previewRequestIdRef.current === requestId) {
          setPictureResult(payload);
        }
      })
      .catch((error: unknown) => {
        if (previewRequestIdRef.current === requestId) {
          setPictureName(null);
          setErrorMessage(error instanceof Error ? error.message : "That picture could not be imported.");
        }
      })
      .finally(() => {
        if (previewRequestIdRef.current === requestId) {
          setIsPreviewPending(false);
        }
      });
  }

  function requestPreview(): void {
    if (sourceHtml.trim().length === 0 || isPreviewPending) {
      setErrorMessage("Paste an HTML email or choose a file first.");
      return;
    }
    setIsPreviewPending(true);
    setErrorMessage(null);
    setIsSaving(false);
    const requestId = previewRequestIdRef.current + 1;
    previewRequestIdRef.current = requestId;
    void fetch("/api/html-import/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ html: sourceHtml }),
    })
      .then(async (response) => {
        const payload = (await response.json()) as HtmlEmailImportResult & { message?: string };
        if (!response.ok) {
          throw new Error(payload.message ?? "The HTML could not be converted for preview.");
        }
        if (previewRequestIdRef.current !== requestId) {
          return;
        }
        setResult(payload);
      })
      .catch((error: unknown) => {
        if (previewRequestIdRef.current !== requestId) {
          return;
        }
        setResult(null);
        setErrorMessage(error instanceof Error ? error.message : "The HTML could not be converted for preview.");
      })
      .finally(() => {
        if (previewRequestIdRef.current === requestId) {
          setIsPreviewPending(false);
        }
      });
  }

  async function saveDraft({
    doc,
    sourceHtml: savedSource,
    warnings,
    unsupportedFeatures,
    name,
  }: {
    doc: EmailDocument;
    sourceHtml: string;
    warnings: { code: string; detail: string }[];
    unsupportedFeatures: string[];
    name: string | null;
  }): Promise<void> {
    if (canvasId === null || documentId === null || isSaving) {
      setErrorMessage("The current canvas is not ready for an import yet.");
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const created = await convexClient.mutation(api.documents.createImportedDocument, {
        sessionId: getOrCreateSessionId(),
        canvasId,
        sourceDocumentId: documentId,
        doc,
        sanitizedHtml: savedSource,
        warnings,
        unsupportedFeatures,
      });
      if (name !== null) {
        /*
          The draft is saved either way; its name is a nicety.
        */
        await convexClient.mutation(api.documents.renameDocument, { documentId: created.documentId, name }).catch(() => undefined);
      }
      posthog.capture(name === null ? "html_email_imported" : "picture_email_imported", {
        warning_count: warnings.length,
        unsupported_feature_count: unsupportedFeatures.length,
      });
      setIsOpen(false);
      router.push(`/studio?doc=${created.documentId}`);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "The imported draft could not be saved.");
      setIsSaving(false);
    }
  }

  function confirmHtmlImport(): void {
    if (result !== null) {
      void saveDraft({
        doc: result.document,
        sourceHtml: result.sanitizedHtml,
        warnings: result.report.warnings,
        unsupportedFeatures: result.report.unsupportedFeatures,
        name: null,
      });
    }
  }

  function confirmPictureImport(doc: EmailDocument): void {
    if (pictureResult !== null) {
      void saveDraft({
        doc,
        sourceHtml: pictureResult.sourceHtml,
        warnings: toImportWarnings({ result: pictureResult, doc }),
        unsupportedFeatures: [],
        name: getDraftNameFromFile(pictureName),
      });
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {!isTriggerHidden && (
        <DialogTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label="Import an email" title="Import an email" />}
          data-testid="html-import-trigger"
        >
          <UploadIcon />
        </DialogTrigger>
      )}
      <DialogContent className="grid h-[88vh] w-[min(96vw,78rem)] grid-rows-[auto_minmax(0,1fr)] max-w-none sm:max-w-[78rem]">
        <DialogHeader>
          <DialogTitle>Import an email</DialogTitle>
          <DialogDescription>
            Bring in a picture of an email or its HTML. You see what can be edited before anything is saved.
          </DialogDescription>
        </DialogHeader>
        {pictureResult !== null ? (
          <PictureImportPreview result={pictureResult} isSaving={isSaving} errorMessage={errorMessage} onConfirm={confirmPictureImport} />
        ) : pictureName !== null ? (
          <div className="flex min-h-0 flex-col items-center justify-center gap-3 text-center" role="status" data-testid="picture-import-reading">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
            <p className="text-sm font-medium">Reading {pictureName}</p>
            <p className="text-xs text-muted-foreground">Finding the words, buttons and photos. This can take up to a minute.</p>
          </div>
        ) : result === null ? (
          <div className="min-h-0 overflow-y-auto">
            <div className="mx-auto flex max-w-2xl flex-col gap-4">
              <label
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center transition-colors hover:bg-muted/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  isDragOver && "border-primary bg-primary/5",
                )}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleDrop}
                data-testid="email-import-drop"
              >
                <ImageUpIcon className="size-6 text-muted-foreground" />
                <span className="text-sm font-medium">Drop a file here or choose one</span>
                <span className="text-xs text-muted-foreground">PNG or JPEG up to 10 MB (uses 1 credit), or .html up to 512 KB</span>
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.html,image/png,image/jpeg,text/html"
                  onChange={handleFileChange}
                  className="sr-only"
                  aria-label="Choose an email file"
                />
              </label>
              {errorMessage !== null && <p className="text-sm text-destructive">{errorMessage}</p>}
              <label htmlFor="html-email-import-source" className="text-sm font-medium">
                Or paste its HTML
              </label>
              <textarea
                id="html-email-import-source"
                value={sourceHtml}
                onChange={(event) => setSourceHtml(event.target.value)}
                placeholder="<html><body>…</body></html>"
                className="min-h-48 w-full resize-y rounded-md border bg-background p-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                spellCheck={false}
              />
              <Button type="button" onClick={requestPreview} disabled={isPreviewPending} className="self-start">
                {isPreviewPending ? "Converting…" : "Preview conversion"}
              </Button>
            </div>
          </div>
        ) : (
          <HtmlImportPreviewContent
            result={result}
            isSaving={isSaving}
            errorMessage={errorMessage}
            onConfirm={confirmHtmlImport}
          />
        )}
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
