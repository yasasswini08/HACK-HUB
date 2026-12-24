// =========================================================================
// HACKHUB — ROUND 2 DELEGATED SUBMISSION AUTHORIZATION REGRESSION TESTS
// =========================================================================
// Comprehensive deterministic verification of Groups A-F:
//   Group A: Team Leader draft, upload, direct submit, grant/revoke, approve/reject
//   Group B: DRAFT_AND_UPLOAD member can edit/upload/request approval, CANNOT final submit
//   Group C: SUBMIT_ROUND member sees immediate permission sync, pending blocks submit,
//            approved lets member submit Round 2 while Round 1 stays intact
//   Group D: Approval isolation & state (Round 1 SUBMITTED != Round 2 APPROVED,
//            submitted cannot authorize re-submit, rejected blocks, duplicate pending
//            deduplicated, contentHash mismatch / post-approval edits invalidate)
//   Group E: Revocation & Security (revoked blocks draft/upload/submit, member cannot
//            self-grant, cross-team/cross-round/cross-hackathon isolation, atomic
//            submissionLock prevents concurrent duplicate submits)
//   Group F: Round 2 Repo verification & commit SHA pin intact, immutability,
//            audit trail, workspace service parity, and deadline enforcement
// =========================================================================

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const {
  PERMISSION_SCOPES,
  computeAuthoritativeApprovalSummary,
  getTeamAccessRoster,
  grantDelegatedAccess,
  revokeDelegatedAccess,
  createApprovalRequest,
  listApprovalRequests,
  reviewApprovalRequest,
  resolveActorPermission,
} = require("../services/submissionAuthorizationService");
const submissionService = require("../services/submissionService");
const submissionController = require("../controllers/submissionController");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const githubService = require("../services/githubService");
const githubOAuthService = require("../services/githubOAuthService");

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
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const RoundResult = require("../models/RoundResult");
const AIReport = require("../models/AIReport");
const OriginalityReport = require("../models/OriginalityReport");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const ExecutionJob = require("../models/ExecutionJob");
const EvaluationBatch = require("../models/EvaluationBatch");
const JudgeAssignment = require("../models/JudgeAssignment");
const ProblemStatement = require("../models/ProblemStatement");

const oid = () => new mongoose.Types.ObjectId().toString();

// Minimal valid PDF buffer (>= 1.4 magic header for magic-byte validator)
function buildMinimalPdfBuffer(label = "Round 2 Architecture") {
  const safeText = label.replace(/[()\\]/g, " ");
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
      `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n` +
      `4 0 obj << /Length ${safeText.length + 12} >> stream\n(${safeText}) Tj\nendstream\nendobj\n%%EOF\n`,
    "utf8"
  );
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
  console.log("=========================================================================");
  console.log("  HACKHUB ROUND 2 DELEGATED SUBMISSION AUTHORIZATION TEST SUITE");
  console.log("=========================================================================\n");

  const backups = [];
  const stub = (obj, method, fn) => {
    backups.push([obj, method, obj[method]]);
    obj[method] = fn;
  };

  const hackId = oid();
  const otherHackId = oid();
  const round1Id = oid();
  const round2Id = oid();
  const teamId = oid();
  const otherTeamId = oid();

  const leaderId = oid();
  const memberBId = oid();
  const memberCId = oid();
  const intruderId = oid();
  const organizerId = oid();

  const nowMs = Date.now();

  const store = {
    hackathons: new Map([
      [
        hackId,
        {
          _id: hackId,
          title: "HackHub Round 2 Auth Verification",
          organizer: organizerId,
          status: "ongoing",
          lifecycleStage: "evaluation",
          teamsFormed: true,
          submissionStatus: "open",
          timezone: "UTC",
          currentReviewRound: round2Id,
          submissionConfig: {
            maxTitleLength: 120,
            maxFileSizeMb: 20,
            allowedFileTypes: ["ppt", "pptx", "pdf"],
          },
          async save() {
            return this;
          },
        },
      ],
      [
        otherHackId,
        {
          _id: otherHackId,
          title: "Other Hackathon",
          organizer: organizerId,
          status: "ongoing",
          lifecycleStage: "evaluation",
          teamsFormed: true,
          submissionStatus: "open",
          timezone: "UTC",
          submissionConfig: { maxTitleLength: 120 },
          async save() {
            return this;
          },
        },
      ],
    ]),
    rounds: [
      {
        _id: round1Id,
        hackathon: hackId,
        roundNumber: 1,
        title: "Round 1 — Idea Submission",
        status: "completed",
        submissionStatus: "closed",
        evaluatorType: "ai",
        startAt: new Date(nowMs - 48 * 3600 * 1000),
        endAt: new Date(nowMs - 24 * 3600 * 1000),
        deadline: new Date(nowMs - 24 * 3600 * 1000),
      },
      {
        _id: round2Id,
        hackathon: hackId,
        roundNumber: 2,
        title: "Round 2 — Project Development",
        status: "active",
        submissionStatus: "open",
        evaluatorType: "hybrid",
        roundMode: "online",
        submissionRequirements: { github: true },
        resubmissionPolicy: { allowResubmission: true, maxAttempts: 4 },
        startAt: new Date(nowMs - 3600 * 1000),
        endAt: new Date(nowMs + 6 * 3600 * 1000),
        deadline: new Date(nowMs + 6 * 3600 * 1000),
      },
    ],
    users: new Map([
      [leaderId, { _id: leaderId, name: "Leader Priya", email: "priya@hackhub.test", role: "student", githubVerified: true, githubId: "1001", githubUsername: "priya-dev" }],
      [memberBId, { _id: memberBId, name: "Member Arjun", email: "arjun@hackhub.test", role: "student", githubVerified: true, githubId: "1002", githubUsername: "yasasswini08" }],
      [memberCId, { _id: memberCId, name: "Member Kavya", email: "kavya@hackhub.test", role: "student", githubVerified: true, githubId: "1003", githubUsername: "kavya-dev" }],
      [intruderId, { _id: intruderId, name: "Other Team Dev", email: "intruder@hackhub.test", role: "student", githubVerified: true, githubId: "9999", githubUsername: "intruder-dev" }],
    ]),
    teams: new Map([
      [
        teamId,
        {
          _id: teamId,
          hackathon: hackId,
          teamNumber: 7,
          teamName: "Team Nebula",
          leader: leaderId,
          createdBy: leaderId,
          members: [leaderId, memberBId, memberCId],
          status: "active",
          isFinalized: true,
          currentQualifiedRound: 2,
          inviteCode: "123456",
          roundStatus: [{ roundNumber: 1, status: "qualified", score: 88 }],
          async save() {
            return this;
          },
        },
      ],
      [
        otherTeamId,
        {
          _id: otherTeamId,
          hackathon: hackId,
          teamNumber: 8,
          teamName: "Other Team",
          leader: intruderId,
          createdBy: intruderId,
          members: [intruderId],
          status: "active",
          isFinalized: true,
          currentQualifiedRound: 2,
          inviteCode: "654321",
          roundStatus: [{ roundNumber: 1, status: "qualified", score: 80 }],
          async save() {
            return this;
          },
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

  const wrapDoc = (obj) => {
    const doc = {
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
    };
    return doc;
  };

  const wrapChain = (fn) => {
    const q = {
      select() { return q; },
      populate(pathName) {
        q._populates = q._populates || [];
        q._populates.push(pathName);
        return q;
      },
      sort(spec) {
        q._sort = spec;
        return q;
      },
      limit() { return q; },
      lean() { return Promise.resolve(fn(q._sort, q._populates)); },
      then(res, rej) { return Promise.resolve(fn(q._sort, q._populates)).then(res, rej); },
      catch(rej) { return Promise.resolve(fn(q._sort, q._populates)).catch(rej); },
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

  const hydrateUserRefs = (doc, fields = []) => {
    if (!doc || !fields.length) return doc;
    const copy = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
    for (const f of fields) {
      const val = copy[f];
      if (val && typeof val !== "object" && store.users.has(String(val))) {
        copy[f] = store.users.get(String(val));
      } else if (Array.isArray(val)) {
        copy[f] = val.map((item) =>
          typeof item !== "object" && store.users.has(String(item))
            ? store.users.get(String(item))
            : item
        );
      }
    }
    return copy;
  };

  const seedSubmittedRound1 = () => {
    store.submissions = [
      wrapDoc({
        _id: oid(),
        hackathon: hackId,
        team: teamId,
        round: round1Id,
        roundNumber: 1,
        submittedBy: leaderId,
        title: "Nebula AI Utility",
        description: "Round 1 validated idea proposal.",
        presentationFile: {
          fileId: "r1_deck_001",
          originalName: "nebula_r1_pitch.pdf",
          fileType: "pdf",
          sha256: "abc123def456",
        },
        supportingDocuments: [],
        externalReferences: [],
        referenceId: "HH-R1-T7-INIT-V1",
        contentHash: "round1hash001",
        status: "submitted",
        approvalStatus: "submitted",
        submissionLock: false,
        version: 1,
        submittedAt: new Date(nowMs - 30 * 3600 * 1000),
        roundSubmissions: [
          {
            round: round1Id,
            roundNumber: 1,
            title: "Nebula AI Utility",
            description: "Round 1 validated idea proposal.",
            presentationFile: {
              fileId: "r1_deck_001",
              originalName: "nebula_r1_pitch.pdf",
              fileType: "pdf",
              sha256: "abc123def456",
            },
            supportingDocuments: [],
            externalReferences: [],
            referenceId: "HH-R1-T7-INIT-V1",
            contentHash: "round1hash001",
            status: "submitted",
            approvalStatus: "submitted",
            qualificationStatus: "qualified",
            submissionAttemptCount: 1,
            version: 1,
            submittedAt: new Date(nowMs - 30 * 3600 * 1000),
            submittedBy: leaderId,
          },
        ],
      }),
    ];
    store.versions = [
      {
        _id: oid(),
        hackathon: hackId,
        team: teamId,
        round: round1Id,
        roundNumber: 1,
        versionNumber: 1,
        title: "Nebula AI Utility",
        status: "submitted",
        referenceId: "HH-R1-T7-INIT-V1",
      },
    ];
    store.delegations = [];
    store.approvals = [];
    store.audits = [];
    store.notifications = [];
    // Reset team qualification to round 2 and round2 dates
    store.teams.get(teamId).leader = leaderId;
    store.teams.get(teamId).currentQualifiedRound = 2;
    store.teams.get(teamId).roundStatus = [{ roundNumber: 1, status: "qualified", score: 88 }];
    store.rounds[1].status = "active";
    store.rounds[1].submissionStatus = "open";
    store.rounds[1].endAt = new Date(Date.now() + 6 * 3600 * 1000);
    store.rounds[1].deadline = new Date(Date.now() + 6 * 3600 * 1000);
  };

  let failLockOnce = false;

  try {
    stub(Hackathon, "findById", (id) =>
      wrapChain(() => store.hackathons.get(String(id)) || null)
    );
    stub(User, "findById", (id) =>
      wrapChain(() => store.users.get(String(id)) || null)
    );
    stub(User, "find", () => wrapChain(() => Array.from(store.users.values())));
    stub(ReviewRound, "findOne", (q = {}) =>
      wrapChain(() => {
        if (q._id) return store.rounds.find((r) => String(r._id) === String(q._id)) || null;
        if (q.roundNumber) {
          return (
            store.rounds.find(
              (r) =>
                Number(r.roundNumber) === Number(q.roundNumber) &&
                (!q.hackathon || String(r.hackathon) === String(q.hackathon))
            ) || null
          );
        }
        return store.rounds.find((r) => r.status === "active") || store.rounds[0];
      })
    );
    stub(ReviewRound, "findById", (id) =>
      wrapChain(() => store.rounds.find((r) => String(r._id) === String(id)) || null)
    );
    stub(ReviewRound, "find", (q = {}) =>
      wrapChain(() => store.rounds.filter((r) => !q.hackathon || String(r.hackathon) === String(q.hackathon)))
    );

    stub(Registration, "findOne", (q) =>
      wrapChain(() => {
        const sId = String(q.student || "");
        if (q.hackathon && String(q.hackathon) !== hackId) return null;
        const tId = sId === intruderId ? otherTeamId : teamId;
        return {
          _id: `reg_${sId}`,
          student: sId,
          hackathon: hackId,
          status: "registered",
          team: { _id: tId },
        };
      })
    );

    const resolveTeam = (id) => store.teams.get(String(id?._id || id)) || null;
    stub(Team, "findById", (id) =>
      wrapChain((_, pops = []) => {
        const t = resolveTeam(id);
        return pops.length && t ? hydrateUserRefs(t, ["leader", "members"]) : t;
      })
    );
    stub(Team, "findOne", (q = {}) =>
      wrapChain((_, pops = []) => {
        let t = null;
        if (q._id) t = resolveTeam(q._id);
        else {
          for (const candidate of store.teams.values()) {
            if (q.hackathon && String(candidate.hackathon) !== String(q.hackathon)) continue;
            if (q.$or) {
              const ok = q.$or.some(
                (cond) =>
                  (cond.members && (candidate.members || []).some((m) => String(m) === String(cond.members))) ||
                  (cond.leader && String(candidate.leader) === String(cond.leader))
              );
              if (!ok) continue;
            }
            t = candidate;
            break;
          }
        }
        return pops.length && t ? hydrateUserRefs(t, ["leader", "members"]) : t;
      })
    );

    stub(Submission, "findOne", (q) =>
      wrapChain(() => store.submissions.find((s) => matchFields(s, q)) || null)
    );
    stub(Submission, "findById", (id) =>
      wrapChain(() => store.submissions.find((s) => String(s._id) === String(id)) || null)
    );
    stub(Submission, "create", async (data) => {
      const created = wrapDoc({ _id: oid(), ...data });
      store.submissions.push(created);
      return created;
    });
    stub(Submission, "exists", async () => false);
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
        if (failLockOnce && update?.$set?.submissionLock === true) {
          failLockOnce = false;
          return null;
        }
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

    stub(SubmissionDelegation, "find", (q) =>
      wrapChain(() =>
        store.delegations
          .filter((d) => matchFields(d, q))
          .map((d) => hydrateUserRefs(d, ["grantedBy", "revokedBy"]))
      )
    );
    stub(SubmissionDelegation, "findOne", (q) =>
      wrapChain(() => store.delegations.find((d) => matchFields(d, q)) || null)
    );
    stub(SubmissionDelegation, "findOneAndUpdate", async (q, update) => {
      let existing = store.delegations.find((d) => matchFields(d, q));
      const setData = update.$set || update;
      if (!existing) {
        existing = wrapDoc({ _id: oid(), history: [], ...q, ...setData });
        store.delegations.push(existing);
      } else {
        Object.assign(existing, setData);
      }
      if (update.$push?.history) {
        existing.history = existing.history || [];
        existing.history.push(update.$push.history);
      }
      return existing;
    });

    const sortApprovals = (arr, spec) => {
      if (!spec) return arr;
      const [[field, dir]] = Object.entries(spec);
      return [...arr].sort((a, b) =>
        dir < 0
          ? new Date(b[field] || 0) - new Date(a[field] || 0)
          : new Date(a[field] || 0) - new Date(b[field] || 0)
      );
    };

    stub(SubmissionApprovalRequest, "findOne", (q) =>
      wrapChain((spec, pops = []) => {
        const hit =
          sortApprovals(
            store.approvals.filter((a) => matchFields(a, q)),
            spec
          )[0] || null;
        return hit && pops.length ? hydrateUserRefs(hit, ["requestedBy", "reviewedBy"]) : hit;
      })
    );
    stub(SubmissionApprovalRequest, "find", (q) =>
      wrapChain((spec, pops = []) => {
        const list = sortApprovals(
          store.approvals.filter((a) => matchFields(a, q)),
          spec
        );
        return pops.length ? list.map((x) => hydrateUserRefs(x, ["requestedBy", "reviewedBy"])) : list;
      })
    );
    stub(SubmissionApprovalRequest, "findById", (id) =>
      wrapChain(() => store.approvals.find((a) => String(a._id) === String(id)) || null)
    );
    stub(SubmissionApprovalRequest, "create", async (data) => {
      const doc = wrapDoc({
        _id: oid(),
        createdAt: new Date(Date.now() + store.approvals.length * 100),
        ...data,
      });
      store.approvals.push(doc);
      return doc;
    });
    stub(SubmissionApprovalRequest, "exists", async (q) =>
      store.approvals.some((a) => matchFields(a, q))
    );
    stub(SubmissionApprovalRequest, "updateMany", async (q, upd) => {
      const matches = store.approvals.filter((a) => matchFields(a, q));
      for (const m of matches) Object.assign(m, upd.$set || upd);
      return { modifiedCount: matches.length };
    });

    stub(SubmissionAuditLog, "create", async (data) => {
      const entry = { _id: oid(), timestamp: new Date(), ...data };
      store.audits.push(entry);
      return entry;
    });
    stub(SubmissionAuditLog, "find", (q) =>
      wrapChain(() => store.audits.filter((a) => matchFields(a, q)))
    );
    stub(Notification, "create", async (data) => {
      store.notifications.push(data);
      return data;
    });
    stub(Notification, "insertMany", async (rows = []) => {
      store.notifications.push(...rows);
      return rows;
    });

    stub(Conversation, "findOne", () => wrapChain(() => null));
    stub(Conversation, "find", () => wrapChain(() => []));
    stub(Message, "find", () => wrapChain(() => []));
    stub(RoundResult, "find", () => wrapChain(() => []));
    stub(AIReport, "find", () => wrapChain(() => []));
    stub(OriginalityReport, "findOne", () => wrapChain(() => null));
    stub(OriginalityPreCheck, "findOne", () => wrapChain(() => null));
    stub(ExecutionJob, "exists", async () => null);
    stub(ExecutionJob, "findOne", () => wrapChain(() => null));
    stub(EvaluationBatch, "findOne", () => wrapChain(() => null));
    stub(JudgeAssignment, "exists", async () => null);
    stub(ProblemStatement, "findById", () => wrapChain(() => null));
    stub(ProblemStatement, "exists", async () => null);

    // Deterministic mocked GitHub OAuth & repository analysis (ZERO network calls)
    stub(githubOAuthService, "resolveTeamGithubTokens", async () => []);
    stub(githubOAuthService, "resolveActorGithubToken", async (actorUserId) => {
      const u = store.users.get(String(actorUserId));
      return {
        token: `gho_mock_${actorUserId}`,
        userId: String(actorUserId),
        githubId: u?.githubId || "",
        githubUsername: u?.githubUsername || "",
        scopes: ["read:user", "repo"],
      };
    });
    stub(githubService, "analyzeRepository", async (url, opts = {}) => ({
      canonicalUrl: url.replace(/\/+$/, ""),
      owner: "yasasswini08",
      repo: "AI_System_Utility_Chatbot",
      repoOwnerId: "1002",
      repoOwnerType: "User",
      defaultBranch: "main",
      resolvedBranch: opts.branch || "main",
      commitSha: opts.commitSha || "d4e5f6a7b8c90123456789abcdef0123456789ab",
      visibility: "public",
      ownershipVerified: true,
      ownershipNote: "Mocked verified GitHub ownership (no live GitHub quota consumed)",
      accessMethod: "public",
      detectedProjectFiles: ["package.json", "README.md"],
      inspectionPlan: { stack: "node", filesCount: 12 },
    }));

    // =========================================================================
    // GROUP D / BUG REPRODUCTION: Round 1 submitted must NEVER bleed into Round 2
    // =========================================================================
    await runTest("1. Round 1 SUBMITTED status never contaminates Round 2 approval summary or workspace auth", async () => {
      seedSubmittedRound1();
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.DRAFT_AND_UPLOAD,
      });

      const listRes = await listApprovalRequests(hackId, memberBId, 2);
      assert.strictEqual(listRes.approvalSummary.status, "not_requested");
      assert.strictEqual(listRes.approvalSummary.isApprovedForCurrentVersion, false);
      assert.strictEqual(listRes.approvalSummary.permissionScope, "DRAFT_AND_UPLOAD");
      assert.strictEqual(listRes.approvalSummary.hasSubmitPermission, false);
      assert.strictEqual(listRes.actorPermission.permissionScope, "DRAFT_AND_UPLOAD");
      assert.strictEqual(listRes.actorPermission.canEditDraft, true);
      assert.strictEqual(listRes.actorPermission.hasSubmitPermission, false);

      const { workspace } = await studentWorkspaceService.getWorkspaceData(hackId, memberBId);
      assert.strictEqual(workspace.submissionAuthorization.roundNumber, 2);
      assert.strictEqual(workspace.submissionAuthorization.isDelegated, true);
      assert.strictEqual(workspace.submissionAuthorization.permissionScope, "DRAFT_AND_UPLOAD");
      assert.strictEqual(workspace.submissionAuthorization.hasSubmitPermission, false);
      assert.strictEqual(workspace.submissionAuthorization.approvalSummary.status, "not_requested");
    });

    // =========================================================================
    // GROUP B: Draft-only delegated member (DRAFT_AND_UPLOAD)
    // =========================================================================
    await runTest("2. DRAFT_AND_UPLOAD member can edit Round 2 draft, upload artifact, and request approval (with Round 2 snapshot)", async () => {
      seedSubmittedRound1();
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.DRAFT_AND_UPLOAD,
      });

      // Request approval BEFORE saving any Round 2 draft must be rejected cleanly
      await assert.rejects(
        () =>
          createApprovalRequest({
            hackathonId: hackId,
            actorId: memberBId,
            roundNumber: 2,
          }),
        (err) => err.statusCode === 400 && err.errorCode === "ROUND_DRAFT_REQUIRED"
      );

      const draftRes = await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        title: "Nebula AI Chatbot v2",
        description: "Fullstack chatbot implementation",
        githubLink: "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        branch: "main",
        commitSha: "d4e5f6a7b8c90123456789abcdef0123456789ab",
        demoLink: "https://demo.nebula.example",
        techStack: ["TypeScript", "Node.js", "React"],
        setupInstructions: "npm install && npm run build",
      });
      assert.strictEqual(draftRes.action, "updated");

      const supRes = await submissionService.uploadSupportingDocument(
        hackId,
        memberBId,
        {
          originalname: "architecture_r2.pdf",
          mimetype: "application/pdf",
          buffer: buildMinimalPdfBuffer("Round 2 Architecture PDF"),
        },
        { roundNumber: 2, roundId: round2Id, category: "architecture_diagram" }
      );
      assert.ok(supRes.document?.fileId);

      // Verify Round 1 remained untouched at status=submitted!
      assert.strictEqual(store.submissions[0].status, "submitted");
      assert.strictEqual(store.submissions[0].roundSubmissions[0].status, "submitted");

      // Request approval
      const reqDoc = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      assert.strictEqual(reqDoc.status, "awaiting_approval");
      assert.strictEqual(reqDoc.snapshot.githubLink, "https://github.com/yasasswini08/AI_System_Utility_Chatbot");
      assert.strictEqual(reqDoc.snapshot.branch, "main");
      assert.strictEqual(reqDoc.snapshot.commitSha, "d4e5f6a7b8c90123456789abcdef0123456789ab");
      assert.deepStrictEqual(reqDoc.snapshot.techStack, ["TypeScript", "Node.js", "React"]);

      // Repeated identical approval request is handled idempotently (no duplicate awaiting rows)
      const countBefore = store.approvals.length;
      const reqDup = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      assert.strictEqual(store.approvals.length, countBefore);
      assert.strictEqual(String(reqDup._id), String(reqDoc._id));

      // Approve the draft — DRAFT_AND_UPLOAD member STILL cannot submit Round 2!
      const approvedDoc = await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: reqDoc._id,
        actorId: leaderId,
        decision: "approve",
      });
      assert.strictEqual(approvedDoc.status, "approved");

      const listAfterApprove = await listApprovalRequests(hackId, memberBId, 2);
      assert.strictEqual(listAfterApprove.approvalSummary.status, "approved");
      assert.strictEqual(listAfterApprove.approvalSummary.isApprovedForCurrentVersion, true);
      assert.strictEqual(listAfterApprove.approvalSummary.hasSubmitPermission, false);
      assert.strictEqual(listAfterApprove.approvalSummary.canSubmitApproved, false);

      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, memberBId, {
            roundNumber: 2,
            roundId: round2Id,
          }),
        (err) => err.statusCode === 403 && err.errorCode === "ROUND_SUBMISSION_PERMISSION_REQUIRED"
      );

      // Non-delegated team member (memberCId) also blocked with DELEGATED_ACCESS_NOT_FOUND
      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, memberCId, {
            roundNumber: 2,
            roundId: round2Id,
          }),
        (err) => err.statusCode === 403 && err.errorCode === "DELEGATED_ACCESS_NOT_FOUND"
      );
    });

    // =========================================================================
    // GROUP C: Submit-authorized delegated member (SUBMIT_ROUND) & Scope upgrade
    // =========================================================================
    await runTest("3. Upgrading to SUBMIT_ROUND + approval lets delegated member finalize Round 2 without losing pinned commit or Round 1", async () => {
      seedSubmittedRound1();

      // Grant DRAFT_AND_UPLOAD first, save draft, upgrade to SUBMIT_ROUND without revoking!
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.DRAFT_AND_UPLOAD,
      });

      const upgraded = await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
      });
      assert.strictEqual(upgraded.permissionScope, "SUBMIT_ROUND");

      const roster = await getTeamAccessRoster(hackId, leaderId, 2);
      const memberEntry = roster.members.find((m) => String(m.userId) === String(memberBId));
      assert.strictEqual(memberEntry.permissionStatus, "granted");
      assert.strictEqual(memberEntry.permissionScope, "SUBMIT_ROUND");

      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        title: "Nebula AI Chatbot",
        description: "Production chatbot",
        githubLink: "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        branch: "main",
        commitSha: "d4e5f6a7b8c90123456789abcdef0123456789ab",
      });

      // Without approval request yet -> blocked
      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 403 && err.errorCode === "SUBMISSION_APPROVAL_REQUIRED"
      );

      // Request approval -> while pending -> blocked with SUBMISSION_APPROVAL_PENDING
      const reqDoc = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 403 && err.errorCode === "SUBMISSION_APPROVAL_PENDING"
      );

      // Leader approves
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: reqDoc._id,
        actorId: leaderId,
        decision: "approve",
      });

      const listReady = await listApprovalRequests(hackId, memberBId, 2);
      assert.strictEqual(listReady.approvalSummary.status, "approved");
      assert.strictEqual(listReady.approvalSummary.isApprovedForCurrentVersion, true);
      assert.strictEqual(listReady.approvalSummary.canSubmitApproved, true);

      // Member executes final Round 2 submit cleanly!
      const finalSub = await submissionService.submitProject(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
      });
      const r2Entry = finalSub.roundSubmissions.find((r) => Number(r.roundNumber) === 2);
      assert.ok(r2Entry);
      assert.strictEqual(r2Entry.status, "submitted");
      assert.strictEqual(String(r2Entry.submittedBy), String(memberBId));
      const latestVersionDoc = store.versions[store.versions.length - 1];
      assert.strictEqual(latestVersionDoc.submissionRole, "delegated_member");
      assert.strictEqual(String(latestVersionDoc.submittedBy), String(memberBId));
      assert.strictEqual(String(latestVersionDoc.approvedBy), String(leaderId));
      assert.strictEqual(r2Entry.commitSha, "d4e5f6a7b8c90123456789abcdef0123456789ab");
      assert.strictEqual(r2Entry.branch, "main");
      assert.strictEqual(r2Entry.repoVerified, true);

      // Round 1 remains intact
      const r1Entry = finalSub.roundSubmissions.find((r) => Number(r.roundNumber) === 1);
      assert.strictEqual(r1Entry.referenceId, "HH-R1-T7-INIT-V1");
      assert.strictEqual(finalSub.referenceId, "HH-R1-T7-INIT-V1");

      // Re-submitting exact same finalized version blocked cleanly with 409 SUBMISSION_ALREADY_FINALIZED
      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 409 && err.errorCode === "SUBMISSION_ALREADY_FINALIZED"
      );

      // Editing draft creates new version, which MUST NOT be submitted using previous 'submitted' approval!
      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        description: "Updated description after Round 2 v1 submit",
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 403 && err.errorCode === "SUBMISSION_APPROVAL_REQUIRED"
      );
    });

    // =========================================================================
    // GROUP D: Approval rejection & post-approval invalidation
    // =========================================================================
    await runTest("4. Approval rejection & draft edit invalidation block submission cleanly", async () => {
      seedSubmittedRound1();
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
      });

      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        githubLink: "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        branch: "main",
        commitSha: "d4e5f6a7b8c90123456789abcdef0123456789ab",
      });

      const req1 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req1._id,
        actorId: leaderId,
        decision: "reject",
        reason: "Add setup instructions first.",
      });

      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 403 && err.errorCode === "SUBMISSION_APPROVAL_REJECTED"
      );

      // Update draft -> fresh request -> approve -> edit draft -> invalidated!
      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        setupInstructions: "npm ci && npm start",
      });
      const req2 = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: req2._id,
        actorId: leaderId,
        decision: "approve",
      });

      // Edit draft again -> auto-invalidates approval!
      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        demoLink: "https://changed-demo.example",
      });
      await assert.rejects(
        () => submissionService.submitProject(hackId, memberBId, { roundNumber: 2, roundId: round2Id }),
        (err) => err.statusCode === 403 && err.errorCode === "APPROVAL_VERSION_MISMATCH"
      );
    });

    // =========================================================================
    // GROUP E & F: Revocation, Security IDOR, Cross-Round/Hackathon, Race & Deadline
    // =========================================================================
    await runTest("5. Revocation, self-grant/invalid scope, cross-round, cross-team, concurrent lock & deadline enforcement", async () => {
      seedSubmittedRound1();

      // Non-leader cannot grant themselves permission
      await assert.rejects(
        () =>
          grantDelegatedAccess({
            hackathonId: hackId,
            memberId: memberBId,
            actorId: memberBId,
            roundNumber: 2,
            permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
          }),
        (err) => err.statusCode === 403 && err.errorCode === "LEADER_AUTHORIZATION_REQUIRED"
      );

      // Invalid scope rejected
      await assert.rejects(
        () =>
          grantDelegatedAccess({
            hackathonId: hackId,
            memberId: memberBId,
            actorId: leaderId,
            roundNumber: 2,
            permissionScope: "SUPER_ADMIN",
          }),
        (err) => err.statusCode === 400 && err.errorCode === "INVALID_PERMISSION_SCOPE"
      );

      // Cross-team intruder rejected
      await assert.rejects(
        () =>
          grantDelegatedAccess({
            hackathonId: hackId,
            memberId: intruderId,
            actorId: leaderId,
            roundNumber: 2,
            permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
          }),
        (err) => err.statusCode === 403
      );

      // Grant Round 1 ONLY -> Round 2 MUST still reject memberBId!
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 1,
        permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
      });
      await assert.rejects(
        () =>
          submissionService.createOrUpdateDraft(hackId, memberBId, {
            roundNumber: 2,
            roundId: round2Id,
            title: "Unauthorized R2",
          }),
        (err) => err.statusCode === 403 && err.errorCode === "DELEGATED_ACCESS_NOT_FOUND"
      );

      // Grant Round 2 -> member saves draft & requests approval -> cannot self-approve -> Leader revokes!
      await grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        permissionScope: PERMISSION_SCOPES.SUBMIT_ROUND,
      });
      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        githubLink: "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        branch: "main",
        commitSha: "d4e5f6a7b8c90123456789abcdef0123456789ab",
      });
      const r2Req = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      await assert.rejects(
        () =>
          reviewApprovalRequest({
            hackathonId: hackId,
            requestId: r2Req._id,
            actorId: memberBId,
            decision: "approve",
          }),
        (err) => err.statusCode === 403
      );

      await revokeDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 2,
        reason: "Access withdrawn",
      });

      // Revoked member blocked from draft edit, upload, and submit with DELEGATED_ACCESS_REVOKED
      await assert.rejects(
        () =>
          submissionService.createOrUpdateDraft(hackId, memberBId, {
            roundNumber: 2,
            roundId: round2Id,
            description: "Should fail",
          }),
        (err) => err.statusCode === 403 && err.errorCode === "DELEGATED_ACCESS_REVOKED"
      );
      await assert.rejects(
        () =>
          submissionService.uploadSupportingDocument(
            hackId,
            memberBId,
            {
              originalname: "blocked.pdf",
              mimetype: "application/pdf",
              buffer: buildMinimalPdfBuffer("Blocked"),
            },
            { roundNumber: 2, roundId: round2Id }
          ),
        (err) => err.statusCode === 403 && err.errorCode === "DELEGATED_ACCESS_REVOKED"
      );
      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, memberBId, {
            roundNumber: 2,
            roundId: round2Id,
          }),
        (err) => err.statusCode === 403 && err.errorCode === "DELEGATED_ACCESS_REVOKED"
      );

      // Cross-hackathon isolation: hackId delegation yields zero access on otherHackId
      store.rounds.push({
        _id: oid(),
        hackathon: otherHackId,
        roundNumber: 2,
        title: "Other Hack Round 2",
        status: "active",
        submissionStatus: "open",
        startAt: new Date(Date.now() - 3600 * 1000),
        endAt: new Date(Date.now() + 3600 * 1000),
        deadline: new Date(Date.now() + 3600 * 1000),
      });
      const otherHackPerm = await resolveActorPermission(
        otherHackId,
        store.teams.get(teamId),
        memberBId,
        2
      );
      assert.strictEqual(otherHackPerm.isDelegated, false);
      assert.strictEqual(otherHackPerm.delegationStatus, "no_access");
      assert.strictEqual(otherHackPerm.permissionScope, null);
      assert.strictEqual(otherHackPerm.hasSubmitPermission, false);
      assert.strictEqual(otherHackPerm.canEditDraft, false);
      await assert.rejects(
        () =>
          submissionService.createOrUpdateDraft(otherHackId, memberBId, {
            roundNumber: 2,
            title: "Cross hack attempt",
          }),
        (err) => err.statusCode === 403
      );

      // Concurrent submission lock protection -> 409 SUBMISSION_IN_PROGRESS
      failLockOnce = true;
      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, leaderId, {
            roundNumber: 2,
            roundId: round2Id,
          }),
        (err) => err.statusCode === 409 && err.errorCode === "SUBMISSION_IN_PROGRESS"
      );

      // Team Leader direct submit succeeds when round window is open & audit log recorded
      const leaderFinal = await submissionService.submitProject(hackId, leaderId, {
        roundNumber: 2,
        roundId: round2Id,
      });
      const r2Leader = leaderFinal.roundSubmissions.find((r) => Number(r.roundNumber) === 2);
      assert.strictEqual(r2Leader.status, "submitted");
      const leaderVersionDoc = store.versions[store.versions.length - 1];
      assert.strictEqual(leaderVersionDoc.submissionRole, "leader");

      const auditActions = store.audits.map((a) => a.action);
      assert.ok(auditActions.includes("SUBMISSION_ACCESS_GRANTED"));
      assert.ok(auditActions.includes("SUBMISSION_ACCESS_REVOKED"));
      assert.ok(auditActions.includes("APPROVAL_REQUESTED"));
      assert.ok(auditActions.includes("FINAL_SUBMISSION"));

      // Deadline enforcement -> 400 SUBMISSION_DEADLINE_PASSED (when deadline passes after draft)
      store.rounds[1].endAt = new Date(Date.now() - 1000);
      store.rounds[1].deadline = new Date(Date.now() - 1000);
      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, leaderId, {
            roundNumber: 2,
            roundId: round2Id,
          }),
        (err) => err.statusCode === 400 && err.errorCode === "SUBMISSION_DEADLINE_PASSED"
      );
    });

    await runTest("6. Controller grantAccess forwards permissionScope, returns errorCode on 403, and enforces isImmutable snapshots", async () => {
      seedSubmittedRound1();
      store.hackathons.get(hackId).submissionStatus = "open";

      const makeMockRes = () => {
        const out = { statusCode: 200, body: null };
        out.status = (code) => {
          out.statusCode = code;
          return out;
        };
        out.json = (payload) => {
          out.body = payload;
          return out;
        };
        return out;
      };

      const grantRes = makeMockRes();
      await submissionController.grantAccess(
        {
          params: { hackathonId: hackId },
          user: { _id: leaderId },
          body: {
            memberId: memberBId,
            roundNumber: 2,
            permissionScope: "DRAFT_AND_UPLOAD",
          },
        },
        grantRes
      );
      assert.strictEqual(grantRes.statusCode, 200);
      assert.strictEqual(grantRes.body.success, true);
      assert.strictEqual(grantRes.body.delegation.permissionScope, "DRAFT_AND_UPLOAD");

      await submissionService.createOrUpdateDraft(hackId, memberBId, {
        roundNumber: 2,
        roundId: round2Id,
        githubLink: "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        branch: "main",
        commitSha: "d4e5f6a7b8c90123456789abcdef0123456789ab",
      });

      const reqDoc = await createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 2,
      });
      await reviewApprovalRequest({
        hackathonId: hackId,
        requestId: reqDoc._id,
        actorId: leaderId,
        decision: "approve",
      });

      const submitRes = makeMockRes();
      await submissionController.submitProject(
        {
          params: { hackathonId: hackId },
          user: { _id: memberBId },
          body: { roundNumber: 2, roundId: round2Id },
        },
        submitRes
      );
      assert.strictEqual(submitRes.statusCode, 403);
      assert.strictEqual(submitRes.body.success, false);
      assert.strictEqual(submitRes.body.errorCode, "ROUND_SUBMISSION_PERMISSION_REQUIRED");

      // Immutable Round 2 entry rejects re-submission cleanly
      const subDoc = store.submissions[0];
      const r2Entry = subDoc.roundSubmissions.find((r) => Number(r.roundNumber) === 2);
      r2Entry.status = "submitted";
      r2Entry.isImmutable = true;

      await assert.rejects(
        () =>
          submissionService.submitProject(hackId, leaderId, {
            roundNumber: 2,
            roundId: round2Id,
            description: "Immutable edit attempt",
          }),
        (err) => err.statusCode === 403 && err.errorCode === "SUBMISSION_ALREADY_FINALIZED"
      );
    });
  } finally {
    for (const [obj, method, orig] of backups.reverse()) {
      obj[method] = orig;
    }
    fs.rmSync(path.join(__dirname, "..", "uploads", "submissions", hackId), {
      recursive: true,
      force: true,
    });
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Unhandled failure in Round 2 delegated auth test:", err);
  process.exit(1);
});
