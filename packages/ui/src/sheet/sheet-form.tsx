// What every form in a sheet needs, in one place: leaving a dirty form only after "Discard?",
// one submit at a time, the busy state, a server error above the form, a stale-version conflict
// that keeps the user's edits, and following a record that changed while the sheet is open.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { useBlocker } from "@tanstack/react-router";
import { Alert, Button } from "../components/Button.tsx";
import { ConfirmDiscard } from "../components/Dialog.tsx";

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

const FIELDS_MARKED = "Please correct the marked fields.";

/** Runs after a successful action, once the form is clean: typically a navigation or a toast. */
type After = (() => void) | void;

export interface SheetForm<V extends FieldValues> {
  busy: boolean;
  /** The server error to show above the form, if any. */
  error: string | null;
  setError: (error: string | null) => void;
  /** The record's current version after a 409, while the user decides. */
  conflict: string | null;
  clearConflict: () => void;
  /** The "Discard changes?" dialog to render inside the sheet. */
  guardDialog: ReactNode;
  /**
   * Validates, then runs `action` with the values (and the version to overwrite, after a
   * conflict). On success the form becomes clean with those values, and `after` runs; with
   * `leaves`, the sheet's own route may be left without asking (creating moves to the new URL).
   */
  submit: (action: (values: V, overwriteVersion?: string) => Promise<After>, options?: { leaves?: boolean; overwriteVersion?: string }) => Promise<void>;
  /** Runs another action of the sheet, such as a delete; true when it succeeded. */
  run: (action: () => Promise<After>, options?: { leaves?: boolean }) => Promise<boolean>;
}

/**
 * One form in one sheet. `describeError` turns a failed request into the sentence above the form;
 * `applyFieldErrors` puts a server's field errors on the fields (true when it did); `conflictOf`
 * finds the current version in a 409 for a stale one (null for any other error); `onInvalid`
 * runs when validation fails (e.g. to show the first tab with errors).
 */
export function useSheetForm<V extends FieldValues>({
  form,
  path,
  describeError,
  applyFieldErrors,
  conflictOf,
  onInvalid,
}: {
  form: UseFormReturn<V>;
  path: string;
  describeError: (e: unknown) => string;
  applyFieldErrors?: (e: unknown) => boolean;
  conflictOf?: (e: unknown) => string | null;
  onInvalid?: () => void;
}): SheetForm<V> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const running = useRef(false);
  const guard = useLeaveGuard(() => form.formState.isDirty, path);

  /** One action at a time: a second click while saving does nothing. */
  async function exclusive<R>(action: () => Promise<R>): Promise<R | undefined> {
    if (running.current) return undefined;
    running.current = true;
    try {
      return await action();
    } finally {
      running.current = false;
    }
  }

  const submit: SheetForm<V>["submit"] = (action, options = {}) =>
    exclusive(async () => {
      // handleSubmit counts the attempt, so an error summary appears and takes the focus.
      const valid: { values?: V } = {};
      await form.handleSubmit(
        (values) => void (valid.values = values),
        () => onInvalid?.(),
      )();
      const values = valid.values;
      if (!values) return;
      setBusy(true);
      setError(null);
      try {
        const after = await action(values, options.overwriteVersion);
        setConflict(null);
        form.reset(values);
        if (options.leaves) guard.allow();
        after?.();
      } catch (e) {
        const current = conflictOf?.(e) ?? null;
        if (current) setConflict(current);
        else if (applyFieldErrors?.(e)) {
          // The messages are on the fields and in the error summary; the alert only points there.
          onInvalid?.();
          setError(FIELDS_MARKED);
        } else setError(describeError(e));
      } finally {
        setBusy(false);
      }
    }).then(() => undefined);

  const run: SheetForm<V>["run"] = (action, options = {}) =>
    exclusive(async () => {
      setBusy(true);
      setError(null);
      try {
        const after = await action();
        if (options.leaves) guard.allow();
        after?.();
        return true;
      } catch (e) {
        setError(describeError(e));
        return false;
      } finally {
        setBusy(false);
      }
    }).then((ok) => ok ?? false);

  return {
    busy,
    error,
    setError,
    conflict,
    clearConflict: () => setConflict(null),
    guardDialog: guard.dialog,
    submit,
    run,
  };
}
