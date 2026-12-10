"use client";

import type { Block } from "@flock/email-sdk";
import {
  ButtonPanel,
  CodePanel,
  ColumnPanel,
  DividerPanel,
  ImagePanel,
  LinkPanel,
  RowPanel,
  SectionPanel,
  SpacerPanel,
  TextPanel,
} from "./block-panels";
import { DocumentSettingsPanel } from "./DocumentSettingsPanel";
import { DividerPanel as SectionDividerPanel } from "../dividers/DividerPanel";
import { findDividerSeam } from "@/lib/dividers/divider-editing";
import { useEditorStore } from "@/lib/editor-store";

/*
  Schema-driven property editor body: document settings when nothing is
  selected, otherwise the editor for the selected block's type. Keyed by
  block id upstream so field drafts reset when the selection changes.
*/

export function PropertyPanel({ block }: { block: Block | undefined }) {
  /*
    A section divider (its image or the section around it) gets the divider
    editor instead of the generic image or section panel.
  */
  const doc = useEditorStore((state) => state.doc);
  const dividerSeam =
    block === undefined || (block.type !== "image" && block.type !== "section") ? null : findDividerSeam(doc, block.id);
  if (block === undefined) {
    return <DocumentSettingsPanel />;
  }
  if (dividerSeam !== null) {
    return <SectionDividerPanel seam={dividerSeam} />;
  }
  switch (block.type) {
    case "button":
      return <ButtonPanel block={block} />;
    case "image":
      return <ImagePanel block={block} />;
    case "section":
      return <SectionPanel block={block} />;
    case "divider":
      return <DividerPanel block={block} />;
    case "text":
      return <TextPanel block={block} />;
    case "link":
      return <LinkPanel block={block} />;
    case "code":
      return <CodePanel block={block} />;
    case "spacer":
      return <SpacerPanel block={block} />;
    case "root":
      return <DocumentSettingsPanel />;
    case "row":
      return <RowPanel block={block} />;
    case "column":
      return <ColumnPanel block={block} />;
  }
}
