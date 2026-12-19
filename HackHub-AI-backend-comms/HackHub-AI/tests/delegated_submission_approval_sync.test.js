// =========================================================================
// HACKHUB — DELEGATED SUBMISSION APPROVAL & VERSION SYNCHRONIZATION TESTS
// =========================================================================
// Tests end-to-end delegated submission approval parity across:
//  1. Delegation access grant
//  2. Draft creation & upload (including githubLink/demoLink/techStack fields)
//  3. Approval request for version vN -> Leader approval -> authoritative summary
//  4. Unchanged idempotent draft saves preserve version & approval
//  5. Delegated member submits unchanged approved version cleanly + audit trail
//  6. Title edit invalidates approval -> requires fresh request & approval
//  7. PPT replacement invalidates approval -> requires fresh request & approval
//  8. Leader rejection requires reason & blocks delegated submission
//  9. Leader revocation invalidates approval & blocks delegated submission
// 10. Non-delegated / cross-team unauthorized submission blocked
// 11. Direct Team Leader submission works without delegated approval
// 12. Leadership transfer after approval invalidates stale approval
// 13. Authoritative summary parity after reload/session changes
// =========================================================================

const assert = require("assert");
const zlib = require("zlib");
const mongoose = require("mongoose");

const {
  computeSubmissionContentHash,
  computeAuthoritativeApprovalSummary,
  grantDelegatedAccess,
  revokeDelegatedAccess,
  createApprovalRequest,
  listApprovalRequests,
  reviewApprovalRequest,
  resolveActorPermission,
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

const oid = () => new mongoose.Types.ObjectId().toString();

function buildMinimalPptxBuffer(label = "Slide 1 Idea") {
  const slideXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<p:sld><p:cSld><p:spTree><p:sp><p:txBody>" +
    `<a:p><a:r><a:t>${label}</a:t></a:r></a:p>` +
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
  console.log("Running Delegated Round 1 Approval Synchronization Tests...\n");

  const backups = [];
  const stub = (obj, method, fn) => {
    backups.push([obj, method, obj[method]]);
    obj[method] = fn;
  };

  const hackId = oid();
  const roundId = oid();
  const teamId = oid();
  const leaderId = oid();
  const delegatedId = oid();
  const regularId = oid();
  const otherLeaderId = oid();

  const store = {
    hackathon: {
      _id: hackId,
      title: "Approval Sync Hackathon",
      status: "ongoing",
      lifecycleStage: "evaluation",
      teamsFormed: true,
      submissionStatus: "open",
      submissionConfig: { maxTitleLength: 120, maxFileSizeMb: 25, allowedFileTypes: ["ppt", "pptx", "pdf"] },
      async save() {
        return this;
      },
    },
    round: {
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      title: "Round 1 — Initial Screening",
      status: "active",
      submissionStatus: "open",
      startAt: new Date(Date.now() - 3600 * 1000),
      endAt: new Date(Date.now() + 7200 * 1000),
      deadline: new Date(Date.now() + 7200 * 1000),
      resubmissionPolicy: { allowResubmission: true, maxAttempts: 5 },
      manualStartOverride: true,
      manualClosedOverride: false,
    },
    users: new Map([
      [leaderId, { _id: leaderId, name: "Leader Alpha", email: "leader@test.com", role: "student", githubVerified: true, githubUsername: "leadergit" }],
      [delegatedId, { _id: delegatedId, name: "Delegated Beta", email: "beta@test.com", role: "student", githubVerified: true, githubUsername: "betagit" }],
      [regularId, { _id: regularId, name: "Regular Gamma", email: "gamma@test.com", role: "student", githubVerified: true, githubUsername: "gammagit" }],
      [otherLeaderId, { _id: otherLeaderId, name: "New Leader", email: "newleader@test.com", role: "student", githubVerified: true, githubUsername: "newleadergit" }],
    ]),
    team: {
      _id: teamId,
      hackathon: hackId,
      teamNumber: 4,
      teamName: "Quantum Builders",
      leader: leaderId,
      createdBy: leaderId,
      members: [leaderId, delegatedId, regularId, otherLeaderId],
      status: "active",
      isFinalized: true,
      currentQualifiedRound: 1,
      roundStatus: [],
      async save() {
        return this;
      },
    },
    submissions: [],
    versions: [],
    delegations: [],
    approvals: [],
    audits: [],
  };

  const wrapDoc = (obj) => ({
    ...obj,
    toObject() {
      const clone = { ...this };
      delete clone.toObject;
      delete clone.save;
      return clone;
    },
    async save() {
      return this;
    },
  });

  const wrapChain = (fn) => {
    const q = {
      select() { return q; },
      populate() { return q; },
      sort(spec) {
        q._sort = spec;
        return q;
      },
      limit() { return q; },
      lean() { return Promise.resolve(fn(q._sort)); },
      then(res, rej) { return Promise.resolve(fn(q._sort)).then(res, rej); },
      catch(rej) { return Promise.resolve(fn(q._sort)).catch(rej); },
    };
    return q;
  };

  const matchFields = (doc, q = {}) => {
    for (const [k, v] of Object.entries(q)) {
      if (k === "$or") {
        if (!v.some((sub) => matchFields(doc, sub))) return false;
        continue;
      }
      if (v && typeof v === "object" && !Array.isArray(v)) {
        if ("$in" in v && !v.$in.includes(doc[k])) return false;
        if ("$ne" in v && doc[k] === v.$ne) return false;
        continue;
      }
      if (String(doc[k]) !== String(v)) return false;
    }
    return true;
  };

  try {
    stub(Hackathon, "findById", (id) => wrapChain(() => (String(id) === hackId ? store.hackathon : null)));
    stub(User, "findById", (id) => wrapChain(() => store.users.get(String(id)) || null));
    stub(ReviewRound, "findOne", () => wrapChain(() => store.round));
    stub(ReviewRound, "findById", () => wrapChain(() => store.round));
    stub(Registration, "findOne", (q) =>
      wrapChain(() => ({ _id: `reg_${q.student}`, student: q.student, hackathon: hackId, status: "registered", team: { _id: teamId } }))
    );
    stub(Team, "findById", (id) => wrapChain(() => (String(id?._id || id) === teamId ? store.team : null)));
    stub(Team, "findOne", () => wrapChain(() => store.team));

    stub(Submission, "findOne", (q) => wrapChain(() => store.submissions.find((s) => matchFields(s, q)) || null));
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
    stub(Submission, "create", async (data) => {
      const created = wrapDoc({ _id: oid(), ...data });
      store.submissions.push(created);
      return created;
    });
    stub(Submission, "findByIdAndUpdate", (id, update) =>
      wrapChain(() => {
        const s = store.submissions.find((x) => String(x._id) === String(id));
        if (!s) return null;
        if (update.$set) Object.assign(s, update.$set);
        if (update.$inc?.version) s.version = (s.version || 1) + update.$inc.version;
        return s;
      })
    );
    stub(Submission, "findOneAndUpdate", (q, update) =>
      wrapChain(() => {
        const s = store.submissions.find((x) => matchFields(x, q));
        if (!s) return null;
        if (update.$set) Object.assign(s, update.$set);
        return s;
      })
    );

    stub(SubmissionVersion, "countDocuments", async () => store.versions.length);
    stub(SubmissionVersion, "exists", async () => false);
    stub(SubmissionVersion, "create", async (data) => {
      const v = { _id: oid(), ...data };
      store.versions.push(v);
      return v;
    });

    stub(SubmissionDelegation, "findOne", (q) => wrapChain(() => store.delegations.find((d) => matchFields(d, q)) || null));
    stub(SubmissionDelegation, "findOneAndUpdate", async (q, update) => {
      let existing = store.delegations.find((d) => matchFields(d, q));
      const setData = update.$set || update;
      if (!existing) {
        existing = wrapDoc({ _id: oid(), history: [], ...q, ...setData });
        store.delegations.push(existing);
      } else {
        Object.assign(existing, setData);
      }
      return existing;
    });

    const sortApprovals = (arr, spec) => {
      if (!spec) return arr;
      const [[field, dir]] = Object.entries(spec);
      return [...arr].sort((a, b) => (dir < 0 ? new Date(b[field] || 0) - new Date(a[field] || 0) : new Date(a[field] || 0) - new Date(b[field] || 0)));
    };

    stub(SubmissionApprovalRequest, "findOne", (q) =>
      wrapChain((spec) => sortApprovals(store.approvals.filter((a) => matchFields(a, q)), spec)[0] || null)
    );
    stub(SubmissionApprovalRequest, "find", (q) =>
      wrapChain((spec) => sortApprovals(store.approvals.filter((a) => matchFields(a, q)), spec))
    );
    stub(SubmissionApprovalRequest, "findById", (id) => wrapChain(() => store.approvals.find((a) => String(a._id) === String(id)) || null));
    stub(SubmissionApprovalRequest, "create", async (data) => {
      const doc = wrapDoc({ _id: oid(), createdAt: new Date(Date.now() + store.approvals.length * 100), ...data });
      store.approvals.push(doc);
      return doc;
    });
    stub(SubmissionApprovalRequest, "exists", async (q) => store.approvals.some((a) => matchFields(a, q)));
    stub(SubmissionApprovalRequest, "updateMany", async (q, upd) => {
      const matches = store.approvals.filter((a) => matchFields(a, q));
      for (const m of matches) Object.assign(m, upd.$set || upd);
      return { modifiedCount: matches.length };
    });

    stub(SubmissionAuditLog, "create", async (data) => {
      const entry = { _id: oid(), ...data };
      store.audits.push(entry);
      return entry;
    });
    stub(Notification, "create", async (data) => data);

    await runTest("1-5. Delegated workflow: grant -> draft (with githubLink/techStack) -> idempotent save -> request -> approve -> submit unchanged succeeds", async () => {
      await grantDelegatedAccess({ hackathonId: hackId, memberId: delegatedId, actorId: leaderId, roundNumber: 1 });

      // Include githubLink & techStack to exercise the former hash-drift regression!
      await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "Quantum Grid v1",
        description: "Initial context",
        githubLink: "https://github.com/org/quantum-grid",
        techStack: ["Node.js", "React"],
        roundNumber: 1,
      });

      await submissionService.uploadPresentationFile(
        hackId,
        delegatedId,
        {
          originalname: "deck-v1.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: buildMinimalPptxBuffer("Quantum Grid"),
        },
        { roundNumber: 1 }
      );

      // Repeated unchanged saveDraft MUST NOT bump version or break hash
      const subBeforeSave = store.submissions[0];
      const versionBefore = subBeforeSave.roundSubmissions[0].version;
      const saveResult = await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "Quantum Grid v1",
        description: "Initial context",
        roundNumber: 1,
      });
      assert.strictEqual(saveResult.action, "unchanged");
      assert.strictEqual(subBeforeSave.roundSubmissions[0].version, versionBefore);

      const req1 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      assert.strictEqual(req1.status, "awaiting_approval");

      // Pending blocks submit
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403 && /pending/i.test(err.message)
      );

      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req1._id,
        actorId: leaderId,
        decision: "approve",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });

      // Authoritative summary must report approved & matching version
      const listRes = await listApprovalRequests(hackId, delegatedId, 1);
      assert.strictEqual(listRes.approvalSummary.status, "approved");
      assert.strictEqual(listRes.approvalSummary.isApprovedForCurrentVersion, true);
      assert.strictEqual(listRes.approvalSummary.approvedVersion, versionBefore);

      // Idempotent saveDraft while already approved preserves approval!
      await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "Quantum Grid v1",
        description: "Initial context",
        roundNumber: 1,
      });
      const summaryAfterNoop = await computeAuthoritativeApprovalSummary({
        hackathonId: hackId,
        team: store.team,
        submission: store.submissions[0],
        roundNumber: 1,
        actorId: delegatedId,
        actorPermission: await resolveActorPermission(hackId, store.team, delegatedId, 1),
      });
      assert.strictEqual(summaryAfterNoop.isApprovedForCurrentVersion, true);

      // Delegated submit succeeds!
      const submitted = await submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 });
      assert.strictEqual(submitted.status, "submitted");
      assert.strictEqual(String(submitted.submittedBy), delegatedId);

      const finalAudit = store.audits.find((a) => a.action === "FINAL_SUBMISSION");
      assert.strictEqual(String(finalAudit.metadata.submittedBy), delegatedId);
      assert.strictEqual(String(finalAudit.metadata.approvedBy), leaderId);
    });

    await runTest("6-9. Editing title after approval invalidates approval and requires fresh request & approval", async () => {
      // Revise into new draft version -> request -> approve
      await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "Quantum Grid v2",
        roundNumber: 1,
      });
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

      // Edit title -> must invalidate req2 in store (re-fetch instead of relying on stale object mutation)
      await submissionService.createOrUpdateDraft(hackId, delegatedId, {
        title: "Quantum Grid v2 Edited",
        roundNumber: 1,
      });
      const persistedReq2 = store.approvals.find((a) => String(a._id) === String(req2._id));
      assert.strictEqual(persistedReq2.status, "invalidated");

      const listRes = await listApprovalRequests(hackId, delegatedId, 1);
      assert.strictEqual(listRes.approvalSummary.status, "invalidated");
      assert.strictEqual(listRes.approvalSummary.isApprovedForCurrentVersion, false);

      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403 && /INVALIDATED/i.test(err.message)
      );

      // Fresh request & approve -> works
      const req3 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      const reviewed3 = await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req3._id,
        actorId: leaderId,
        decision: "approve",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      assert.strictEqual(reviewed3.status, "approved");
    });

    await runTest("10-11. Replacing presentation PPT invalidates approval", async () => {
      await submissionService.uploadPresentationFile(
        hackId,
        delegatedId,
        {
          originalname: "deck-v2.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: buildMinimalPptxBuffer("Quantum Grid Replaced Slide"),
        },
        { roundNumber: 1 }
      );
      const listRes = await listApprovalRequests(hackId, delegatedId, 1);
      assert.strictEqual(listRes.approvalSummary.status, "invalidated");
      assert.strictEqual(listRes.approvalSummary.isApprovedForCurrentVersion, false);
    });

    await runTest("12-14. Rejection, Revocation, Unauthorized submit, and Leader transfer invalidation", async () => {
      const req4 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req4._id,
        actorId: leaderId,
        decision: "reject",
        reason: "Clarify architecture slide",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403 && /rejected/i.test(err.message)
      );

      // Re-request & approve, then transfer leadership -> old approval invalidated!
      const req5 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: delegatedId,
        roundNumber: 1,
        runWindowCheckFn: evaluateSubmissionAvailability,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req5._id,
        actorId: leaderId,
        decision: "approve",
        runWindowCheckFn: evaluateSubmissionAvailability,
      });

      store.team.leader = otherLeaderId;
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403 && /Team Leader changed/i.test(err.message)
      );
      store.team.leader = leaderId;

      // Regular member cannot submit
      await assert.rejects(
        () => submissionService.submitProject(hackId, regularId, { roundNumber: 1 }),
        (err) => err.statusCode === 403
      );

      // Revoke delegation blocks submit
      await revokeDelegatedAccess({
        hackathonId: hackId,
        memberId: delegatedId,
        actorId: leaderId,
        roundNumber: 1,
        reason: "Switching to direct submit",
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, delegatedId, { roundNumber: 1 }),
        (err) => err.statusCode === 403
      );
    });

    await runTest("15-16. Team Leader submits directly without delegated approval", async () => {
      const directRes = await submissionService.submitProject(hackId, leaderId, {
        title: "Quantum Grid Direct Leader Final",
        roundNumber: 1,
      });
      assert.strictEqual(directRes.status, "submitted");
      assert.strictEqual(String(directRes.submittedBy), leaderId);
    });
  } finally {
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
