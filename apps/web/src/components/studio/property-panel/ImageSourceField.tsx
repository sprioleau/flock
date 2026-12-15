"use client";

import { useRef, useState } from "react";
import { ImagesIcon, LinkIcon, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { importImageFromUrl } from "@/lib/import-image-from-url";
import { useEditorStore } from "@/lib/editor-store";
import { requestUiSurfaceOpen } from "@/lib/ui-surfaces";
import { useUploadImageAsset } from "../library/use-upload-image-asset";

/*
  The image block's `src` control — three sources, all storage-backed (owner
  decision: no raw editable src; every source is rehosted into Convex):

  - Upload: the shared upload path (library/use-upload-image-asset.ts —
    upload + assets.register in one hook), then → onCommitSrc(url). Blocks
    store the plain URL string — no Convex coupling in the SDK.

  - "From library": opens the asset library through the agent-parity
    ui-surfaces seam (requestUiSurfaceOpen("library") — the same path as
    the chat's openPanel command). Because this image block is the current
    selection, the library's insert flow is already in pick-for-this-block
    mode: its button reads "Insert into selected image" and dispatches ONE
    updateBlockProperties { src, alt } — the normal property spine, a
    single undo step.

  - "From URL": an inline address row right here in the panel, so a web
    image does not need a trip through the library. It uses the library's
    own import route (lib/import-image-from-url.ts), which copies the image
    into Convex, then → onCommitSrc(rehosted url).

  On a block marked as the logo, uploads and URL imports are filed on the
  library's logo shelf rather than with ordinary uploads.
*/

export interface ImageSourceFieldProps {
  helpText?: string;
  isLogo?: boolean;
  onCommitSrc: (src: string) => void;
}

export function ImageSourceField({ helpText, isLogo = false, onCommitSrc }: ImageSourceFieldProps) {
  const { isUploading, uploadImageAsset } = useUploadImageAsset();
  const sessionId = useEditorStore((state) => state.authorId);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUrlRowOpen, setIsUrlRowOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const libraryKind = isLogo ? "logo" : "uploaded";

  async function uploadFile(file: File) {
    setUploadError(null);
    try {
      const { url } = await uploadImageAsset(file, libraryKind);
      onCommitSrc(url);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed");
    }
  }

  async function applyUrl() {
    if (urlDraft.trim() === "" || sessionId === null || isImporting) {
      return;
    }
    setUploadError(null);
    setIsImporting(true);
    try {
      const result = await importImageFromUrl({ sessionId, url: urlDraft, kind: libraryKind });
      if (!result.isOk) {
        setUploadError(result.message);
        return;
      }
      onCommitSrc(result.url);
      setUrlDraft("");
      setIsUrlRowOpen(false);
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="space-y-1.5" data-slot="panel-field">
      <p title={helpText} className="text-xs text-muted-foreground">
        Source
      </p>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        id="image-upload-file-input"
        aria-label="Choose image file to upload"
        tabIndex={-1}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          /*
            Allow re-selecting the same file later.
          */
          event.target.value = "";
          if (file !== undefined) {
            void uploadFile(file);
          }
        }}
      />
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-w-0"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {isUploading ? <Loader2 className="animate-spin" /> : <Upload />}
          {isUploading ? "Uploading…" : "Upload"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-w-0"
          aria-expanded={isUrlRowOpen}
          aria-controls="image-source-url-row"
          aria-label="Use an image from a web address"
          onClick={() => setIsUrlRowOpen((isOpen) => !isOpen)}
        >
          <LinkIcon />
          URL
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="col-span-2 min-w-0"
          aria-label="Choose an image from your asset library"
          data-testid="image-source-from-library"
          onClick={() => requestUiSurfaceOpen("library")}
        >
          <ImagesIcon />
          Library
        </Button>
      </div>
      {isUrlRowOpen ? (
        <div id="image-source-url-row" className="flex gap-1.5">
          <Input
            autoFocus
            type="url"
            inputMode="url"
            aria-label="Image web address"
            placeholder="https://"
            value={urlDraft}
            disabled={isImporting}
            onChange={(event) => setUrlDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void applyUrl();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setIsUrlRowOpen(false);
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            className="shrink-0"
            disabled={isImporting || urlDraft.trim() === ""}
            onClick={() => void applyUrl()}
          >
            {isImporting ? <Loader2 className="animate-spin" /> : null}
            {isImporting ? "Adding…" : "Apply"}
          </Button>
        </div>
      ) : null}
      {uploadError !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
