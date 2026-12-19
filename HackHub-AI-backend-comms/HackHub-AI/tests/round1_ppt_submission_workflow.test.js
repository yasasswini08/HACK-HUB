// =========================================================================
// HACKHUB — ROUND 1 PPT/PDF-FIRST SUBMISSION & AUTHORIZATION TEST SUITE
// =========================================================================
// Exercises file signature validation, multipart parsing, PPTX/PDF extraction,
// path traversal containment, contentHash invalidation, readiness calculation,
// scoped Team Leader delegation, approval lifecycle, revocation, deadline
// enforcement, and concurrent submission locking without needing live MongoDB.
// =========================================================================

const assert = require("assert");
const zlib = require("zlib");
const path = require("path");

const {
  detectFileSignature,
  validatePresentationUpload,
  validateSupportingUpload,
  sanitizeDisplayFilename,
  resolveContainedStoragePath,
} = require("../utils/submissionFileStorage");
const { processPresentationDocument } = require("../utils/documentProcessor");
const { parseMultipartBuffer } = require("../middleware/uploadMiddleware");
const {
  computeSubmissionContentHash,
  computeRound1Readiness,
  grantDelegatedAccess,
  revokeDelegatedAccess,
  createApprovalRequest,
  reviewApprovalRequest,
  resolveActorPermission,
  getSubmissionAuditTrail,
} = require("../services/submissionAuthorizationService");
const submissionService = require("../services/submissionService");
const { evaluateSubmissionAvailability } = submissionService;

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const Notification = require("../models/Notification");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

// Helper: build a minimal valid ZIP / PPTX buffer containing [Content_Types].xml, slide1.xml, notesSlide1.xml
function buildMinimalPptxBuffer() {
  const slideXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<p:sld><p:cSld><p:spTree><p:sp><p:txBody>" +
    "<a:p><a:r><a:t>EcoGrid Smart Energy</a:t></a:r></a:p>" +
    "<a:p><a:r><a:t>Proposed AI Microgrid Optimizer</a:t></a:r></a:p>" +
    "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>";

  const notesXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<p:notes><p:cSld><p:spTree><p:sp><p:txBody>" +
    "<a:p><a:r><a:t>Speaker note: reduces grid curtailment by 24 percent.</a:t></a:r></a:p>" +
    "</p:txBody></p:sp></p:spTree></p:cSld></p:notes>";

  const entries = [
    { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>", "utf8") },
    { name: "ppt/slides/slide1.xml", data: Buffer.from(slideXml, "utf8") },
    { name: "ppt/notesSlides/notesSlide1.xml", data: Buffer.from(notesXml, "utf8") },
  ];

  const chunks = [];
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const comp = zlib.deflateRawSync(e.data);
    const hdr = Buffer.alloc(30);
    hdr.writeUInt32LE(0x04034b50, 0); // PK\x03\x04
    hdr.writeUInt16LE(20, 4);
    hdr.writeUInt16LE(0, 6);
    hdr.writeUInt16LE(8, 8); // deflate
    hdr.writeUInt32LE(comp.length, 18);
    hdr.writeUInt32LE(e.data.length, 22);
    hdr.writeUInt16LE(nameBuf.length, 26);
    hdr.writeUInt16LE(0, 28);
    chunks.push(hdr, nameBuf, comp);
  }
  return Buffer.concat(chunks);
}

function buildMinimalPdfBuffer(text = "HackHub Round 1 Idea Deck Content") {
  const streamBody = Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, "latin1");
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Length ", "latin1"),
    Buffer.from(String(streamBody.length), "latin1"),
    Buffer.from(" >>\nstream\n", "latin1"),
    streamBody,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
}

async function main() {
  console.log("\n=========================================================================");
  console.log("  HACKHUB ROUND 1 IDEA SUBMISSION, UPLOAD & AUTHORIZATION TESTS");
  console.log("=========================================================================\n");

  await runTest("1. Magic-byte detection accepts authentic PDF, PPTX, OLE2 PPT, PNG", () => {
    const pdfBuf = buildMinimalPdfBuffer();
    const pptxBuf = buildMinimalPptxBuffer();
    const pptBuf = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const genericZipBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]);

    assert.strictEqual(detectFileSignature(pdfBuf), "pdf");
    assert.strictEqual(detectFileSignature(pptxBuf), "pptx");
    assert.strictEqual(detectFileSignature(pptBuf), "ppt");
    assert.strictEqual(detectFileSignature(pngBuf), "png");
    assert.strictEqual(detectFileSignature(genericZipBuf), "zip");
  });

  await runTest("2. Spoofed, disallowed, and oversized files are rejected server-side", () => {
    const pdfBuf = buildMinimalPdfBuffer();
    // PDF disguised as .pptx
    const spoofed = validatePresentationUpload({
      originalname: "fake.pptx",
      buffer: pdfBuf,
      mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    assert.strictEqual(spoofed.valid, false);
    assert(spoofed.message.includes("does not match actual file content"));

    // Plain script disguised as .pdf
    const script = validatePresentationUpload({
      originalname: "malicious.pdf",
      buffer: Buffer.from("<script>alert(1)</script>"),
      mimetype: "application/pdf",
    });
    assert.strictEqual(script.valid, false);

    // Format disallowed by hackathon configuration
    const pdfRejectedWhenDisabled = validatePresentationUpload(
      { originalname: "deck.pdf", buffer: pdfBuf, mimetype: "application/pdf" },
      { allowedFileTypes: ["pptx"], maxFileSizeMb: 25 }
    );
    assert.strictEqual(pdfRejectedWhenDisabled.valid, false);

    // Oversized file blocked
    const big = validatePresentationUpload(
      { originalname: "huge.pdf", buffer: Buffer.concat([pdfBuf, Buffer.alloc(2 * 1024 * 1024)]), mimetype: "application/pdf" },
      { allowedFileTypes: ["pdf"], maxFileSizeMb: 1 }
    );
    assert.strictEqual(big.valid, false);
    assert.strictEqual(big.statusCode, 413);

    // Valid supporting diagram accepted
    const pngSup = validateSupportingUpload({
      originalname: "arch.png",
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]),
      mimetype: "image/png",
    });
    assert.strictEqual(pngSup.valid, true);
    assert.strictEqual(pngSup.fileType, "png");
  });

  await runTest("3. Document processor extracts PPTX slides + speaker notes and PDF text without auto-rejecting scanned/encrypted PDFs", async () => {
    const pptxBuf = buildMinimalPptxBuffer();
    const pptxExt = await processPresentationDocument("pptx", pptxBuf);
    assert.strictEqual(pptxExt.status, "completed");
    assert.strictEqual(pptxExt.pageCount, 1);
    assert.strictEqual(pptxExt.notesIncluded, true);
    assert(pptxExt.extractedText.includes("EcoGrid Smart Energy"));
    assert(pptxExt.extractedText.includes("curtailment by 24 percent"));

    const pdfExt = await processPresentationDocument("pdf", buildMinimalPdfBuffer("Solar Microgrid Optimization"));
    assert.strictEqual(pdfExt.status, "completed");
    assert(pdfExt.extractedText.includes("Solar Microgrid Optimization"));

    // Encrypted PDF warns gracefully without crashing or auto-rejecting upload
    const encPdf = await processPresentationDocument(
      "pdf",
      Buffer.from("%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF", "latin1")
    );
    assert.strictEqual(encPdf.status, "failed");
    assert(encPdf.warnings.length > 0);
  });

  await runTest("4. Multipart parser preserves exact binary bytes alongside form fields", () => {
    const boundary = "----HackHubBoundary123";
    const pdfBuf = buildMinimalPdfBuffer("Multipart Check");
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="roundNumber"\r\n\r\n1\r\n`, "utf8"),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="idea.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
        "utf8"
      ),
      pdfBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
    ]);
    const parsed = parseMultipartBuffer(payload, boundary);
    assert.strictEqual(parsed.fields.roundNumber, "1");
    assert.strictEqual(parsed.files.length, 1);
    assert.strictEqual(parsed.files[0].originalname, "idea.pdf");
    assert.strictEqual(Buffer.compare(parsed.files[0].buffer, pdfBuf), 0);
  });

  await runTest("5. Storage path containment blocks traversal & sanitizes display names", () => {
    assert.strictEqual(sanitizeDisplayFilename("../../etc/passwd?bad*.pptx"), "passwd_bad_.pptx");
    assert.throws(() => resolveContainedStoragePath("../evil", "team1", "abc.pdf"));
    assert.throws(() => resolveContainedStoragePath("hack1234", "team1234", "../secret.pdf"));
    const safe = resolveContainedStoragePath("65f1a2b3c4d5e6f7a8b9c0d1", "65f1a2b3c4d5e6f7a8b9c0d2", "abc123.pdf");
    assert(safe.fullPath.endsWith(path.join("65f1a2b3c4d5e6f7a8b9c0d1", "65f1a2b3c4d5e6f7a8b9c0d2", "abc123.pdf")));
  });

  await runTest("6. Content hash invalidation sensitivity & Round 1 readiness states", () => {
    const baseHash = computeSubmissionContentHash({
      title: "Project Alpha",
      description: "Optional context",
      presentationFile: { fileId: "f1", sha256: "hash1" },
    });
    const modifiedTitleHash = computeSubmissionContentHash({
      title: "Project Alpha v2",
      description: "Optional context",
      presentationFile: { fileId: "f1", sha256: "hash1" },
    });
    const replacedFileHash = computeSubmissionContentHash({
      title: "Project Alpha",
      description: "Optional context",
      presentationFile: { fileId: "f2", sha256: "hash2" },
    });
    assert.notStrictEqual(baseHash, modifiedTitleHash);
    assert.notStrictEqual(baseHash, replacedFileHash);

    const delegatedPendingReadiness = computeRound1Readiness({
      hackathon: { submissionConfig: { maxTitleLength: 120 } },
      team: { teamName: "Team A", members: ["u1", "u2"] },
      submission: {
        title: "Project Alpha",
        presentationFile: {
          fileId: "f1",
          originalName: "deck.pptx",
          fileType: "pptx",
          extraction: { status: "completed", pageCount: 8 },
        },
        roundSubmissions: [
          {
            roundNumber: 1,
            title: "Project Alpha",
            presentationFile: {
              fileId: "f1",
              originalName: "deck.pptx",
              fileType: "pptx",
              extraction: { status: "completed", pageCount: 8 },
            },
          },
        ],
      },
      actorPermission: { isLeader: false, isDelegated: true, leaderName: "Alice" },
      latestApprovalRequest: { status: "awaiting_approval", submissionVersion: 2 },
    });
    assert.strictEqual(delegatedPendingReadiness.isReady, false);
    const approvalItem = delegatedPendingReadiness.items.find((i) => i.key === "leader_approval");
    assert.strictEqual(approvalItem.status, "pending");
  });

  await runTest("7. Deadline enforcement cannot be bypassed after round closes", () => {
    const hack = { submissionStatus: "open", status: "ongoing" };
    const expiredRound = {
      roundNumber: 1,
      title: "Round 1 - Idea Submission",
      status: "active",
      submissionStatus: "open",
      startAt: new Date(Date.now() - 7200000),
      deadline: new Date(Date.now() - 60000),
    };
    const res = evaluateSubmissionAvailability(expiredRound, hack, new Date());
    assert.strictEqual(res.isOpen, false);
    assert.strictEqual(res.reason, "DEADLINE_PASSED");
  });

  // -------------------------------------------------------------------------
  // End-to-End Service & Security Tests (in-memory Mongoose model harness)
  // -------------------------------------------------------------------------
  await runTest("8. End-to-end Round 1 delegation, approval, invalidation, revocation, security & locking", async () => {
    const fsp = require("fs").promises;
    const hackId = "65f1a2b3c4d5e6f7a8b9c001";
    const teamId = "65f1a2b3c4d5e6f7a8b9c002";
    const otherTeamId = "65f1a2b3c4d5e6f7a8b9c009";
    const roundId = "65f1a2b3c4d5e6f7a8b9c003";
    const leaderId = "65f1a2b3c4d5e6f7a8b9c010";
    const delegatedId = "65f1a2b3c4d5e6f7a8b9c011";
    const regularId = "65f1a2b3c4d5e6f7a8b9c012";
    const outsiderId = "65f1a2b3c4d5e6f7a8b9c013";

    const store = {
      hackathon: {
        _id: hackId,
        title: "Test Hack",
        status: "ongoing",
        submissionStatus: "open",
        teamsFormed: true,
        currentReviewRound: roundId,
        submissionConfig: { maxTitleLength: 80, maxFileSizeMb: 10, allowedFileTypes: ["ppt", "pptx", "pdf"] },
        save: async () => store.hackathon,
      },
      round: {
        _id: roundId,
        hackathon: hackId,
        roundNumber: 1,
        title: "Round 1 - Initial Screening",
        status: "active",
        submissionStatus: "open",
        startAt: new Date(Date.now() - 3600000),
        deadline: new Date(Date.now() + 3600000),
        resubmissionPolicy: { allowResubmission: true, maxAttempts: 3 },
      },
      users: new Map([
        [leaderId, { _id: leaderId, name: "Leader User", email: "l@test.com", role: "student", githubVerified: true }],
        [delegatedId, { _id: delegatedId, name: "Delegated User", email: "d@test.com", role: "student", githubVerified: true }],
        [regularId, { _id: regularId, name: "Regular User", email: "r@test.com", role: "student", githubVerified: true }],
        [outsiderId, { _id: outsiderId, name: "Outsider User", email: "o@test.com", role: "student", githubVerified: true }],
      ]),
      teams: new Map([
        [
          teamId,
          {
            _id: teamId,
            hackathon: hackId,
            teamNumber: 1,
            teamName: "Alpha Builders",
            leader: { _id: leaderId, name: "Leader User", email: "l@test.com" },
            members: [
              { _id: leaderId, name: "Leader User", email: "l@test.com" },
              { _id: delegatedId, name: "Delegated User", email: "d@test.com" },
              { _id: regularId, name: "Regular User", email: "r@test.com" },
            ],
            status: "active",
            currentQualifiedRound: 1,
            roundStatus: [],
            save: async function () { return this; },
          },
        ],
        [
          otherTeamId,
          {
            _id: otherTeamId,
            hackathon: hackId,
            teamNumber: 2,
            teamName: "Other Squad",
            leader: { _id: outsiderId, name: "Outsider User", email: "o@test.com" },
            members: [{ _id: outsiderId, name: "Outsider User", email: "o@test.com" }],
            status: "active",
            currentQualifiedRound: 1,
            roundStatus: [],
          },
        ],
      ]),
      submissions: [],
      versions: [],
      delegations: [],
      approvals: [],
      audits: [],
      notifications: [],
    };

    const wrapDoc = (obj) => ({
      ...obj,
      toObject() {
        const clone = { ...this };
        delete clone.toObject;
        delete clone.save;
        return clone;
      },
      async save() { return this; },
    });

    const wrapChain = (val) => ({
      select() { return this; },
      populate() { return this; },
      sort() { return this; },
      limit() { return this; },
      lean() { return Promise.resolve(val); },
      then(resolve, reject) { return Promise.resolve(val).then(resolve, reject); },
      catch(reject) { return Promise.resolve(val).catch(reject); },
    });

    const backups = [
      [Hackathon, "findById", Hackathon.findById],
      [User, "findById", User.findById],
      [ReviewRound, "findOne", ReviewRound.findOne],
      [ReviewRound, "findById", ReviewRound.findById],
      [Registration, "findOne", Registration.findOne],
      [Team, "findById", Team.findById],
      [Team, "findOne", Team.findOne],
      [Submission, "findOne", Submission.findOne],
      [Submission, "create", Submission.create],
      [Submission, "findByIdAndUpdate", Submission.findByIdAndUpdate],
      [Submission, "findOneAndUpdate", Submission.findOneAndUpdate],
      [SubmissionVersion, "countDocuments", SubmissionVersion.countDocuments],
      [SubmissionVersion, "create", SubmissionVersion.create],
      [SubmissionVersion, "exists", SubmissionVersion.exists],
      [SubmissionDelegation, "findOne", SubmissionDelegation.findOne],
      [SubmissionDelegation, "findOneAndUpdate", SubmissionDelegation.findOneAndUpdate],
      [SubmissionApprovalRequest, "findOne", SubmissionApprovalRequest.findOne],
      [SubmissionApprovalRequest, "find", SubmissionApprovalRequest.find],
      [SubmissionApprovalRequest, "findById", SubmissionApprovalRequest.findById],
      [SubmissionApprovalRequest, "create", SubmissionApprovalRequest.create],
      [SubmissionApprovalRequest, "exists", SubmissionApprovalRequest.exists],
      [SubmissionApprovalRequest, "updateMany", SubmissionApprovalRequest.updateMany],
      [SubmissionAuditLog, "create", SubmissionAuditLog.create],
      [SubmissionAuditLog, "find", SubmissionAuditLog.find],
      [Notification, "create", Notification.create],
    ];

    // Patch models with lightweight deterministic in-memory stores
    Hackathon.findById = (id) => wrapChain(id === hackId ? store.hackathon : null);
    User.findById = (id) => wrapChain(store.users.get(String(id)) || null);
    ReviewRound.findOne = (q) => wrapChain(q?.roundNumber === 1 || q?._id === roundId || !q?.roundNumber ? store.round : null);
    ReviewRound.findById = (id) => wrapChain(id === roundId ? store.round : null);
    Registration.findOne = (q) => {
      const uid = String(q.student);
      const tId = uid === outsiderId ? otherTeamId : teamId;
      return wrapChain({ _id: `reg_${uid}`, student: uid, hackathon: hackId, status: "registered", team: { _id: tId } });
    };
    Team.findById = (id) => wrapChain(store.teams.get(String(id?._id || id)) || null);
    Team.findOne = (q) => {
      if (q?._id) return wrapChain(store.teams.get(String(q._id)) || null);
      const orClauses = q?.$or || [];
      const targetUser = orClauses.map((c) => c.members || c.leader || c.createdBy).find(Boolean);
      const teamHit = String(targetUser) === outsiderId ? store.teams.get(otherTeamId) : store.teams.get(teamId);
      return wrapChain(teamHit);
    };

    const matchSub = (sub, cond = {}) => {
      if (!sub) return false;
      if (cond._id && String(sub._id) !== String(cond._id)) return false;
      if (cond.hackathon && String(sub.hackathon) !== String(cond.hackathon)) return false;
      if (cond.team && String(sub.team) !== String(cond.team)) return false;
      if (cond.submissionLock?.$ne !== undefined && sub.submissionLock === cond.submissionLock.$ne) return false;
      return true;
    };

    Submission.findOne = (q) => wrapChain(store.submissions.find((s) => matchSub(s, q)) || null);
    Submission.create = async (doc) => {
      const created = wrapDoc({ _id: `sub_${store.submissions.length + 1}`, ...doc });
      store.submissions.push(created);
      return created;
    };
    Submission.findByIdAndUpdate = (id, update) => {
      const s = store.submissions.find((x) => x._id === id);
      if (!s) return wrapChain(null);
      if (update.$set) Object.assign(s, update.$set);
      if (update.$inc?.version) s.version = (s.version || 1) + update.$inc.version;
      return wrapChain(s);
    };
    Submission.findOneAndUpdate = (q, update) => {
      const s = store.submissions.find((x) => matchSub(x, q));
      if (!s) return wrapChain(null);
      if (update.$set) Object.assign(s, update.$set);
      return wrapChain(s);
    };

    SubmissionVersion.countDocuments = async () => store.versions.length;
    SubmissionVersion.create = async (doc) => {
      const v = wrapDoc({ _id: `ver_${store.versions.length + 1}`, ...doc });
      store.versions.push(v);
      return v;
    };
    SubmissionVersion.exists = async () => null;

    SubmissionDelegation.findOne = (q) =>
      wrapChain(
        store.delegations.find(
          (d) =>
            String(d.hackathon) === String(q.hackathon) &&
            String(d.team) === String(q.team) &&
            Number(d.roundNumber) === Number(q.roundNumber) &&
            String(d.member) === String(q.member) &&
            (!q.status || d.status === q.status)
        ) || null
      );
    SubmissionDelegation.findOneAndUpdate = async (q, update) => {
      let d = store.delegations.find(
        (x) =>
          String(x.hackathon) === String(q.hackathon) &&
          String(x.team) === String(q.team) &&
          Number(x.roundNumber) === Number(q.roundNumber) &&
          String(x.member) === String(q.member)
      );
      if (!d) {
        d = wrapDoc({ _id: `del_${store.delegations.length + 1}`, ...q, history: [] });
        store.delegations.push(d);
      }
      if (update.$set) Object.assign(d, update.$set);
      if (update.$push?.history) d.history.push(update.$push.history);
      return d;
    };

    const matchApproval = (r, q = {}) => {
      if (q._id && String(r._id) !== String(q._id)) return false;
      if (q.hackathon && String(r.hackathon) !== String(q.hackathon)) return false;
      if (q.team && String(r.team) !== String(q.team)) return false;
      if (q.roundNumber !== undefined && Number(r.roundNumber) !== Number(q.roundNumber)) return false;
      if (q.requestedBy && String(r.requestedBy) !== String(q.requestedBy)) return false;
      if (typeof q.status === "string" && r.status !== q.status) return false;
      if (q.status?.$in && !q.status.$in.includes(r.status)) return false;
      return true;
    };

    SubmissionApprovalRequest.findOne = (q) =>
      wrapChain([...store.approvals].reverse().find((r) => matchApproval(r, q)) || null);
    SubmissionApprovalRequest.find = (q) => wrapChain(store.approvals.filter((r) => matchApproval(r, q)));
    SubmissionApprovalRequest.findById = (id) => wrapChain(store.approvals.find((r) => r._id === id) || null);
    SubmissionApprovalRequest.create = async (doc) => {
      const r = wrapDoc({ _id: `req_${store.approvals.length + 1}`, ...doc, createdAt: new Date() });
      store.approvals.push(r);
      return r;
    };
    SubmissionApprovalRequest.exists = async () => null;
    SubmissionApprovalRequest.updateMany = async (q, update) => {
      for (const r of store.approvals) {
        if (matchApproval(r, q) && update.$set) Object.assign(r, update.$set);
      }
    };

    SubmissionAuditLog.create = async (doc) => {
      const a = { _id: `aud_${store.audits.length + 1}`, ...doc };
      store.audits.push(a);
      return a;
    };
    SubmissionAuditLog.find = (q) =>
      wrapChain(
        store.audits.filter(
          (a) => String(a.hackathonId) === String(q.hackathonId) && String(a.teamId) === String(q.teamId)
        )
      );
    Notification.create = async (doc) => {
      store.notifications.push(doc);
      return doc;
    };

    try {
      // A. Regular member cannot create draft or submit directly
      await assert.rejects(
        () => submissionService.createOrUpdateDraft(hackId, regularId, { title: "Hack", roundNumber: 1 }),
        (err) => err.statusCode === 403
      );

      // B. Regular member cannot grant submission access
      await assert.rejects(
        () => grantDelegatedAccess({ hackathonId: hackId, memberId: delegatedId, actorId: regularId, roundNumber: 1 }),
        (err) => err.statusCode === 403
      );

      // C. Team Leader grants delegated access to delegatedId (regularId stays unauthorized)
      await grantDelegatedAccess({ hackathonId: hackId, memberId: delegatedId, actorId: leaderId, roundNumber: 1 });
      const regPerm = await resolveActorPermission(hackId, store.teams.get(teamId), regularId, 1);
      assert.strictEqual(regPerm.canEditDraft, false);

      // D. Leader creates draft without file -> cannot submit Round 1 without PPT/PDF
      await submissionService.createOrUpdateDraft(hackId, leaderId, {
        title: "CleanGrid AI",
        description: "",
        roundNumber: 1,
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, leaderId, { roundNumber: 1 }),
        (err) => err.statusCode === 400 && /PPT, PPTX, or PDF/i.test(err.message)
      );

      // E. Delegated member uploads authentic PPTX presentation
      const pptxBuf = buildMinimalPptxBuffer();
      const uploadRes = await submissionService.uploadPresentationFile(
        hackId,
        delegatedId,
        {
          originalname: "cleangrid.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: pptxBuf,
        },
        { roundNumber: 1 }
      );
      assert(uploadRes.presentationFile.fileId);

      // F. Delegated member cannot submit BEFORE Team Leader approval
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403 && /approval is required/i.test(err.message)
      );

      // G. Delegated member requests approval, cannot approve own request
      const appReq = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      assert.strictEqual(appReq.status, "awaiting_approval");

      await assert.rejects(
        () =>
          reviewApprovalRequest({
            hackathonId: hackId,
            requestId: appReq._id,
            actorId: delegatedId,
            decision: "approve",
          }),
        (err) => err.statusCode === 403
      );

      // H. Rejecting without reason fails; rejecting with reason succeeds & blocks submit
      await assert.rejects(
        () =>
          reviewApprovalRequest({
            hackathonId: hackId,
            requestId: appReq._id,
            actorId: leaderId,
            decision: "reject",
            reason: "",
          }),
        (err) => err.statusCode === 400
      );
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: appReq._id,
        actorId: leaderId,
        decision: "reject",
        reason: "Add budget impact on slide 3",
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403
      );

      // I. New approval granted, then content edit INVALIDATES approval!
      const req2 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      const reviewed2 = await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req2._id,
        actorId: leaderId,
        decision: "approve",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      assert.strictEqual(reviewed2.status, "approved");

      // Edit title -> invalidates req2 in store (re-fetch instead of relying on stale object mutation)
      await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "CleanGrid AI Updated",
        roundNumber: 1,
      });
      const persistedReq2 = store.approvals.find((a) => String(a._id) === String(req2._id));
      assert.strictEqual(persistedReq2.status, "invalidated");
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403
      );

      // J. Re-request -> Approve -> Concurrent submit lock check -> Delegated member submits cleanly
      const req3 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req3._id,
        actorId: leaderId,
        decision: "approve",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });

      // Simulate concurrent in-flight lock
      store.submissions[0].submissionLock = true;
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 409
      );
      store.submissions[0].submissionLock = false;

      const finalSub = await submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 });
      assert.strictEqual(finalSub.status, "submitted");
      assert(finalSub.referenceId.startsWith("HH-R1-"));
      const persistedReq3 = store.approvals.find((a) => String(a._id) === String(req3._id));
      assert.strictEqual(persistedReq3.status, "submitted");

      // K. Duplicate unchanged submit rejected (409)
      await assert.rejects(
        () => submissionService.submitProject(hackId, leaderId, { roundNumber: 1 }),
        (err) => err.statusCode === 409
      );

      // L. Cross-team file download & audit access denied (403)
      await assert.rejects(
        () =>
          submissionService.getAuthorizedSubmissionFile(
            hackId,
            uploadRes.presentationFile.fileId,
            { _id: outsiderId, role: "student" }
          ),
        (err) => err.statusCode === 403
      );
      await assert.rejects(
        () => getSubmissionAuditTrail(hackId, teamId, { _id: outsiderId, role: "student" }),
        (err) => err.statusCode === 403
      );

      // M. Revoking delegation preserves history and removes write access
      await revokeDelegatedAccess({ hackathonId: hackId, memberId: delegatedId, actorId: leaderId, roundNumber: 1 });
      const postRevokePerm = await resolveActorPermission(hackId, store.teams.get(teamId), delegatedId, 1);
      assert.strictEqual(postRevokePerm.canEditDraft, false);
      assert.strictEqual(postRevokePerm.delegationStatus, "revoked");
      const leaderAudit = await getSubmissionAuditTrail(hackId, teamId, { _id: leaderId, role: "student" });
      assert(leaderAudit.some((e) => e.action === "SUBMISSION_ACCESS_REVOKED"));
      assert(leaderAudit.some((e) => e.action === "FINAL_SUBMISSION"));
    } finally {
      // Cleanup uploaded test files & restore Mongoose methods
      await fsp.rm(path.resolve(__dirname, "..", "uploads", "submissions", hackId), { recursive: true, force: true }).catch(() => {});
      for (const [obj, prop, orig] of backups) {
        obj[prop] = orig;
      }
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
