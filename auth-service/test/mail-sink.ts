// Minimal stand-in for Mailpit, for tests only: the send API (POST /api/v1/send) and the
// read API subset the e2e tests use (GET /api/v1/messages, GET /api/v1/message/{ID}).
// As a module: startMailSink() keeps the messages in memory. As a script
// (`node test/mail-sink.ts <port>`), scripts/test.sh runs it for the Spring tests;
// GET /messages lists what arrived.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface SentMail {
  id: string;
  to: string;
  subject: string;
  text: string;
}

export async function startMailSink(port = 0) {
  const messages: SentMail[] = [];
  const server = createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/api/v1/send") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        To: { Email: string }[];
        Subject: string;
        Text: string;
      };
      const id = String(messages.length + 1);
      messages.push({ id, to: body.To[0]?.Email ?? "", subject: body.Subject, text: body.Text });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ID: id }));
    } else if (req.method === "GET" && req.url === "/messages") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(messages));
    } else if (req.method === "GET" && req.url?.startsWith("/api/v1/messages")) {
      // Newest first, as Mailpit lists them.
      const list = [...messages].reverse().map((m) => ({ ID: m.id, Subject: m.subject, To: [{ Address: m.to }] }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ messages: list }));
    } else if (req.method === "GET" && req.url?.startsWith("/api/v1/message/")) {
      const mail = messages.find((m) => m.id === req.url!.slice("/api/v1/message/".length));
      if (!mail) res.writeHead(404).end();
      else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ID: mail.id, Text: mail.text }));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}`,
    messages,
    /** The first link in the newest mail to `to` whose subject contains `subject`. */
    linkFor(to: string, subject: string): string {
      const mail = [...messages].reverse().find((m) => m.to === to && m.subject.includes(subject));
      const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
      if (!link) throw new Error(`No "${subject}" mail for ${to}`);
      return link;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

if (import.meta.main) {
  const sink = await startMailSink(Number(process.argv[2] ?? "0"));
  console.log(`test mail sink on ${sink.url}`);
}
