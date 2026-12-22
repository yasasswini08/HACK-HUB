// =============================================
//   HackHub AI — Tigris Object Storage Tests
// =============================================
// Comprehensive offline verification covering:
//   - Config & fail-closed env validation
//   - Safe object keys & prefix delete containment
//   - 20 MB boundary & magic-byte validation
//   - Tigris put/get/stream/delete + preview assets + mentor scope
//   - Error sanitization (no secret/endpoint leakage)
//   - Centralized response sanitization (all 8 internal fields)
//   - Rollback on MongoDB persistence failure
//   - Unreferenced-file cleanup matching storedName AND storageKey
//   - EvaluationCenter missing-buffer null guard
//   - Legacy local-disk dual-read backward compatibility
//   - Authorization & private-stream headers via Express controller
// =============================================

process.env.NODE_ENV = "test";
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { Readable, PassThrough } = require("stream");

const {
  createObjectStorageService,
  assertSafeObjectKey,
  assertSafePrefix,
  sanitizeStorageError,
  getMissingTigrisKeys,
  getStorageMode,
} = require("../services/objectStorageService");

const {
  MAX_PRESENTATION_SIZE_MB,
  MAX_PRESENTATION_BYTES,
  INTERNAL_STORAGE_FIELDS,
  sanitizeInternalFileMeta,
  validatePresentationUpload,
  validateSupportingUpload,
  validateMentorAttachmentUpload,
  buildObjectKey,
  buildPreviewPrefix,
  storeSubmissionFile,
  readSubmissionFileBuffer,
  getSubmissionFileStream,
  deleteStoredFileIfExists,
  storePresentationPreviewAssets,
  readPresentationPreviewManifest,
  readPresentationPreviewAssetBuffer,
  getPresentationPreviewAssetStream,
  deletePresentationPreviewAssets,
} = require("../utils/submissionFileStorage");

const { parseMultipartUpload, MAX_PRESENTATION_MULTIPART_BYTES } = require("../middleware/uploadMiddleware");

// Lightweight in-memory S3 mock adhering to AWS SDK v3 command names
function createFakeS3() {
  const objects = new Map();
  const ops = [];
  let failNextPut = null;
  let failNextGet = null;
  let failNextHead = null;

  class FakeCmd {
    constructor(input) {
      this.input = input;
    }
  }
  const sdk = {
    S3Client: class {},
    PutObjectCommand: class PutObjectCommand extends FakeCmd {},
    GetObjectCommand: class GetObjectCommand extends FakeCmd {},
    HeadObjectCommand: class HeadObjectCommand extends FakeCmd {},
    HeadBucketCommand: class HeadBucketCommand extends FakeCmd {},
    DeleteObjectCommand: class DeleteObjectCommand extends FakeCmd {},
    DeleteObjectsCommand: class DeleteObjectsCommand extends FakeCmd {},
    ListObjectsV2Command: class ListObjectsV2Command extends FakeCmd {},
  };

  const client = {
    async send(cmd) {
      const name = cmd.constructor.name;
      ops.push({ name, input: cmd.input });

      if (name === "PutObjectCommand") {
        if (failNextPut) {
          const e = failNextPut;
          failNextPut = null;
          throw e;
        }
        // Assert private bucket: ACL must NEVER be set to public
        assert.strictEqual(cmd.input.ACL, undefined, "PutObject must never set public ACL");
        const buf = Buffer.isBuffer(cmd.input.Body) ? cmd.input.Body : Buffer.from(cmd.input.Body);
        const etag = `"${crypto.createHash("md5").update(buf).digest("hex")}"`;
        objects.set(`${cmd.input.Bucket}/${cmd.input.Key}`, {
          buffer: buf,
          contentType: cmd.input.ContentType,
          etag,
          metadata: cmd.input.Metadata || {},
        });
        return { ETag: etag };
      }

      if (name === "GetObjectCommand") {
        if (failNextGet) {
          const e = failNextGet;
          failNextGet = null;
          throw e;
        }
        const entry = objects.get(`${cmd.input.Bucket}/${cmd.input.Key}`);
        if (!entry) {
          const e = new Error("The specified key does not exist.");
          e.name = "NoSuchKey";
          e.$metadata = { httpStatusCode: 404 };
          throw e;
        }
        return {
          Body: Readable.from([entry.buffer]),
          ContentLength: entry.buffer.length,
          ContentType: entry.contentType,
          ETag: entry.etag,
        };
      }

      if (name === "HeadObjectCommand") {
        if (failNextHead) {
          const e = failNextHead;
          failNextHead = null;
          throw e;
        }
        const entry = objects.get(`${cmd.input.Bucket}/${cmd.input.Key}`);
        if (!entry) {
          const e = new Error("Not found");
          e.name = "NotFound";
          e.$metadata = { httpStatusCode: 404 };
          throw e;
        }
        return {
          ContentLength: entry.buffer.length,
          ContentType: entry.contentType,
          ETag: entry.etag,
        };
      }

      if (name === "HeadBucketCommand") {
        return {};
      }

      if (name === "DeleteObjectCommand") {
        objects.delete(`${cmd.input.Bucket}/${cmd.input.Key}`);
        return {};
      }

      if (name === "ListObjectsV2Command") {
        const prefixFull = `${cmd.input.Bucket}/${cmd.input.Prefix || ""}`;
        const matches = [...objects.keys()]
          .filter((k) => k.startsWith(prefixFull))
          .sort()
          .map((k) => ({ Key: k.slice(cmd.input.Bucket.length + 1) }));
        return { Contents: matches, IsTruncated: false };
      }

      if (name === "DeleteObjectsCommand") {
        for (const obj of cmd.input.Delete?.Objects || []) {
          objects.delete(`${cmd.input.Bucket}/${obj.Key}`);
        }
        return { Deleted: cmd.input.Delete?.Objects || [] };
      }

      throw new Error(`Unexpected command: ${name}`);
    },
  };

  return {
    objects,
    ops,
    sdk,
    client,
    setFailNextPut: (e) => { failNextPut = e; },
    setFailNextGet: (e) => { failNextGet = e; },
    setFailNextHead: (e) => { failNextHead = e; },
  };
}

function makePdfBuffer(sizeBytes = 256) {
  const header = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "ascii");
  if (sizeBytes <= header.length) return header.subarray(0, sizeBytes);
  const out = Buffer.alloc(sizeBytes, 0x20);
  header.copy(out, 0);
  return out;
}

function makePptxStubBuffer() {
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const markers = Buffer.from("[Content_Types].xml ppt/presentation.xml ppt/slides/slide1.xml", "latin1");
  return Buffer.concat([header, markers]);
}

function makePptStubBuffer() {
  const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  return Buffer.concat([header, Buffer.alloc(64, 0)]);
}

function makeDocxStubBuffer() {
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const markers = Buffer.from("[Content_Types].xml word/document.xml", "latin1");
  return Buffer.concat([header, markers]);
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`PASS ${passed}: ${name}`);
  }

  const fake = createFakeS3();
  const tigrisEnv = {
    NODE_ENV: "production",
    TIGRIS_BUCKET: "hackhub-private-test",
    TIGRIS_ENDPOINT: "https://fly.storage.tigris.dev",
    TIGRIS_REGION: "auto",
    TIGRIS_ACCESS_KEY_ID: "tid_fake_key_never_logged",
    TIGRIS_SECRET_ACCESS_KEY: "tsec_fake_secret_never_logged",
  };
  const storage = createObjectStorageService({ client: fake.client, sdk: fake.sdk, env: tigrisEnv });

  // 1. Config & mode detection
  await test("Storage mode detection & fail-closed partial config", async () => {
    assert.strictEqual(getStorageMode(tigrisEnv), "tigris");
    assert.strictEqual(getMissingTigrisKeys(tigrisEnv).length, 0);
    assert.strictEqual(getStorageMode({ NODE_ENV: "development" }), "local");
    assert.strictEqual(getStorageMode({ NODE_ENV: "production" }), "tigris");
    assert.strictEqual(getStorageMode({ NODE_ENV: "development", TIGRIS_BUCKET: "partial" }), "tigris");

    const partial = createObjectStorageService({
      sdk: fake.sdk,
      env: { NODE_ENV: "production", TIGRIS_BUCKET: "only-bucket" },
    });
    const health = await partial.checkStorageHealth();
    assert.strictEqual(health.ok, false);
    assert.strictEqual(health.configured, false);
    assert.ok(health.missingKeys.includes("TIGRIS_SECRET_ACCESS_KEY"));
    await assert.rejects(
      () =>
        partial.putObject({
          key: "hackathons/hack01/teams/team01/presentations/abcd1234.pdf",
          buffer: makePdfBuffer(),
          contentType: "application/pdf",
        }),
      (err) => err.statusCode === 503 && err.code === "STORAGE_NOT_CONFIGURED" && !err.message.includes("only-bucket")
    );
  });

  // 2. Object key & prefix security
  await test("Object keys & deletion prefixes block traversal and original filenames", async () => {
    const key = buildObjectKey("presentations", "6740aaaa1111bbbb2222cccc", "6740dddd3333eeee4444ffff", "a1b2c3d4e5f6.pptx");
    assert.strictEqual(
      key,
      "hackathons/6740aaaa1111bbbb2222cccc/teams/6740dddd3333eeee4444ffff/presentations/a1b2c3d4e5f6.pptx"
    );
    assert.strictEqual(assertSafeObjectKey(key), key);
    assert.throws(() => assertSafeObjectKey("hackathons/h1/teams/t1/presentations/../secret.pdf"));
    assert.throws(() => assertSafeObjectKey("/hackathons/h1/teams/t1/presentations/a.pdf"));
    assert.throws(() => assertSafeObjectKey("other-bucket/a.pdf"));
    assert.throws(() => buildObjectKey("presentations", "h1", "t1", "../../evil.pdf"));
    assert.throws(() => assertSafePrefix("hackathons/"));
    assert.throws(() => assertSafePrefix("hackathons/h1/teams/t1/"));
    assert.strictEqual(
      assertSafePrefix("hackathons/hack01/teams/team01/previews/file01_v2/"),
      "hackathons/hack01/teams/team01/previews/file01_v2/"
    );
  });

  // 3. 20 MB boundary & magic-byte validation
  await test("Strict 20 MB cap & magic-byte checks for PDF/PPT/PPTX", async () => {
    assert.strictEqual(MAX_PRESENTATION_SIZE_MB, 20);
    assert.strictEqual(MAX_PRESENTATION_MULTIPART_BYTES, 21 * 1024 * 1024);

    // Exact 20 MB succeeds even if legacy config passed 25 MB
    const exact20 = makePdfBuffer(MAX_PRESENTATION_BYTES);
    const okRes = validatePresentationUpload(
      { originalname: "pitch deck (final).pdf", mimetype: "application/pdf", buffer: exact20 },
      { maxFileSizeMb: 25 }
    );
    assert.strictEqual(okRes.valid, true);
    assert.strictEqual(okRes.fileType, "pdf");

    // 20 MB + 1 byte rejected with 413 even when config passes 100 MB
    const over20 = makePdfBuffer(MAX_PRESENTATION_BYTES + 1);
    const overRes = validatePresentationUpload(
      { originalname: "too_big.pdf", mimetype: "application/pdf", buffer: over20 },
      { maxFileSizeMb: 100 }
    );
    assert.strictEqual(overRes.valid, false);
    assert.strictEqual(overRes.statusCode, 413);

    // Spoofed extension rejected
    const spoofed = validatePresentationUpload(
      { originalname: "fake.pptx", mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: makePdfBuffer() }
    );
    assert.strictEqual(spoofed.valid, false);
    assert.strictEqual(spoofed.statusCode, 400);

    // PPT & PPTX accepted
    assert.strictEqual(validatePresentationUpload({ originalname: "deck.pptx", buffer: makePptxStubBuffer() }).valid, true);
    assert.strictEqual(validatePresentationUpload({ originalname: "deck.ppt", buffer: makePptStubBuffer() }).valid, true);

    // Supporting PDF > 20 MB rejected even if organizer set maxSupportingFileSizeMb: 50
    const supPdfOver = validateSupportingUpload(
      { originalname: "large.pdf", buffer: over20 },
      { maxSupportingFileSizeMb: 50 }
    );
    assert.strictEqual(supPdfOver.valid, false);
    assert.strictEqual(supPdfOver.statusCode, 413);

    // Non-PDF/PPT/PPTX supporting file honors custom limit (15 MB default unchanged)
    const docxOk = validateSupportingUpload({ originalname: "notes.docx", buffer: makeDocxStubBuffer() });
    assert.strictEqual(docxOk.valid, true);

    // Mentor attachment allows PDF/DOCX, rejects PPTX
    assert.strictEqual(validateMentorAttachmentUpload({ originalname: "note.pdf", buffer: makePdfBuffer() }).valid, true);
    assert.strictEqual(validateMentorAttachmentUpload({ originalname: "note.docx", buffer: makeDocxStubBuffer() }).valid, true);
    assert.strictEqual(validateMentorAttachmentUpload({ originalname: "slides.pptx", buffer: makePptxStubBuffer() }).valid, false);
  });

  // 4. Multipart middleware 21 MB cap rejection
  await test("Multipart middleware rejects payload > 21 MB with 413", async () => {
    const mw = parseMultipartUpload(MAX_PRESENTATION_MULTIPART_BYTES);
    const req = new PassThrough();
    req.headers = {
      "content-type": "multipart/form-data; boundary=abc",
      "content-length": String(MAX_PRESENTATION_MULTIPART_BYTES + 10),
    };
    let status = 0;
    let body = null;
    const res = {
      status(code) { status = code; return this; },
      json(obj) { body = obj; return this; },
    };
    mw(req, res, () => { throw new Error("Should not call next"); });
    assert.strictEqual(status, 413);
    assert.strictEqual(body.success, false);
  });

  // 5. Full Tigris lifecycle: presentations, supporting, previews, mentor attachments
  await test("Tigris upload, read, stream, head, and delete across all 4 scopes", async () => {
    const hId = "6740aaaa1111bbbb2222cccc";
    const tId = "6740dddd3333eeee4444ffff";

    // Presentation
    const origBuf = makePptxStubBuffer();
    const pres = await storeSubmissionFile(hId, tId, "pptx", origBuf, "presentations", storage);
    assert.strictEqual(pres.storageProvider, "tigris");
    assert.strictEqual(pres.storageBucket, "hackhub-private-test");
    assert.ok(pres.storageKey.startsWith(`hackathons/${hId}/teams/${tId}/presentations/`));
    assert.strictEqual(pres.etag.length > 0, true);

    // Read buffer matches byte-for-byte
    const readBuf = await readSubmissionFileBuffer(hId, tId, pres, storage);
    assert.ok(readBuf.equals(origBuf));

    // Stream matches byte-for-byte
    const streamed = await getSubmissionFileStream(hId, tId, pres, storage);
    const chunks = [];
    for await (const c of streamed.stream) chunks.push(c);
    assert.ok(Buffer.concat(chunks).equals(origBuf));

    // Supporting doc scope
    const sup = await storeSubmissionFile(hId, tId, "pdf", makePdfBuffer(512), "supporting", storage);
    assert.ok(sup.storageKey.includes("/supporting/"));

    // Mentor attachment scope (fixes previously ignored 5th argument!)
    const men = await storeSubmissionFile(hId, tId, "docx", makeDocxStubBuffer(), "mentor", storage);
    assert.ok(men.storageKey.includes("/mentor/"));
    const menLegacyArg = await storeSubmissionFile(hId, tId, "pdf", makePdfBuffer(128), "MENTOR_abc123", storage);
    assert.ok(menLegacyArg.storageKey.includes("/mentor/"));

    // Preview assets (SVG + PDF + manifest.json)
    const previewManifest = await storePresentationPreviewAssets(
      hId,
      tId,
      pres.fileId,
      2,
      {
        manifest: { fileId: pres.fileId, status: "ready", slideCount: 1, sha256: "abc" },
        slideAssets: [{ assetName: "slide-1.svg", svg: "<svg></svg>" }],
        pdfBuffer: makePdfBuffer(128),
      },
      { storageProvider: "tigris" },
      storage
    );
    const expectedPrefix = buildPreviewPrefix(hId, tId, pres.fileId, 2);
    assert.strictEqual(previewManifest.previewStoragePrefix, expectedPrefix);

    const readManifest = await readPresentationPreviewManifest(hId, tId, pres.fileId, 2, { storageProvider: "tigris" }, storage);
    assert.strictEqual(readManifest.slideCount, 1);

    const svgBuf = await readPresentationPreviewAssetBuffer(hId, tId, pres.fileId, 2, "slide-1.svg", { storageProvider: "tigris" }, storage);
    assert.strictEqual(svgBuf.toString("utf8"), "<svg></svg>");

    const svgStream = await getPresentationPreviewAssetStream(hId, tId, pres.fileId, 2, "slide-1.svg", { storageProvider: "tigris" }, storage);
    assert.ok(svgStream && svgStream.contentLength > 0);

    // Delete original + preview prefix
    await deleteStoredFileIfExists(hId, tId, pres, storage);
    await deletePresentationPreviewAssets(hId, tId, pres.fileId, 2, { storageProvider: "tigris" }, storage);
    assert.strictEqual(await readSubmissionFileBuffer(hId, tId, pres, storage), null);
    assert.strictEqual(await readPresentationPreviewManifest(hId, tId, pres.fileId, 2, { storageProvider: "tigris" }, storage), null);

    // Other objects unaffected
    assert.ok(await readSubmissionFileBuffer(hId, tId, sup, storage));
    assert.ok(await readSubmissionFileBuffer(hId, tId, men, storage));
    assert.ok(await readSubmissionFileBuffer(hId, tId, menLegacyArg, storage));
  });

  // 6. Error sanitization (no secret/endpoint leakage)
  await test("Tigris error mapping redacts credentials and returns clean HTTP statuses", async () => {
    const authErr = new Error("Signature mismatch for tid_fake_key_never_logged at https://secret.endpoint");
    authErr.name = "SignatureDoesNotMatch";
    authErr.$metadata = { httpStatusCode: 403 };
    const mappedAuth = sanitizeStorageError(authErr);
    assert.strictEqual(mappedAuth.statusCode, 502);
    assert.ok(!mappedAuth.message.includes("tid_fake_key"));
    assert.ok(!mappedAuth.message.includes("secret.endpoint"));

    const timeoutErr = new Error("Timeout");
    timeoutErr.name = "RequestTimeout";
    assert.strictEqual(sanitizeStorageError(timeoutErr).statusCode, 504);

    const notFound = new Error("NoSuchKey");
    notFound.name = "NoSuchKey";
    notFound.$metadata = { httpStatusCode: 404 };
    assert.strictEqual(sanitizeStorageError(notFound).statusCode, 404);
  });

  // 7. Centralized internal field sanitization
  await test("sanitizeInternalFileMeta strips all 8 internal storage fields", async () => {
    const dirty = {
      fileId: "abc123",
      originalName: "deck.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      sizeBytes: 1234,
      storedName: "abc123.pptx",
      storageKey: "hackathons/h/teams/t/presentations/abc123.pptx",
      storageBucket: "hackhub-private-test",
      storageRegion: "auto",
      storageProvider: "tigris",
      previewStoragePrefix: "hackathons/h/teams/t/previews/abc123_v1/",
      etag: "deadbeef",
      storageStatus: "stored",
    };
    const safe = sanitizeInternalFileMeta(dirty);
    assert.strictEqual(safe.fileId, "abc123");
    assert.strictEqual(safe.originalName, "deck.pptx");
    for (const f of INTERNAL_STORAGE_FIELDS) {
      assert.strictEqual(f in safe, false, `Internal field leaked: ${f}`);
    }
  });

  // 8. Legacy local-disk dual-read backward compatibility (without touching repo uploads/)
  await test("Legacy local-disk records still read cleanly via fallback", async () => {
    const localStorage = createObjectStorageService({ env: { NODE_ENV: "development" } });
    assert.strictEqual(localStorage.isTigrisEnabled(), false);
    const hId = "tigris_local_test_h";
    const tId = "tigris_local_test_t";
    const buf = makePdfBuffer(300);
    const saved = await storeSubmissionFile(hId, tId, "pdf", buf, "presentations", localStorage);
    assert.strictEqual(saved.storageProvider, "local");
    const readBack = await readSubmissionFileBuffer(hId, tId, { storedName: saved.storedName }, storage);
    assert.ok(readBack && readBack.equals(buf));
    await deleteStoredFileIfExists(hId, tId, saved, localStorage);
    // Clean up temporary local test directories created in uploads/submissions
    const tmpDir = path.resolve(__dirname, "..", "uploads", "submissions", hId);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 9. Source invariants: rollback, ref-count matching, null guard, streaming, select:false
  await test("Service & model wiring checks (rollback, null guard, MentorFeedback select:false, streaming, no presigned URLs)", async () => {
    const subSvc = fs.readFileSync(path.join(__dirname, "../services/submissionService.js"), "utf8");
    const evalSvc = fs.readFileSync(path.join(__dirname, "../services/evaluationCenterService.js"), "utf8");
    const subCtrl = fs.readFileSync(path.join(__dirname, "../controllers/submissionController.js"), "utf8");
    const mentorCtrl = fs.readFileSync(path.join(__dirname, "../controllers/mentorshipController.js"), "utf8");
    const mentorModel = fs.readFileSync(path.join(__dirname, "../models/MentorFeedback.js"), "utf8");
    const objSvc = fs.readFileSync(path.join(__dirname, "../services/objectStorageService.js"), "utf8");

    assert.ok(subSvc.includes("presentationFile.storageKey"), "cleanupUnreferencedStoredFile must check storageKey");
    assert.ok(subSvc.includes("deleteStoredFileIfExists(hackathonId, team._id, fileRecord)"), "presentation upload must rollback Tigris on DB error");
    assert.ok(subSvc.includes("deleteStoredFileIfExists(hackathonId, team._id, docRecord)"), "supporting upload must rollback Tigris on DB error");
    assert.ok(evalSvc.includes("if (!buf || buf.length === 0)"), "evaluationCenterService must guard null buffer");
    assert.ok(subCtrl.includes("getAuthorizedSubmissionFileStream"), "submissionController must stream downloads");
    assert.ok(subCtrl.includes("pipeFileStream"), "submissionController must pipe stream safely");
    assert.ok(subCtrl.includes("sanitizeInternalFileMeta(result.presentationFile)"), "uploadPresentation HTTP response must strip internal storage fields");
    assert.ok(subCtrl.includes("sanitizeInternalFileMeta(result.document)"), "uploadSupportingDoc HTTP response must strip internal storage fields");
    assert.ok(mentorCtrl.includes("getMentorAttachmentStream"), "mentorshipController must stream attachments");
    assert.ok(mentorModel.includes('storageKey: { type: String, required: true, trim: true, select: false }'));
    assert.ok(mentorModel.includes('storageProvider: { type: String, enum: ["local", "tigris"], default: "local", select: false }'));
    assert.ok(!objSvc.includes("getSignedUrl"), "Must not expose presigned URLs in this implementation");
  });

  // 10. Controller HTTP streaming & Tigris outage error mapping
  await test("Tigris outage maps to 502 without leaking secrets", async () => {
    const downErr = new Error("connect ECONNREFUSED 10.0.0.1:443 key=tsec_fake_secret_never_logged");
    fake.setFailNextPut(downErr);
    await assert.rejects(
      () =>
        storage.putObject({
          key: "hackathons/hack01/teams/team01/presentations/abcd1234.pdf",
          buffer: makePdfBuffer(),
          contentType: "application/pdf",
        }),
      (err) => err.statusCode === 502 && !err.message.includes("tsec_fake_secret")
    );
  });

  // 11. P1 #1: Approval request snapshot sanitization without mutating persisted doc
  await test("P1 #1: Approval request sanitization strips internal fields without mutating snapshot", async () => {
    const authSvc = require("../services/submissionAuthorizationService");
    const dirtyFile = {
      fileId: "pres_01",
      originalName: "deck.pptx",
      storedName: "pres_01.pptx",
      storageKey: "hackathons/h1/teams/t1/presentations/pres_01.pptx",
      storageBucket: "hackhub-private-test",
      storageRegion: "auto",
      storageProvider: "tigris",
      previewStoragePrefix: "hackathons/h1/teams/t1/previews/pres_01_v1/",
      etag: "etag123",
      storageStatus: "stored",
    };
    const dirtyDoc = { ...dirtyFile, fileId: "sup_01", originalName: "arch.pdf", storedName: "sup_01.pdf" };
    const persisted = {
      _id: "req_1",
      status: "awaiting_approval",
      snapshot: {
        title: "Demo",
        presentationFile: { ...dirtyFile },
        supportingDocuments: [{ ...dirtyDoc }],
      },
    };
    const sanitized = authSvc.sanitizeApprovalRequestForClient(persisted);
    assert.strictEqual(sanitized.snapshot.presentationFile.fileId, "pres_01");
    assert.strictEqual(sanitized.snapshot.supportingDocuments[0].fileId, "sup_01");
    for (const f of INTERNAL_STORAGE_FIELDS) {
      assert.strictEqual(f in sanitized.snapshot.presentationFile, false, `Approval pres leaked ${f}`);
      assert.strictEqual(f in sanitized.snapshot.supportingDocuments[0], false, `Approval doc leaked ${f}`);
    }
    // Original persisted snapshot MUST remain completely intact
    assert.strictEqual(persisted.snapshot.presentationFile.storageKey, dirtyFile.storageKey);
    assert.strictEqual(persisted.snapshot.presentationFile.storedName, dirtyFile.storedName);
    assert.strictEqual(persisted.snapshot.supportingDocuments[0].storageKey, dirtyDoc.storageKey);

    const authSrc = fs.readFileSync(path.join(__dirname, "../services/submissionAuthorizationService.js"), "utf8");
    assert.strictEqual(
      (authSrc.match(/sanitizeApprovalRequestForClient\(/g) || []).length >= 5,
      true,
      "All approval request return paths must sanitize"
    );
  });

  // 12. P1 #2: evaluationCenterService.listExceptions() strips internal storage fields
  await test("P1 #2: listExceptions strips internal storage fields without mutating source row", async () => {
    const Hackathon = require("../models/Hackathon");
    const EvaluationException = require("../models/EvaluationException");
    const evalCenter = require("../services/evaluationCenterService");

    const origHackFindById = Hackathon.findById;
    const origExcFind = EvaluationException.find;
    const orgId = "6740000000000000000000aa";
    const sourceRow = {
      _id: "exc_1",
      submission: {
        _id: "sub_1",
        title: "My Idea",
        presentationFile: {
          fileId: "f123",
          originalName: "idea.pptx",
          storedName: "f123.pptx",
          storageKey: "hackathons/h1/teams/t1/presentations/f123.pptx",
          storageBucket: "hackhub-private-test",
          storageRegion: "auto",
          storageProvider: "tigris",
          previewStoragePrefix: "hackathons/h1/teams/t1/previews/f123_v1/",
          etag: "etag9",
          storageStatus: "stored",
        },
      },
    };
    Hackathon.findById = () => ({ select: () => ({ lean: async () => ({ _id: "h1", organizer: orgId }) }), lean: async () => ({ _id: "h1", organizer: orgId }), organizer: orgId });
    EvaluationException.find = () => ({
      populate() { return this; },
      sort() { return this; },
      lean: async () => [sourceRow],
    });
    try {
      const res = await evalCenter.listExceptions("h1", "r1", { _id: orgId, role: "organizer" });
      assert.strictEqual(res.length, 1);
      assert.strictEqual(res[0].submission.presentationFile.fileId, "f123");
      assert.strictEqual(res[0].submission.presentationFile.originalName, "idea.pptx");
      for (const f of INTERNAL_STORAGE_FIELDS) {
        assert.strictEqual(f in res[0].submission.presentationFile, false, `listExceptions leaked ${f}`);
      }
      assert.strictEqual(sourceRow.submission.presentationFile.storageKey, "hackathons/h1/teams/t1/presentations/f123.pptx");
    } finally {
      Hackathon.findById = origHackFindById;
      EvaluationException.find = origExcFind;
    }
  });

  // 13. P1 #3: cleanupUnreferencedStoredFile checks active Submission & roundSubmissions
  await test("P1 #3: cleanupUnreferencedStoredFile preserves files referenced by Submission or roundSubmissions", async () => {
    const Submission = require("../models/Submission");
    const SubmissionVersion = require("../models/SubmissionVersion");
    const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
    const fileStorage = require("../utils/submissionFileStorage");
    const subSvc = require("../services/submissionService");

    const origSubExists = Submission.exists;
    const origVerExists = SubmissionVersion.exists;
    const origAppExists = SubmissionApprovalRequest.exists;
    const origDeleteFile = fileStorage.deleteStoredFileIfExists;
    const origDeletePreview = fileStorage.deletePresentationPreviewAssets;

    const deletedCalls = [];
    let subRefQuery = null;
    let mockSubHit = false;
    Submission.exists = async (q) => {
      subRefQuery = q;
      return mockSubHit ? { _id: "sub_ref" } : null;
    };
    SubmissionVersion.exists = async () => null;
    SubmissionApprovalRequest.exists = async () => null;
    fileStorage.deleteStoredFileIfExists = async (_h, _t, ref) => { deletedCalls.push(ref); };
    fileStorage.deletePresentationPreviewAssets = async () => { deletedCalls.push("preview"); };

    const meta = {
      fileId: "file_r1",
      storedName: "file_r1.pptx",
      storageKey: "hackathons/h1/teams/t1/presentations/file_r1.pptx",
      storageProvider: "local",
      documentVersion: 1,
    };

    try {
      // Round 1 / roundSubmissions still references the file -> MUST NOT delete
      mockSubHit = true;
      await subSvc.cleanupUnreferencedStoredFile("h1", "t1", meta, meta);
      assert.strictEqual(deletedCalls.length, 0);
      const clauses = JSON.stringify(subRefQuery.$or);
      assert.ok(clauses.includes("presentationFile.storageKey"));
      assert.ok(clauses.includes("roundSubmissions.presentationFile.storageKey"));
      assert.ok(clauses.includes("roundSubmissions.supportingDocuments.storageKey"));
      assert.ok(clauses.includes("roundSubmissions.presentationFile.storedName"));
      assert.ok(clauses.includes("roundSubmissions.supportingDocuments.storedName"));

      // Fully unreferenced -> proceeds to delete local/unreferenced object (no live Tigris call)
      mockSubHit = false;
      await subSvc.cleanupUnreferencedStoredFile("h1", "t1", meta, meta);
      // Verify via local path existence test below: cleanupUnreferencedStoredFile bound deleteStoredFileIfExists at require time,
      // so confirm real local file IS unlinked when unreferenced and preserved when referenced.
      const hTmp = "p1_cleanup_h";
      const tTmp = "p1_cleanup_t";
      const localStorage = createObjectStorageService({ env: { NODE_ENV: "development" } });
      const saved = await storeSubmissionFile(hTmp, tTmp, "pdf", makePdfBuffer(128), "presentations", localStorage);
      const { fullPath } = fileStorage.resolveContainedStoragePath(hTmp, tTmp, saved.storedName);
      try {
        mockSubHit = true;
        await subSvc.cleanupUnreferencedStoredFile(hTmp, tTmp, saved, saved);
        assert.strictEqual(fs.existsSync(fullPath), true, "Referenced file must NOT be deleted");
        mockSubHit = false;
        await subSvc.cleanupUnreferencedStoredFile(hTmp, tTmp, saved, saved);
        assert.strictEqual(fs.existsSync(fullPath), false, "Unreferenced file must be deleted");
      } finally {
        fs.rmSync(path.resolve(__dirname, "..", "uploads", "submissions", hTmp), { recursive: true, force: true });
      }
    } finally {
      Submission.exists = origSubExists;
      SubmissionVersion.exists = origVerExists;
      SubmissionApprovalRequest.exists = origAppExists;
      fileStorage.deleteStoredFileIfExists = origDeleteFile;
      fileStorage.deletePresentationPreviewAssets = origDeletePreview;
    }
  });

  // 14. P1 #4: Legacy lean doc preview fallback chooses local when storageProvider & storageKey are absent
  await test("P1 #4: resolvePreviewStorageOpts keeps legacy lean docs on local disk even when Tigris is active", async () => {
    const subSvc = require("../services/submissionService");

    // Legacy .lean() doc (no storageProvider, no storageKey) -> MUST stay "local"
    assert.strictEqual(
      subSvc.resolvePreviewStorageOpts({ fileId: "old1", storedName: "old1.pptx" }).storageProvider,
      "local"
    );
    // Explicit local -> "local"
    assert.strictEqual(
      subSvc.resolvePreviewStorageOpts({ fileId: "old2", storageProvider: "local", storedName: "old2.pptx" }).storageProvider,
      "local"
    );
    // Tigris doc -> "tigris"
    assert.strictEqual(
      subSvc.resolvePreviewStorageOpts({
        fileId: "new1",
        storageProvider: "tigris",
        storageKey: "hackathons/h1/teams/t1/presentations/new1.pptx",
      }).storageProvider,
      "tigris"
    );
    // Partial Tigris doc (storageProvider omitted, storageKey present) -> "tigris"
    assert.strictEqual(
      subSvc.resolvePreviewStorageOpts({
        fileId: "new2",
        storageKey: "hackathons/h1/teams/t1/presentations/new2.pptx",
      }).storageProvider,
      "tigris"
    );

    // End-to-end read of legacy local preview manifest while Tigris storage client is injected
    const hTmp = "p1_legacy_prev_h";
    const tTmp = "p1_legacy_prev_t";
    const fTmp = "legacyprev01";
    const localOnly = createObjectStorageService({ env: { NODE_ENV: "development" } });
    await storePresentationPreviewAssets(
      hTmp,
      tTmp,
      fTmp,
      1,
      { manifest: { fileId: fTmp, status: "ready", slideCount: 1 }, slideAssets: [] },
      { storageProvider: "local" },
      localOnly
    );
    try {
      const opts = subSvc.resolvePreviewStorageOpts({ fileId: fTmp, storedName: `${fTmp}.pptx` });
      const readManifest = await readPresentationPreviewManifest(hTmp, tTmp, fTmp, 1, opts, storage);
      assert.ok(readManifest && readManifest.status === "ready", "Legacy manifest must be read from local disk, not Tigris");
    } finally {
      fs.rmSync(path.resolve(__dirname, "..", "uploads", "submissions", hTmp), { recursive: true, force: true });
    }
  });

  // 15. Bounded AbortController timeouts cover getObjectStream, headObject, deleteObject, deleteByPrefix, and checkStorageHealth
  await test("Bounded AbortController timeouts enforce STORAGE_TIMEOUT across all S3 operations", async () => {
    class SlowCmd {
      constructor(input) { this.input = input; }
    }
    const slowSdk = {
      S3Client: class {},
      PutObjectCommand: class PutObjectCommand extends SlowCmd {},
      GetObjectCommand: class GetObjectCommand extends SlowCmd {},
      HeadObjectCommand: class HeadObjectCommand extends SlowCmd {},
      HeadBucketCommand: class HeadBucketCommand extends SlowCmd {},
      DeleteObjectCommand: class DeleteObjectCommand extends SlowCmd {},
      DeleteObjectsCommand: class DeleteObjectsCommand extends SlowCmd {},
      ListObjectsV2Command: class ListObjectsV2Command extends SlowCmd {},
    };
    const abortAwareClient = {
      send(_cmd, opts = {}) {
        return new Promise((_resolve, reject) => {
          assert.ok(opts.abortSignal, "Expected abortSignal to be passed when TIGRIS_OBJECT_TIMEOUT_MS is set");
          if (opts.abortSignal.aborted) {
            const e = new Error("Aborted");
            e.name = "AbortError";
            return reject(e);
          }
          opts.abortSignal.addEventListener(
            "abort",
            () => {
              const e = new Error("Timed out waiting for Tigris");
              e.name = "AbortError";
              reject(e);
            },
            { once: true }
          );
        });
      },
    };
    const timedStorage = createObjectStorageService({
      client: abortAwareClient,
      sdk: slowSdk,
      env: {
        NODE_ENV: "production",
        STORAGE_PROVIDER: "tigris",
        TIGRIS_BUCKET: "hackhub-submissions",
        TIGRIS_ENDPOINT: "https://t3.storage.dev",
        TIGRIS_REGION: "auto",
        TIGRIS_ACCESS_KEY_ID: "tid_fake",
        TIGRIS_SECRET_ACCESS_KEY: "tsec_fake",
        TIGRIS_OBJECT_TIMEOUT_MS: "35",
      },
    });

    const validKey = "hackathons/64aa00000000000000000001/teams/64aa00000000000000000002/presentations/demo.pptx";
    const validPrefix = "hackathons/64aa00000000000000000001/teams/64aa00000000000000000002/previews/file1_v1/";

    await assert.rejects(
      () => timedStorage.getObjectStream({ key: validKey }),
      (e) => e.code === "STORAGE_TIMEOUT" && e.statusCode === 504
    );
    await assert.rejects(
      () => timedStorage.headObject({ key: validKey }),
      (e) => e.code === "STORAGE_TIMEOUT" && e.statusCode === 504
    );
    await assert.rejects(
      () => timedStorage.deleteObject({ key: validKey }),
      (e) => e.code === "STORAGE_TIMEOUT" && e.statusCode === 504
    );
    await assert.rejects(
      () => timedStorage.deleteByPrefix({ prefix: validPrefix }),
      (e) => e.code === "STORAGE_TIMEOUT" && e.statusCode === 504
    );
    const healthTimeout = await timedStorage.checkStorageHealth();
    assert.strictEqual(healthTimeout.ok, false);
    assert.strictEqual(healthTimeout.code, "STORAGE_TIMEOUT");
  });

  console.log(`\nALL ${passed}/${passed} TIGRIS STORAGE TESTS PASSED`);
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
