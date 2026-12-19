import { useState, type FormEvent } from "react";
import { errorText } from "./errors.ts";

/** Runs a form action and shows its result or error. */
export function useAction(action: (form: FormData) => Promise<string | void>) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setMessage(null);
    try {
      const result = await action(new FormData(formElement));
      if (result) setMessage(result);
      formElement.reset();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { message, busy, onSubmit };
}

export const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
