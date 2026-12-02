// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 C4: one-off job that encrypts manuscript files written by the old unencrypted code"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/manuscript-security.test.ts (re-encrypts legacy plaintext files)
// Confidence: Medium

import { readFile } from "node:fs/promises";
import type pg from "pg";
import type { FieldCrypto } from "./field-crypto.js";
import { fileAad, replaceFile, resolveStoredPath, sha256Hex } from "./storage.js";

// Step 1: finds every stored manuscript file that does not start with ENC1 and encrypts it in place.
// The plaintext hash must still match the database before we touch the file; otherwise we leave it and count it.
// It is safe to run twice: files that are already encrypted are skipped.
export async function reencryptLegacyFiles(
  pool: pg.Pool,
  crypto: FieldCrypto,
): Promise<{ encrypted: number; alreadyEncrypted: number; failed: number }> {
  const rows = await pool.query<{ artifact_id: string; stored_file_path: string; file_sha256: string }>(
    "SELECT artifact_id, stored_file_path, file_sha256 FROM manuscripts WHERE stored_file_path IS NOT NULL",
  );
  const result = { encrypted: 0, alreadyEncrypted: 0, failed: 0 };
  for (const row of rows.rows) {
    const full = resolveStoredPath(row.stored_file_path);
    if (!full) {
      result.failed++;
      continue;
    }
    try {
      const data = await readFile(full);
      if (crypto.isEncrypted(data)) {
        result.alreadyEncrypted++;
      } else if (sha256Hex(data) !== row.file_sha256) {
        result.failed++; // the file was changed on disk: do not bless it by encrypting it
      } else {
        await replaceFile(full, crypto.encryptBytes(data, fileAad(row.artifact_id)));
        result.encrypted++;
      }
    } catch {
      result.failed++;
    }
  }
  return result;
}
