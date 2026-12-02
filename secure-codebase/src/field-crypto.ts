// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "PA3 C1-C3: AES-256-GCM field encryption with the versioned ENC1 file format and the AAD binding"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet
// Verification: tests/crypto.test.ts, tests/manuscript-security.test.ts
// Confidence: Medium

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigError } from "./errors.js";

// Step 1: ENC1 layout = magic "ENC1" + 12 byte nonce + ciphertext + 16 byte GCM tag.
const MAGIC = Buffer.from("ENC1", "latin1");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

// Step 2: the key comes from FIELD_ENCRYPTION_KEY (base64, exactly 32 bytes). We never print it.
// base64 of 32 bytes is always 43 characters plus one "=", so the shape check is linear and strict.
export function parseFieldKey(raw: string | undefined): Buffer {
  if (!raw) throw new ConfigError("FIELD_ENCRYPTION_KEY is required (base64 of exactly 32 bytes)");
  if (raw.length !== 44 || !/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    throw new ConfigError("FIELD_ENCRYPTION_KEY must be base64 of exactly 32 bytes");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) throw new ConfigError("FIELD_ENCRYPTION_KEY must be base64 of exactly 32 bytes");
  return key;
}

export class DecryptionError extends Error {}

export interface FieldCrypto {
  encryptBytes(plain: Uint8Array, aad: string): Buffer;
  decryptBytes(blob: Uint8Array, aad: string): Buffer;
  isEncrypted(blob: Uint8Array): boolean;
}

// Step 3: the AAD ties a ciphertext to its record (e.g. "manuscripts.file:<artifact id>"),
// so copying the bytes to another record makes the tag check fail.
export function createFieldCrypto(key: Buffer): FieldCrypto {
  if (key.length !== KEY_BYTES) throw new ConfigError("field encryption key must be 32 bytes");

  const isEncrypted = (blob: Uint8Array) =>
    blob.length >= MAGIC.length && Buffer.from(blob.subarray(0, MAGIC.length)).equals(MAGIC);

  return {
    isEncrypted,

    // Step 3a: a fresh random 96-bit nonce for every value.
    encryptBytes(plain, aad) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(aad, "utf8"));
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      return Buffer.concat([MAGIC, nonce, body, cipher.getAuthTag()]);
    },

    // Step 3b: any problem (bad magic, short blob, wrong AAD, flipped byte) throws; we never return partial plaintext.
    decryptBytes(blob, aad) {
      if (blob.length < MAGIC.length + NONCE_BYTES + TAG_BYTES || !isEncrypted(blob)) {
        throw new DecryptionError("not an ENC1 blob");
      }
      const buf = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
      const nonce = buf.subarray(MAGIC.length, MAGIC.length + NONCE_BYTES);
      const tag = buf.subarray(buf.length - TAG_BYTES);
      const body = buf.subarray(MAGIC.length + NONCE_BYTES, buf.length - TAG_BYTES);
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(aad, "utf8"));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(body), decipher.final()]);
      } catch {
        throw new DecryptionError("authentication failed");
      }
    },
  };
}
