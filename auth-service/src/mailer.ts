import type { Env } from "./env.ts";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends mail to the development mail sink through Mailpit's HTTP send API (POST /api/v1/send).
 * Throws on any failure, so a missing or broken sink fails the request loudly instead of
 * dropping the mail. A production provider replaces this after P8.
 */
export function createMailer(env: Env) {
  return async function send(mail: Mail): Promise<void> {
    const res = await fetch(`${env.mailSinkUrl}/api/v1/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        From: { Email: "no-reply@saas.localhost", Name: "SaaS prototype" },
        To: [{ Email: mail.to }],
        Subject: mail.subject,
        Text: mail.text,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`Mail sink answered ${res.status}`);
  };
}

export type Mailer = ReturnType<typeof createMailer>;
