// What every record sheet needs: leaving a dirty form only after "Discard?", a stale-version
// conflict that keeps the user's edits, and one submit at a time.
import { useEffect, useRef, type ReactNode } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { useBlocker } from "@tanstack/react-router";
import { Alert, Button, ConfirmDiscard } from "@saas/ui";

/**
 * Strict dirty navigation: while `isDirty()`, any navigation away from `path` (sheet close,
 * link, browser back, another organization) asks first; opening a nested sheet below `path`
 * keeps this one open and is not asked. Reloading or closing the tab asks the browser's question.
 * Returns the dialog to render, and `allow()` to let the next navigation through (after a save).
 */
export function useLeaveGuard(isDirty: () => boolean, path: string): { dialog: ReactNode; allow: () => void } {
  const allowed = useRef(false);
  const dirty = () => !allowed.current && isDirty();
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => dirty() && next.pathname !== path && !next.pathname.startsWith(`${path}/`),
    enableBeforeUnload: dirty,
    withResolver: true,
  });
  return {
    dialog: blocker.status === "blocked" ? <ConfirmDiscard onKeep={blocker.reset} onDiscard={blocker.proceed} /> : null,
    allow: () => {
      allowed.current = true;
    },
  };
}

/**
 * Keeps an open sheet in step with its record without remounting it (a remount rebuilds every
 * widget and flickers). When the loaded version changes, a clean form takes the loaded values;
 * a dirty one keeps the user's edits, unless they asked to reload (the conflict's "Discard my
 * edits and reload"). Returns that reload request.
 */
export function useFollowLoaded<T extends FieldValues>(form: UseFormReturn<T>, version: string | undefined, values: () => T, reload: () => void): () => void {
  const reloadRequested = useRef(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reloadRequested.current || !form.formState.isDirty) form.reset(values());
    reloadRequested.current = false;
    // Only a new version matters; values() reads the record of the same render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  return () => {
    reloadRequested.current = true;
    reload();
  };
}

/** Runs one submit at a time; a second click while saving does nothing. */
export function useSingleFlight() {
  const running = useRef(false);
  return async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    try {
      await action();
    } finally {
      running.current = false;
    }
  };
}

/** 409 on save: the user's edits stay in the form; they choose what wins. */
export function ConflictAlert({ thing, busy, onOverwrite, onReload }: { thing: string; busy: boolean; onOverwrite: () => void; onReload: () => void }) {
  return (
    <div className="mb-4">
      <Alert tone="warning">
        <p role="alert">Someone else changed this {thing} after you opened it. Your edits are still in the form.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" busy={busy} onClick={onOverwrite}>
            Save my version anyway
          </Button>
          <Button size="sm" disabled={busy} onClick={onReload}>
            Discard my edits and reload
          </Button>
        </div>
      </Alert>
    </div>
  );
}
