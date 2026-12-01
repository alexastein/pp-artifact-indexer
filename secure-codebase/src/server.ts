// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 A7/C3: server entry that loads and validates security configuration before listening"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/config.test.ts (loadConfig), docker compose run with and without keys
// Confidence: Medium

import { createApp } from "./app.js";
import { createTokenVerifier } from "./auth.js";
import { loadConfig } from "./config.js";
import { getPool } from "./db.js";
import { createFieldCrypto } from "./field-crypto.js";
import { runMigrations } from "./migrate.js";

// Step 1: security configuration is loaded and validated FIRST. Missing or invalid key, issuer, audience or
// encryption key stops the process before it opens a port (fail fast). We print the reason, never the values.
let app;
try {
  const config = await loadConfig(process.env);
  app = createApp(getPool, {
    verifier: createTokenVerifier(config.auth),
    crypto: createFieldCrypto(config.fieldKey),
  });
} catch (err) {
  console.error("Startup aborted: invalid configuration:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
}

// Step 2: we read the port from the environment, falling back to 3000.
const port = Number(process.env.PORT ?? 3000);

// Step 3: we apply pending migrations before accepting traffic (skip with RUN_MIGRATIONS=false).
if (process.env.RUN_MIGRATIONS !== "false" && process.env.DATABASE_URL) {
  const applied = await runMigrations(getPool());
  console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database is up to date");
}

// Step 4: we start listening.
app.listen(port, () => {
  console.log(`Artifact indexer listening on port ${port}`);
});
