// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Scaffold functional-codebase Express 5 + TypeScript service with health route, DB module, Docker setup; PA3 G4: the app needs a verifier; /health still needs no token"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (PA3 changes were made by the agent; baseline notes in .ai_logs/conceptual_journal.md)
// Verification: this file
// Confidence: Medium

import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { makeTestAuth, testAppOptions } from "./auth-helpers.js";

describe("GET /health", () => {
  it("returns status ok", async () => {
    // Step 1: we call the endpoint through supertest (no real port needed).
    // (the app needs a token verifier now, but /health must work WITHOUT a token)
    const app = createApp(() => { throw new Error("no database needed for /health"); }, testAppOptions(await makeTestAuth()));
    const res = await request(app).get("/health");

    // Step 2: we check the status code and the JSON body.
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});
