// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3: zip writer for already decrypted and verified manuscript bytes"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
// Verification: tests/manuscript-security.test.ts, tests/manuscript-files.test.ts
// Confidence: Medium

import { once } from "node:events";
import path from "node:path";
import type { Writable } from "node:stream";
import { Zip, ZipPassThrough } from "fflate";

// Step 1: makes a file name safe to show to users and to use inside a zip:
// we keep only the last path part (so "../../x.pdf" becomes "x.pdf") and drop control characters and quotes.
export function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim().slice(-255);
  return cleaned === "" || cleaned === "." || cleaned === ".." ? "manuscript" : cleaned;
}

// Step 2: two manuscripts can have the same original name, so we turn the second one into "name (2).ext".
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

// Step 3: writes a zip to the response. The entries are ALREADY decrypted and hash-checked by the route
// (nothing is sent before every file passed), and are stored without compression (PDFs are compressed already).
export async function streamZip(out: Writable, entries: { name: string; data: Uint8Array }[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const zip = new Zip((err, chunk, final) => {
      if (err) return reject(err);
      out.write(chunk);
      if (final) {
        out.end();
        resolve();
      }
    });

    (async () => {
      for (const entry of entries) {
        const item = new ZipPassThrough(entry.name);
        zip.add(item);
        item.push(entry.data, true);
        // Step 3a: if the client reads slowly, wait for the socket to drain before adding more.
        if (out.writableNeedDrain) await once(out, "drain");
      }
      zip.end();
    })().catch(reject);
  });
}
