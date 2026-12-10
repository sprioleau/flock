import type { ToastOptions } from "@/components/ui/toast";

/*
  What a finished brand scan shows: a toast with an Apply button, never a
  modal. Applying stays a deliberate choice the person makes when ready.
*/
export function buildBrandKitReadyToastOptions({ onApply }: { onApply: () => void }): ToastOptions {
  return {
    description: "Review it in chat, then apply it to your drafts when you're ready.",
    durationMs: 10_000,
    action: { label: "Apply", onClick: onApply },
  };
}
