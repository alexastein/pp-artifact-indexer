// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 post-measured: verify the README JWT / Authorization Reference file paths and line ranges against the code"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test (npm test); it needs no database
// Language/Stack: TypeScript / Node.js 22 / Vitest
// Confidence: Medium

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Step 1: read the README and cut out the "JWT / Authorization Reference" section.
const root = resolve(__dirname, "..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");
const section = readme.slice(readme.indexOf("## JWT / Authorization Reference"));

// Step 2: every `path:start-end` in that section is one reference we must be able to check.
const refs = [...section.matchAll(/`((?:src|migrations)\/[A-Za-z0-9_./-]+):(\d+)-(\d+)`/g)].map((m) => ({
  file: m[1]!,
  start: Number(m[2]),
  end: Number(m[3]),
}));

describe("README JWT / Authorization Reference", () => {
  it("lists a useful number of references", () => {
    expect(refs.length).toBeGreaterThan(20);
  });

  // Step 3: each reference must point at a real file, inside the file, and start and end on code, not on a blank line.
  it.each(refs)("$file:$start-$end points at real, non-blank lines", ({ file, start, end }) => {
    const path = resolve(root, file);
    expect(existsSync(path), `${file} does not exist`).toBe(true);
    const lines = readFileSync(path, "utf8").split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    expect(start).toBeGreaterThanOrEqual(1);
    expect(start).toBeLessThanOrEqual(end);
    expect(end, `${file} has only ${lines.length} lines`).toBeLessThanOrEqual(lines.length);
    expect(lines[start - 1]!.trim(), `${file}:${start} is blank`).not.toBe("");
    expect(lines[end - 1]!.trim(), `${file}:${end} is blank`).not.toBe("");
  });
});
