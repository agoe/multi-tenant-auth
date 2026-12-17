import { useEffect, useState } from "react";

type Health = "checking" | "UP" | "DOWN" | "unreachable";

/**
 * P0 placeholder: proves the build, the same-origin route through nginx and the Spring health
 * endpoint. P1 replaces it with the minimal shell (sign up, sign in, sign out, ping).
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
      <h1>Demo: customers and projects</h1>
      <p>P0 foundation. Backend readiness: {health}</p>
    </main>
  );
}
