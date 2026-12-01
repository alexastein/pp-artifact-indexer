// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 Z5: which faculty_instructor sub teaches which lab or course, read from local mock data only"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/authz.test.ts (role model)
// Confidence: Medium

import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MOCK_DATA_DIR } from "./seed.js";

// Step 1: mock-data/unit-instructors.json maps a faculty_instructor sub to lab / course ids.
// The old labs.json / courses.json only have portal user ids, so this small file holds the subs (Z5).
const fileSchema = z.array(
  z.object({ sub: z.string().min(1).max(128), unit_ids: z.array(z.string().min(1).max(100)).max(100) }).strict(),
);

let cache: Map<string, string[]> | undefined;

function load(): Map<string, string[]> {
  if (!cache) {
    const raw = JSON.parse(readFileSync(path.join(MOCK_DATA_DIR, "unit-instructors.json"), "utf8"));
    cache = new Map(fileSchema.parse(raw).map((e) => [e.sub, e.unit_ids]));
  }
  return cache;
}

// Step 2: the lab / course ids a sub teaches (empty if none). Token claims are never used for this.
export function unitsTaughtBy(sub: string): string[] {
  return load().get(sub) ?? [];
}
