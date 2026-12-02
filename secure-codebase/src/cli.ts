// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Design PostgreSQL schema, migrations, seed script and DB tests for the master spec; PA3 C4: reencrypt command for legacy plaintext files"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (PA3 changes were made by the agent; baseline notes in .ai_logs/conceptual_journal.md)
// Verification: tests/manuscript-security.test.ts (reencryptLegacyFiles)
// Confidence: Medium

import { closePool, getPool } from "./db.js";
import { runMigrations } from "./migrate.js";
import { createFieldCrypto, parseFieldKey } from "./field-crypto.js";
import { reencryptLegacyFiles } from "./reencrypt.js";
import { seed } from "./seed.js";

// Step 1: tiny command line entry: `node dist/cli.js migrate`, `... seed` or `... reencrypt`.
const command = process.argv[2];

try {
  if (command === "migrate") {
    const applied = await runMigrations(getPool());
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
  } else if (command === "seed") {
    await runMigrations(getPool()); // seeding needs the tables, so make sure they exist
    console.log("Seed result:", await seed(getPool()));
  } else if (command === "reencrypt") {
    // Step 2: encrypts manuscript files that were stored by the old, unencrypted version (needs FIELD_ENCRYPTION_KEY).
    const crypto = createFieldCrypto(parseFieldKey(process.env.FIELD_ENCRYPTION_KEY));
    console.log("Re-encryption result:", await reencryptLegacyFiles(getPool(), crypto));
  } else {
    console.error("Usage: cli <migrate|seed|reencrypt>");
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await closePool();
}
