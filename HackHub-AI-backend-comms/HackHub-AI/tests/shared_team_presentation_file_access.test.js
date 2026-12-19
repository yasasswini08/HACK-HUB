// =========================================================================
// HACKHUB — SHARED TEAM PRESENTATION FILE ACCESS & VERSION SYNC TESTS
// =========================================================================
// Verifies all 10 scenarios:
//  1. Member A uploads PPTX -> original file & separate extraction preserved
//  2. Member B (same team, regular member) retrieves submission metadata cleanly
//  3. Member B downloads/previews authentic original PPTX bytes (not extracted text)
//  4. Both members see matching file metadata and current document version
//  5. Member A replaces presentation -> Member B sees new fileId & version
//  6. Extracted text remains intact separately for AI evaluation
//  7. Member C from another team is strictly blocked (403 Forbidden)
//  8. PDF upload works and serves exact original PDF bytes
//  9. File referenced in SubmissionApprovalRequest snapshot is authorized
// 10. Server storage key (`storedName`) is stripped from student submission JSON
// =========================================================================

const assert = require("assert");
const zlib = require("zlib");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const Notification = require("../models/Notification");

const submissionService = require("../services/submissionService");
const { deleteStoredFileIfExists } = require("../utils/submissionFileStorage");

const oid = () => new mongoose.Types.ObjectId().toString();

function buildMinimalPptxBuffer(slideText = "Team Alpha Original Deck") {
  const slideXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<p:sld><p:cSld><p:spTree><p:sp><p:txBody>" +
    `<a:p><a:r><a:t>${slideText}</a:t></a:r></a:p>` +
    "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>";
  const entries = [
    { name: "[Content_Types].xml", data: Buffer.from("<Types></Types>", "utf8") },
    { name: "ppt/slides/slide1.xml", data: Buffer.from(slideXml, "utf8") },
  ];
  const chunks = [];
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const comp = zlib.deflateRawSync(e.data);
    const hdr = Buffer.alloc(30);
    hdr.writeUInt32LE(0x04034b50, 0);
    hdr.writeUInt16LE(20, 4);
    hdr.writeUInt16LE(8, 8);
    hdr.writeUInt32LE(comp.length, 18);
    hdr.writeUInt32LE(e.data.length, 22);
    hdr.writeUInt16LE(nameBuf.length, 26);
    chunks.push(hdr, nameBuf, comp);
  }
  return Buffer.concat(chunks);
}

function buildMinimalPdfBuffer(text = "HackHub Authentic PDF Deck") {
  const streamBody = Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, "latin1");
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Length ", "latin1"),
    Buffer.from(String(streamBody.length), "latin1"),
    Buffer.from(" >>\nstream\n", "latin1"),
    streamBody,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
}

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(err);
    failed += 1;
  }
}

async function main() {
  console.log("Running Shared Team Presentation File Access & Version Sync Tests...\n");

  const backups = [];
  const stub = (obj, method, fn) => {
    backups.push([obj, method, obj[method]]);
    obj[method] = fn;
  };

  const hackId = oid();
  const roundId = oid();
  const teamAId = oid();
  const teamBId = oid();
  const memberAId = oid(); // Leader of Team A
  const memberBId = oid(); // Regular non-leader teammate of Team A
  const outsiderId = oid(); // Member of Team B
  const uploadedStoredFiles = [];

  const store = {
    hackathon: {
      _id: hackId,
      title: "Shared Deck Hack",
      status: "ongoing",
      lifecycleStage: "evaluation",
      teamsFormed: true,
      submissionStatus: "open",
      submissionConfig: { maxTitleLength: 120, maxFileSizeMb: 25, allowedFileTypes: ["ppt", "pptx", "pdf"] },
      async save() { return this; },
    },
    round: {
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      title: "Round 1",
      status: "active",
      submissionStatus: "open",
      startAt: new Date(Date.now() - 3600000),
      endAt: new Date(Date.now() + 7200000),
      deadline: new Date(Date.now() + 7200000),
      manualStartOverride: true,
      manualClosedOverride: false,
      resubmissionPolicy: { allowResubmission: true, maxAttempts: 3 },
    },
    users: new Map([
      [memberAId, { _id: memberAId, name: "Member A", email: "a@test.com", role: "student", githubVerified: true, githubUsername: "mema" }],
      [memberBId, { _id: memberBId, name: "Member B", email: "b@test.com", role: "student", githubVerified: true, githubUsername: "memb" }],
      [outsiderId, { _id: outsiderId, name: "Outsider C", email: "c@test.com", role: "student", githubVerified: true, githubUsername: "memc" }],
    ]),
    teams: new Map([
      [teamAId, {
        _id: teamAId,
        hackathon: hackId,
        teamNumber: 1,
        teamName: "Team A",
        leader: memberAId,
        createdBy: memberAId,
        members: [memberAId, memberBId],
        status: "active",
        isFinalized: true,
        currentQualifiedRound: 1,
        roundStatus: [],
      }],
      [teamBId, {
        _id: teamBId,
        hackathon: hackId,
        teamNumber: 2,
        teamName: "Team B",
        leader: outsiderId,
        createdBy: outsiderId,
        members: [outsiderId],
        status: "active",
        isFinalized: true,
        currentQualifiedRound: 1,
        roundStatus: [],
      }],
    ]),
    submissions: [],
    versions: [],
    approvals: [],
    audits: [],
  };

  const wrapDoc = (obj) => ({
    ...obj,
    toObject() {
      const c = { ...this };
      delete c.toObject;
      delete c.save;
      return c;
    },
    async save() { return this; },
  });

  const wrapChain = (fn) => {
    const q = {
      select() { return q; },
      populate() { return q; },
      sort() { return q; },
      limit() { return q; },
      lean() { return Promise.resolve(fn()); },
      then(res, rej) { return Promise.resolve(fn()).then(res, rej); },
      catch(rej) { return Promise.resolve(fn()).catch(rej); },
    };
    return q;
  };

  const containsFileId = (doc, fid) => {
    if (!doc || !fid) return false;
    if (doc.presentationFile?.fileId === fid) return true;
    if ((doc.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if (doc.snapshot?.presentationFile?.fileId === fid) return true;
    if ((doc.snapshot?.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if ((doc.roundSubmissions || []).some((rs) => rs.presentationFile?.fileId === fid || (rs.supportingDocuments || []).some((d) => d.fileId === fid))) return true;
    return false;
  };

  try {
    stub(Hackathon, "findById", (id) => wrapChain(() => (String(id) === hackId ? store.hackathon : null)));
    stub(User, "findById", (id) => wrapChain(() => store.users.get(String(id)) || null));
    stub(ReviewRound, "findOne", () => wrapChain(() => store.round));
    stub(ReviewRound, "findById", () => wrapChain(() => store.round));
    stub(Registration, "findOne", (q) => {
      const uid = String(q.student);
      const tId = uid === outsiderId ? teamBId : teamAId;
      return wrapChain(() => ({ _id: `reg_${uid}`, student: uid, hackathon: hackId, status: "registered", team: { _id: tId } }));
    });
    stub(Team, "findById", (id) => wrapChain(() => store.teams.get(String(id?._id || id)) || null));
    stub(Team, "findOne", (q) => {
      if (q?._id) return wrapChain(() => store.teams.get(String(q._id)) || null);
      const userClause = (q?.$or || []).map((c) => c.members || c.leader || c.createdBy).find(Boolean);
      const tId = String(userClause) === outsiderId ? teamBId : teamAId;
      return wrapChain(() => store.teams.get(tId));
    });

    stub(Submission, "findOne", (q) =>
      wrapChain(() => {
        if (q?.$or) {
          const fid = q.$or.map((c) => Object.values(c)[0]).find(Boolean);
          return store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && containsFileId(s, fid)) || null;
        }
        return store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && String(s.team) === String(q.team)) || null;
      })
    );
    stub(Submission, "findById", (id) => wrapChain(() => store.submissions.find((s) => String(s._id) === String(id)) || null));
    stub(Submission, "exists", async (q) => {
      const refs = (q?.$or || []).map((c) => Object.values(c)[0]).filter(Boolean);
      const hit = store.submissions.find((s) => {
        if (q.hackathon && String(s.hackathon) !== String(q.hackathon)) return false;
        if (q.team && String(s.team) !== String(q.team)) return false;
        const vals = [
          s.presentationFile?.storedName,
          s.presentationFile?.storageKey,
          ...(s.supportingDocuments || []).flatMap((d) => [d?.storedName, d?.storageKey]),
          ...(s.roundSubmissions || []).flatMap((rs) => [
            rs.presentationFile?.storedName,
            rs.presentationFile?.storageKey,
            ...(rs.supportingDocuments || []).flatMap((d) => [d?.storedName, d?.storageKey]),
          ]),
        ].filter(Boolean);
        return refs.some((r) => vals.includes(r));
      });
      return hit ? { _id: hit._id } : false;
    });
    stub(Submission, "create", async (doc) => {
      const created = wrapDoc({ _id: oid(), ...doc });
      if (created.presentationFile?.storedName) uploadedStoredFiles.push(created.presentationFile.storedName);
      store.submissions.push(created);
      return created;
    });
    stub(Submission, "findByIdAndUpdate", (id, update) =>
      wrapChain(() => {
        const s = store.submissions.find((x) => String(x._id) === String(id));
        if (!s) return null;
        if (update.$set) Object.assign(s, update.$set);
        if (update.$inc?.version) s.version = (s.version || 1) + update.$inc.version;
        if (s.presentationFile?.storedName) uploadedStoredFiles.push(s.presentationFile.storedName);
        return s;
      })
    );
    stub(SubmissionVersion, "findOne", (q) =>
      wrapChain(() => {
        const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
        return store.versions.find((v) => containsFileId(v, fid)) || null;
      })
    );
    stub(SubmissionVersion, "exists", async () => false);
    stub(SubmissionDelegation, "findOne", () => wrapChain(() => null));
    stub(SubmissionApprovalRequest, "findOne", (q) =>
      wrapChain(() => {
        const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
        if (fid) return store.approvals.find((a) => containsFileId(a, fid)) || null;
        return store.approvals[0] || null;
      })
    );
    stub(SubmissionApprovalRequest, "find", () => wrapChain(() => []));
    stub(SubmissionApprovalRequest, "exists", async () => false);
    stub(SubmissionAuditLog, "create", async (d) => store.audits.push(d));
    stub(Notification, "create", async (d) => d);

    let firstFileId = null;
    const pptxBuf1 = buildMinimalPptxBuffer("Team A Slide One Authentic Content");

    await runTest("1-4. Member A uploads PPTX -> Member B reads submission & downloads exact authentic binary bytes", async () => {
      const up = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "team-a-pitch.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: pptxBuf1,
        },
        { roundNumber: 1 }
      );
      firstFileId = up.presentationFile.fileId;
      assert(firstFileId, "fileId must exist");
      assert.strictEqual(up.presentationFile.documentVersion, 1);

      // Member B calls getSubmission (even as non-leader read-only member)
      const memberBView = await submissionService.getSubmission(hackId, memberBId);
      assert(memberBView, "Member B can read team submission");
      assert.strictEqual(memberBView.presentationFile.fileId, firstFileId);
      assert.strictEqual(memberBView.presentationFile.originalName, "team-a-pitch.pptx");
      assert.strictEqual(memberBView.presentationFile.storedName, undefined, "storedName must be stripped");
      assert(
        memberBView.presentationFile.extraction.extractedText.includes("Team A Slide One Authentic Content"),
        "Extracted text preserved separately"
      );

      // Member B downloads/previews actual file bytes
      const fileData = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        firstFileId,
        store.users.get(memberBId)
      );
      assert.strictEqual(fileData.originalName, "team-a-pitch.pptx");
      assert.strictEqual(
        fileData.mimeType,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"
      );
      assert.strictEqual(Buffer.compare(fileData.buffer, pptxBuf1), 0, "Exact original PPTX binary bytes returned");
    });

    await runTest("5-6. Member A replaces PPTX -> Member B sees updated file & version, and extracted text updates cleanly", async () => {
      const pptxBuf2 = buildMinimalPptxBuffer("Team A Replaced Version Two Deck");
      const up2 = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "team-a-pitch-v2.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: pptxBuf2,
        },
        { roundNumber: 1 }
      );
      assert.notStrictEqual(up2.presentationFile.fileId, firstFileId);
      assert.strictEqual(up2.presentationFile.documentVersion, 2);

      const memberBView = await submissionService.getSubmission(hackId, memberBId);
      assert.strictEqual(memberBView.presentationFile.fileId, up2.presentationFile.fileId);
      assert.strictEqual(memberBView.presentationFile.originalName, "team-a-pitch-v2.pptx");
      assert.strictEqual(memberBView.presentationFile.documentVersion, 2);
      assert(
        memberBView.presentationFile.extraction.extractedText.includes("Team A Replaced Version Two Deck")
      );

      const fileData2 = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        up2.presentationFile.fileId,
        store.users.get(memberBId)
      );
      assert.strictEqual(Buffer.compare(fileData2.buffer, pptxBuf2), 0);
    });

    await runTest("7. Cross-team student (Team B) is strictly blocked from accessing Team A presentation", async () => {
      const currentFileId = store.submissions[0].presentationFile.fileId;
      await assert.rejects(
        () =>
          submissionService.getAuthorizedSubmissionFile(
            hackId,
            currentFileId,
            store.users.get(outsiderId)
          ),
        (err) => err.statusCode === 403 && /do not belong to the team/i.test(err.message)
      );
    });

    await runTest("8-9. PDF upload preserves authentic PDF bytes and snapshot files remain authorized for team members", async () => {
      const pdfBuf = buildMinimalPdfBuffer("Team A Authentic PDF Slides");
      const upPdf = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "team-a-deck.pdf",
          mimetype: "application/pdf",
          buffer: pdfBuf,
        },
        { roundNumber: 1 }
      );
      const filePdf = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        upPdf.presentationFile.fileId,
        store.users.get(memberBId)
      );
      assert.strictEqual(filePdf.mimeType, "application/pdf");
      assert.strictEqual(Buffer.compare(filePdf.buffer, pdfBuf), 0);

      // Snapshot file referenced in SubmissionApprovalRequest is authorized for team members, blocked for outsiders
      store.approvals.push({
        _id: oid(),
        hackathon: hackId,
        team: teamAId,
        snapshot: {
          presentationFile: {
            ...upPdf.presentationFile,
            fileId: "snap_file_1",
          },
        },
      });
      const snapData = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        "snap_file_1",
        store.users.get(memberBId)
      );
      assert.strictEqual(Buffer.compare(snapData.buffer, pdfBuf), 0);

      await assert.rejects(
        () =>
          submissionService.getAuthorizedSubmissionFile(
            hackId,
            "snap_file_1",
            store.users.get(outsiderId)
          ),
        (err) => err.statusCode === 403
      );
    });
  } finally {
    // Cleanup temporary upload directory created during test
    const uploadDir = path.resolve(__dirname, "..", "uploads", "submissions", hackId, teamAId);
    try {
      for (const sName of uploadedStoredFiles) {
        await deleteStoredFileIfExists(hackId, teamAId, sName);
      }
      if (fs.existsSync(uploadDir)) fs.rmSync(uploadDir, { recursive: true, force: true });
      const hackUploadDir = path.resolve(__dirname, "..", "uploads", "submissions", hackId);
      if (fs.existsSync(hackUploadDir)) fs.rmSync(hackUploadDir, { recursive: true, force: true });
    } catch (_) {}

    for (const [obj, method, orig] of backups.reverse()) {
      obj[method] = orig;
    }
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
