import { useEffect, useState } from "react";

type Health = "checking" | "UP" | "DOWN" | "unreachable";

/**
 * Placeholder for the central account app: proves the build, the same-origin route through nginx
 * and the Spring health endpoint. P1 adds sign-up, email verification and password recovery.
 */
export function App() {
  const [health, setHealth] = useState<Health>("checking");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json()) as { status?: string };
        setHealth(body.status === "UP" ? "UP" : "DOWN");
      })
      .catch(() => {
        if (!controller.signal.aborted) setHealth("unreachable");
      });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Account</h1>
      <p>Central account app. Backend readiness: {health}</p>
    </main>
  );
}
