// Zod probes for eval with new Function() when a schema is created. Under the strict CSP that probe
// is reported as a violation, even though Zod catches it. jitless skips the probe (and the eval
// fast path). main.tsx imports this module first, so it runs before any schema is defined.
import { z } from "zod";

z.config({ jitless: true });
