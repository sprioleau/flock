"use client";

import { useMemo } from "react";
import { collectEmailColors } from "@/lib/email-colors";
import { useEditorStore } from "@/lib/editor-store";
import { useResolvedGlobals } from "./usePanelDispatch";

/*
  The colors the open draft already uses ("In this email" in the color
  picker), most used first. Recomputed only while a picker is open, since
  the sections that call it mount with the popover.
*/
export function useEmailColors(): string[] {
  const doc = useEditorStore((state) => state.doc);
  const globals = useResolvedGlobals();
  return useMemo(() => collectEmailColors({ doc, globals }), [doc, globals]);
}
