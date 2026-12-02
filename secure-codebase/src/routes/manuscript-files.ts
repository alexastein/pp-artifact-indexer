// Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
// Prompt Summary: "Implement manuscript file upload, download, delete and zip download; PA3 V3/T-I6/T-T6/CWE-703: PDF-only, encrypted storage, verified download, quotas, Error rejections"
// AI Contribution: 100% AI generated / 0% human refactored
// Human Modifications: none yet (PA3 changes were made by the agent; baseline notes in .ai_logs/conceptual_journal.md)
// Verification: tests/manuscript-security.test.ts, tests/manuscript-files.test.ts
// Confidence: Medium

import path from "node:path";
import { Router } from "express";
import type { Request, Response } from "express";
import multer from "multer";
import type pg from "pg";
import { getArtifact } from "../artifacts-repo.js";
import { AppError } from "../errors.js";
import type { FieldCrypto } from "../field-crypto.js";
import {
  assertCanWriteManuscript,
  clearManuscriptFile,
  getDownloadableFile,
  listDownloadableFiles,
  setManuscriptFile,
} from "../manuscript-files-repo.js";
import { deleteStoredFiles, readVerifiedFile, removeEmptyParents, sha256Hex, storageDir, writeEncryptedFile } from "../storage.js";
import { safeFileName, streamZip, uniqueNames } from "../zip.js";
import { artifactIdOf, artifactNotFound, ctxOf, projectParam, requireProject } from "./params.js";

// Step 0: limits are read on every request (env vars), so tests can change them. V4: all of them are small by default.
const envNumber = (name: string, def: number) => Number(process.env[name]) || def;
const maxUploadBytes = () => envNumber("MAX_UPLOAD_BYTES", 10 * 1024 * 1024);
const maxProjectFiles = () => envNumber("MAX_PROJECT_FILES", 25);
const maxProjectBytes = () => envNumber("MAX_PROJECT_BYTES", 100 * 1024 * 1024);
const maxZipBytes = () => envNumber("MAX_ZIP_BYTES", 100 * 1024 * 1024);

// V3: only PDF files: the name must end in .pdf AND the content must start with the PDF magic bytes.
const PDF_MAGIC = "%PDF-";
const unsupportedType = () => new AppError(415, "unsupported_media_type", "Only PDF files (.pdf) can be uploaded");

// Step 1: runs multer for one request and turns its errors into our JSON errors.
function receiveFile(upload: ReturnType<ReturnType<typeof multer>["single"]>, req: Request, res: Response) {
  return new Promise<void>((resolve, reject) => {
    upload(req, res, (err: unknown) => {
      if (!err) return resolve();
      if (err instanceof AppError) return reject(err);
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return reject(new AppError(413, "file_too_large", `File is larger than ${maxUploadBytes()} bytes`));
        }
        return reject(new AppError(400, "invalid_upload", `${err.message}. Send one file in the form field "file"`));
      }
      // busboy (multer's parser) throws plain errors for broken multipart bodies
      if (err instanceof Error && /multipart|boundary|malformed|unexpected end/i.test(err.message)) {
        return reject(new AppError(400, "invalid_upload", "Malformed multipart/form-data body"));
      }
      // CWE-703: a promise must only ever be rejected with an Error object, so anything else is wrapped
      reject(err instanceof Error ? err : new Error("Upload failed with a non-Error value"));
    });
  });
}

const noFile = () => new AppError(404, "file_not_found", "This manuscript has no uploaded file");

// Step 2: headers for a decrypted PDF download. attachment + nosniff (V3); never cached.
function sendPdf(res: Response, name: string, data: Buffer) {
  res.attachment(name); // sets Content-Disposition: attachment; filename="..."
  res.type("application/pdf");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.send(data);
}

// Step 3: this router is mounted on .../artifacts/manuscripts BEFORE the generic artifacts router,
// so "/download" is matched here and never treated as an {artifact_id}.
export function manuscriptFilesRouter(db: () => pg.Pool, crypto: FieldCrypto): Router {
  const router = Router({ mergeParams: true });

  // Step 4: zip of every manuscript file in the project.
  // The route decrypts and hash-checks EVERY file first; if one fails nothing is sent (C2, T-T6).
  router.get("/download", async (req, res) => {
    const ctx = ctxOf(req);
    const projectId = await requireProject(db(), projectParam(req));
    const rows = await listDownloadableFiles(db(), ctx.principal, projectId); // 403 for callers who may not download

    const total = rows.reduce((sum, r) => sum + (r.file_size_bytes ?? 0), 0);
    if (total > maxZipBytes()) {
      throw new AppError(413, "zip_too_large", `The files are larger than ${maxZipBytes()} bytes in total`);
    }

    const found: { original: string; data: Buffer }[] = [];
    for (const row of rows) {
      const data = await readVerifiedFile(crypto, row.stored_file_path!, row.artifact_id, row.file_sha256!, maxUploadBytes());
      if (data) found.push({ original: safeFileName(row.original_file_name!), data });
      else console.warn("Manuscript file missing on disk, left out of zip: %s", row.artifact_id);
    }
    if (found.length === 0) {
      throw new AppError(404, "no_manuscript_files", "This project has no uploaded manuscript files");
    }

    const names = uniqueNames(found.map((f) => f.original));
    res.attachment(`manuscripts-${projectId}.zip`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    await streamZip(res, found.map((f, i) => ({ name: names[i], data: f.data })));
  });

  // Step 5: upload (or replace) the file of one manuscript
  router.post("/:artifact_id/file", async (req, res) => {
    const ctx = ctxOf(req);
    const projectId = await requireProject(db(), projectParam(req));
    const artifactId = artifactIdOf(req.params.artifact_id);
    // Step 5a: authorization BEFORE any byte is accepted: member/admin (403), unknown manuscript (404)
    await assertCanWriteManuscript(db(), ctx.principal, projectId, artifactId, "manuscript_file.upload");

    // Step 5b: the file is read into memory (it is capped, default 10 MB) because it must be encrypted as one piece.
    // fileFilter checks the extension; the magic bytes are checked below once we have the content.
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxUploadBytes(), files: 1, fields: 0, parts: 2 },
      defParamCharset: "utf8", // so names like "résumé.pdf" are not garbled
      fileFilter: (_req, file, cb) => {
        if (path.extname(file.originalname).toLowerCase() === ".pdf") cb(null, true);
        else cb(unsupportedType());
      },
    }).single("file");

    let storedPath: string | undefined;
    let previous: string | null = null;
    try {
      await receiveFile(upload, req, res);
      const received = req.file;
      if (!received) throw new AppError(400, "file_required", 'Send the file as multipart/form-data in the field "file"');
      if (received.size === 0) throw new AppError(400, "empty_file", "The uploaded file is empty");
      if (received.buffer.subarray(0, PDF_MAGIC.length).toString("latin1") !== PDF_MAGIC) throw unsupportedType();

      // Step 5c: hash the PLAINTEXT, encrypt it, write it under a server-generated name, then record it.
      const sha256 = sha256Hex(received.buffer);
      storedPath = await writeEncryptedFile(crypto, received.buffer, projectId, artifactId);
      const result = await setManuscriptFile(
        db(),
        ctx,
        projectId,
        artifactId,
        { storedPath, originalName: safeFileName(received.originalname), size: received.size, sha256 },
        { maxProjectFiles: maxProjectFiles(), maxProjectBytes: maxProjectBytes() },
      );
      previous = result.previous;
    } catch (err) {
      // nothing was saved, so remove what we wrote (and the empty folders)
      if (storedPath) await deleteStoredFiles([storedPath]);
      else await removeEmptyParents(path.join(storageDir(), projectId, artifactId, "x"));
      throw err;
    }

    // Step 5d: uploading again replaces the old file, so the old one is removed from disk
    if (previous) await deleteStoredFiles([previous]);
    const artifact = await getArtifact(db(), projectId, "manuscripts", artifactId);
    res.status(201).json(artifact);
  });

  // Step 6: download one file under its original name (decrypted, hash-checked)
  router.get("/:artifact_id/file", async (req, res) => {
    const ctx = ctxOf(req);
    const projectId = await requireProject(db(), projectParam(req));
    const row = await getDownloadableFile(db(), ctx.principal, projectId, artifactIdOf(req.params.artifact_id));
    if (!row.stored_file_path || !row.original_file_name || !row.file_sha256) throw noFile();

    const data = await readVerifiedFile(crypto, row.stored_file_path, row.artifact_id, row.file_sha256, maxUploadBytes());
    if (!data) throw new AppError(404, "file_missing", "The stored file is missing on the server");
    sendPdf(res, safeFileName(row.original_file_name), data);
  });

  // Step 7: remove the file and clear the file fields (the manuscript record itself stays)
  router.delete("/:artifact_id/file", async (req, res) => {
    const projectId = await requireProject(db(), projectParam(req));
    const result = await clearManuscriptFile(db(), ctxOf(req), projectId, artifactIdOf(req.params.artifact_id));
    if (result.previous === null) throw noFile();
    await deleteStoredFiles([result.previous]);
    res.status(204).end();
  });

  return router;
}
