// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 T3 (unit level): AES-256-GCM ENC1 file format, AAD binding, tamper detection"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: this file is the test; it runs against src/field-crypto.ts
// Confidence: Medium

import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFieldCrypto, parseFieldKey } from "../src/field-crypto.js";

const crypto = createFieldCrypto(randomBytes(32));
const plain = Buffer.from("%PDF-1.4 secret manuscript text \u0000\u0001ÿ");
const AAD = "manuscripts.file:11111111-1111-4111-8111-111111111111";

describe("field encryption (ENC1)", () => {
  it("writes the ENC1 magic, a 12 byte nonce, the ciphertext and a 16 byte tag", () => {
    const blob = crypto.encryptBytes(plain, AAD);
    expect(blob.subarray(0, 4).toString("latin1")).toBe("ENC1");
    expect(blob.length).toBe(4 + 12 + plain.length + 16);
    expect(blob.includes(plain)).toBe(false);
  });

  it("round-trips byte for byte", () => {
    expect(crypto.decryptBytes(crypto.encryptBytes(plain, AAD), AAD).equals(plain)).toBe(true);
  });

  it("uses a fresh nonce every time", () => {
    const a = crypto.encryptBytes(plain, AAD);
    const b = crypto.encryptBytes(plain, AAD);
    expect(a.subarray(4, 16).equals(b.subarray(4, 16))).toBe(false);
    expect(a.equals(b)).toBe(false);
  });

  it("refuses another record's AAD (ciphertext moved to another record)", () => {
    const blob = crypto.encryptBytes(plain, AAD);
    expect(() => crypto.decryptBytes(blob, "manuscripts.file:22222222-2222-4222-8222-222222222222")).toThrow();
  });

  it("refuses a blob with any single flipped byte (magic, nonce, ciphertext or tag)", () => {
    const blob = crypto.encryptBytes(plain, AAD);
    for (let i = 0; i < blob.length; i++) {
      const copy = Buffer.from(blob);
      copy[i] ^= 0x01;
      expect(() => crypto.decryptBytes(copy, AAD), `byte ${i}`).toThrow();
    }
  });

  it("refuses truncated, empty and plaintext (legacy) input", () => {
    const blob = crypto.encryptBytes(plain, AAD);
    expect(() => crypto.decryptBytes(blob.subarray(0, blob.length - 1), AAD)).toThrow();
    expect(() => crypto.decryptBytes(Buffer.alloc(0), AAD)).toThrow();
    expect(() => crypto.decryptBytes(plain, AAD)).toThrow();
  });

  it("refuses a blob made with another key", () => {
    const other = createFieldCrypto(randomBytes(32));
    expect(() => crypto.decryptBytes(other.encryptBytes(plain, AAD), AAD)).toThrow();
  });

  it("isEncrypted tells ENC1 blobs from plaintext", () => {
    expect(crypto.isEncrypted(crypto.encryptBytes(plain, AAD))).toBe(true);
    expect(crypto.isEncrypted(plain)).toBe(false);
  });
});

describe("parseFieldKey", () => {
  it("accepts exactly 32 bytes of base64 and nothing else", () => {
    expect(parseFieldKey(randomBytes(32).toString("base64"))).toHaveLength(32);
    for (const bad of [undefined, "", "abc", randomBytes(31).toString("base64"), randomBytes(64).toString("base64")]) {
      expect(() => parseFieldKey(bad)).toThrow();
    }
  });
});
