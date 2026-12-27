"use client";

import { useConvex, type ConvexReactClient } from "convex/react";
import { useEffect, useState } from "react";
import type { EmailDocument } from "@flock/email-sdk";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useEditorStore } from "@/lib/editor-store";
import { findChangedSections, type ChangedSections } from "../history/changed-sections";

/*
  The email before and after one agent turn. Old versions never change, so
  each turn is read once and kept, instead of being a live query that sends
  two whole emails again on every edit.
*/

export interface ChangedTurn {
  batchId: string;
  /*
    How many edits the turn has made so far. A turn can pause between edits
    long enough to look finished, so a reading only holds for its count.
  */
  editCount: number;
}

export interface TurnChange {
  before: EmailDocument;
  after: EmailDocument;
  beforeVersion: number;
  afterVersion: number;
  sections: ChangedSections;
}

const kept = new Map<string, Promise<TurnChange | null>>();

function readTurnChange({ client, documentId, batchId, key }: { client: ConvexReactClient; documentId: Id<"documents">; batchId: string; key: string }): Promise<TurnChange | null> {
  const known = kept.get(key);
  if (known !== undefined) {
    return known;
  }
  const reading = client.query(api.history.getBatchChange, { documentId, batchId }).then((change) => {
    if (change === null) {
      return null;
    }
    const before = change.before as EmailDocument;
    const after = change.after as EmailDocument;
    return { ...change, before, after, sections: findChangedSections({ before, after }) };
  });
  kept.set(key, reading);
  reading.then(
    (change) => change === null && kept.delete(key),
    () => kept.delete(key),
  );
  return reading;
}

export type TurnChangeState = { name: "loading" } | { name: "ready"; change: TurnChange } | { name: "missing" };

const SETTLE_MS = 400;

export function useTurnChange({ turn, isWanted }: { turn: ChangedTurn; isWanted: boolean }): TurnChangeState {
  const { batchId, editCount } = turn;
  const client = useConvex();
  const documentId = useEditorStore((state) => state.documentId);
  /*
    The turn's last edits may still be on their way to the server.
  */
  const isSaved = useEditorStore((state) => state.pendingOps.length === 0);
  const [loaded, setLoaded] = useState<{ key: string; change: TurnChange | null } | null>(null);
  const key = `${documentId ?? ""}/${batchId}/${editCount}`;
  const shouldRead = isWanted && isSaved && documentId !== null && loaded?.key !== key;

  useEffect(() => {
    if (!shouldRead) {
      return;
    }
    let isCurrent = true;
    /*
      Skips the reads between two edits that follow each other.
    */
    const timer = setTimeout(
      () => {
        void readTurnChange({ client, documentId: documentId as Id<"documents">, batchId, key })
          .catch(() => null)
          .then((change) => {
            if (isCurrent) {
              setLoaded({ key, change });
            }
          });
      },
      kept.has(key) ? 0 : SETTLE_MS,
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [shouldRead, client, documentId, batchId, key]);

  if (loaded?.key !== key) {
    return { name: "loading" };
  }
  return loaded.change === null ? { name: "missing" } : { name: "ready", change: loaded.change };
}
