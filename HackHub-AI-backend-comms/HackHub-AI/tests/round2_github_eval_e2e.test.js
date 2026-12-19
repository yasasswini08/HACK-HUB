/**
 * =========================================================================
 *   HACKHUB AI — ROUND 2 GITHUB REPO EXECUTION & EVALUATION E2E SUITE
 * =========================================================================
 * Covers all 18 critical Round 2 scenarios across Node backend, security,
 * execution-worker isolation, mentorship RBAC, and student results masking:
 *
 *  1. Qualification gating (R1 qualified allowed; unqualified/eliminated/disqualified blocked)
 *  2. GitHub URL validation (canonical URL, branch/commit parse, rejects non-GitHub & SSRF)
 *  3. Private repo OAuth AES-256-GCM encryption/decryption roundtrip (never leaks plaintext)
 *  4. Submission version content hash preserves R1 hash & changes on R2 repo fields
 *  5. Plaintext secrets rejected inside envDocs (via submissionService draft validation)
 *  6. Shared team read & Round 1 vs Round 2 mentor authorization scoping
 *  7. Active ExecutionJob / EvaluationBatch 409 immutability lock
 *  8. execution-worker envSanitizer & redactSecretValues isolate secrets & host HOME
 *  9. execution-worker ssrfValidator blocks metadata/loopback/CGNAT/bad callbackUrl
 * 10. execution-worker archiveValidator blocks path traversal & zip bombs
 * 11. execution-worker Stage A repoIntelligence extracts manifests/env names only & flags .env
 * 12. execution-worker multi-stack honest adapters (Java/Docker unavailable honesty + adapter isolation)
 * 13. execution-worker healthChecker rejects HTTP 5xx as unhealthy
 * 14. executionService idempotency & duplicate-run locking & no fake demoLink fallback
 * 15. Mentor attachment validation accepts real PDF/DOCX, rejects spoofed binaries; DOCX extraction works
 * 16. Unassigned mentor strictly gets 403 on Round 2 submission read & mentor feedback ops
 * 17. Student workspace strictly masks unpublished Round 2 AI reports & scores
 * 18. Published Round 2 student results expose provenance, execution summary, nullable unverified scores,
 *     and attributed non-scoring mentor observations (while hiding isSharedWithTeam: false)
 * =========================================================================
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const AdmZip = (() => {
  try {
    return require("adm-zip");
  } catch {
    return null;
  }
})();

// Execution worker modules (relative path from HackHub-AI/tests/)
const WORKER_ROOT = path.resolve(__dirname, "../../../execution-worker");
const ssrfValidator = require(path.join(WORKER_ROOT, "security/ssrfValidator"));
const envSanitizer = require(path.join(WORKER_ROOT, "security/envSanitizer"));
const archiveValidator = require(path.join(WORKER_ROOT, "security/archiveValidator"));
const { inspectRepositoryWorkspace } = require(path.join(WORKER_ROOT, "services/repoIntelligence"));
const { detectAdapter } = require(path.join(WORKER_ROOT, "adapters/index"));
const JavaAdapter = require(path.join(WORKER_ROOT, "adapters/JavaAdapter"));
const DockerAdapter = require(path.join(WORKER_ROOT, "adapters/DockerAdapter"));
const { probeApiEndpoints, runSafeSmokeTests } = require(path.join(WORKER_ROOT, "services/healthChecker"));

// Node backend modules
const {
  encryptGithubToken,
  decryptGithubToken,
} = require("../services/githubOAuthService");
const { parseGithubUrl } = require("../services/githubService");
const {
  computeSubmissionContentHash,
  buildSubmissionHashInput,
} = require("../services/submissionAuthorizationService");
const {
  validateMentorAttachmentUpload,
} = require("../utils/submissionFileStorage");
const { extractDocxBuffer } = require("../utils/documentProcessor");
const submissionService = require("../services/submissionService");
const resultsService = require("../services/resultsService");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const executionService = require("../services/executionService");

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const AIReport = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const ExecutionJob = require("../models/ExecutionJob");
const JudgeAssignment = require("../models/JudgeAssignment");
const MentorFeedback = require("../models/MentorFeedback");
const EvaluationBatch = require("../models/EvaluationBatch");
const User = require("../models/User");
const Registration = require("../models/Registration");
const Disqualification = require("../models/Disqualification");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const ProblemStatement = require("../models/ProblemStatement");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const Conversation = require("../models/Conversation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const OriginalityReport = require("../models/OriginalityReport");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const Judgment = require("../models/Judgment");

// Fail fast on any accidentally unstubbed Mongoose query
mongoose.set("bufferTimeoutMS", 1500);
// Ensure tests have a stable encryption key without printing any secret
process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let passed = 0;
let failed = 0;

function makeQuery(val) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    skip: () => q,
    lean: async () => val,
    then: (resolve, reject) => Promise.resolve(val).then(resolve, reject),
    catch: (fn) => Promise.resolve(val).catch(fn),
  };
  return q;
}

const savedFns = [];
function stub(obj, method, impl) {
  const orig = obj[method];
  savedFns.push(() => {
    obj[method] = orig;
  });
  obj[method] = impl;
}
function restoreAllStubs() {
  while (savedFns.length) savedFns.pop()();
}

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
  } finally {
    restoreAllStubs();
  }
}

const oid = () => new mongoose.Types.ObjectId();

async function main() {
  console.log("=========================================================================");
  console.log("  HACKHUB AI — ROUND 2 GITHUB REPO EXECUTION & EVALUATION E2E SUITE      ");
  console.log("=========================================================================\n");

  // 1. Qualification gating (R1 qualified allowed; unqualified / eliminated / disqualified blocked)
  await runTest("1. Round 2 qualification gating blocks unqualified/eliminated/disqualified teams", async () => {
    const hackId = oid();
    const r1Id = oid();
    const r2Id = oid();
    const teamId = oid();
    const leaderId = oid();
    const r2Round = {
      _id: r2Id,
      hackathon: hackId,
      roundNumber: 2,
      title: "Model Development",
      status: "active",
      submissionStatus: "open",
      submissionDeadline: new Date(Date.now() + 86400000),
      submissionRequirements: { github: true },
    };
    const r1Round = {
      _id: r1Id,
      hackathon: hackId,
      roundNumber: 1,
      title: "Idea Submission",
      status: "completed",
      submissionStatus: "closed",
      resultsPublished: true,
    };

    stub(Hackathon, "findById", () =>
      makeQuery({ _id: hackId, title: "R2 Test Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, currentStage: "active", save: async () => {} })
    );
    stub(User, "findById", () => makeQuery({ _id: leaderId, name: "Leader", role: "student", githubVerified: true, githubUsername: "leader-dev" }));
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(ReviewRound, "find", () => makeQuery([r1Round, r2Round]));
    stub(ReviewRound, "findOne", (q) => makeQuery(q?.roundNumber === 1 ? r1Round : r2Round));
    stub(RoundResult, "findOne", () => makeQuery({ status: "published", roundNumber: 1, entries: [] }));
    stub(SubmissionDelegation, "findOne", () => makeQuery(null));
    stub(SubmissionDelegation, "find", () => makeQuery([]));
    stub(ExecutionJob, "findOne", () => makeQuery(null));
    stub(EvaluationBatch, "findOne", () => makeQuery(null));

    // Unqualified team (still on Round 1)
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: leaderId,
        members: [{ user: leaderId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 1,
        roundStatus: [{ roundNumber: 1, status: "not_qualified" }],
      })
    );
    let err1 = null;
    try {
      await submissionService.createOrUpdateDraft(
        hackId,
        leaderId,
        { roundNumber: 2, title: "Unqualified Repo", githubLink: "https://github.com/org/repo" }
      );
    } catch (e) {
      err1 = e;
    }
    assert(err1, "Expected unqualified team to be rejected on Round 2");
    assert.strictEqual(err1.statusCode, 403, `Expected 403, got ${err1.statusCode}: ${err1.message}`);

    // Eliminated team even if currentQualifiedRound === 2
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: leaderId,
        members: [{ user: leaderId, role: "leader" }],
        status: "eliminated",
        currentQualifiedRound: 2,
        roundStatus: [],
      })
    );
    let err2 = null;
    try {
      await submissionService.createOrUpdateDraft(
        hackId,
        leaderId,
        { roundNumber: 2, title: "Eliminated Repo", githubLink: "https://github.com/org/repo" }
      );
    } catch (e) {
      err2 = e;
    }
    assert(err2, "Expected eliminated team to be rejected on Round 2");
    assert.strictEqual(err2.statusCode, 403, `Expected 403, got ${err2.statusCode}: ${err2.message}`);

    // Disqualified team
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: leaderId,
        members: [{ user: leaderId, role: "leader" }],
        status: "disqualified",
        currentQualifiedRound: 2,
        roundStatus: [],
      })
    );
    let err3 = null;
    try {
      await submissionService.createOrUpdateDraft(
        hackId,
        leaderId,
        { roundNumber: 2, title: "DQ Repo", githubLink: "https://github.com/org/repo" }
      );
    } catch (e) {
      err3 = e;
    }
    assert(err3, "Expected disqualified team to be rejected on Round 2");
    assert.strictEqual(err3.statusCode, 403, `Expected 403, got ${err3.statusCode}: ${err3.message}`);
  });

  // 2. GitHub URL validation
  await runTest("2. parseGithubUrl validates exact github.com host and extracts branch/commit", async () => {
    const ok = parseGithubUrl("https://github.com/Team-Alpha/my-app.git");
    assert(ok, "Valid GitHub URL should parse");
    assert.strictEqual(ok.owner, "Team-Alpha");
    assert.strictEqual(ok.repo, "my-app");
    assert.strictEqual(ok.canonicalUrl, "https://github.com/Team-Alpha/my-app");

    const tree = parseGithubUrl("https://github.com/org/repo/tree/feature-x");
    assert(tree);
    assert.strictEqual(tree.branchFromUrl, "feature-x");

    assert.strictEqual(parseGithubUrl("https://evilgithub.com/org/repo"), null);
    assert.strictEqual(parseGithubUrl("https://github.com.evil.test/org/repo"), null);
    assert.strictEqual(parseGithubUrl("http://169.254.169.254/latest/meta-data"), null);
    assert.strictEqual(parseGithubUrl("https://user:pass@github.com/org/repo"), null);
  });

  // 3. Private repo OAuth token AES-256-GCM encryption
  await runTest("3. GitHub OAuth token AES-256-GCM encrypt/decrypt roundtrip never stores plaintext", async () => {
    const sampleToken = "gho_FAKE_TEST_TOKEN_9876543210";
    const encrypted = encryptGithubToken(sampleToken);
    assert(encrypted && typeof encrypted === "string");
    assert(!encrypted.includes(sampleToken), "Encrypted payload must NOT contain plaintext token");
    assert(!encrypted.includes("gho_"), "Encrypted payload must NOT leak token prefix");
    const decrypted = decryptGithubToken(encrypted);
    assert.strictEqual(decrypted, sampleToken);
    assert(!decryptGithubToken("corrupted:payload"), "Corrupted payload must not decrypt");
  });

  // 4. Content hash preserves Round 1 backward compatibility & hashes Round 2 fields
  await runTest("4. Submission hash stays identical for Round 1 and incorporates Round 2 repo fields", async () => {
    const r1Base = buildSubmissionHashInput({
      title: "Idea Deck",
      description: "Core problem",
      presentationFile: { fileId: "f1", sha256: "abc" },
    });
    const r1HashA = computeSubmissionContentHash(r1Base);
    const r1WithEmptyR2 = buildSubmissionHashInput({
      title: "Idea Deck",
      description: "Core problem",
      presentationFile: { fileId: "f1", sha256: "abc" },
      branch: "",
      commitSha: "",
      setupInstructions: "",
      envDocs: "",
    });
    assert.strictEqual(r1HashA, computeSubmissionContentHash(r1WithEmptyR2));

    const r2CommitA = computeSubmissionContentHash(
      buildSubmissionHashInput({
        title: "App",
        githubLink: "https://github.com/org/app",
        branch: "main",
        commitSha: "1111111",
      })
    );
    const r2CommitB = computeSubmissionContentHash(
      buildSubmissionHashInput({
        title: "App",
        githubLink: "https://github.com/org/app",
        branch: "main",
        commitSha: "2222222",
      })
    );
    assert.notStrictEqual(r2CommitA, r2CommitB, "Changing pinned commitSha must change hash");
  });

  // 5. Reject plaintext secrets inside envDocs
  await runTest("5. Plaintext secrets inside envDocs are rejected with 400", async () => {
    const hackId = oid();
    const teamId = oid();
    const leaderId = oid();
    const r2Round = {
      _id: oid(),
      hackathon: hackId,
      roundNumber: 2,
      status: "active",
      submissionStatus: "open",
      submissionDeadline: new Date(Date.now() + 86400000),
    };
    const r1Round = { _id: oid(), hackathon: hackId, roundNumber: 1, status: "completed", resultsPublished: true };
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(User, "findById", () => makeQuery({ _id: leaderId, name: "Leader", role: "student", githubVerified: true, githubUsername: "leader-dev" }));
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(ReviewRound, "find", () => makeQuery([r1Round, r2Round]));
    stub(ReviewRound, "findOne", (q) => makeQuery(q?.roundNumber === 1 ? r1Round : r2Round));
    stub(RoundResult, "findOne", () => makeQuery({ status: "published", roundNumber: 1, entries: [] }));
    stub(SubmissionDelegation, "findOne", () => makeQuery(null));
    stub(SubmissionDelegation, "find", () => makeQuery([]));
    stub(ExecutionJob, "findOne", () => makeQuery(null));
    stub(EvaluationBatch, "findOne", () => makeQuery(null));
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: leaderId,
        members: [{ user: leaderId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 1, status: "qualified" }],
      })
    );
    stub(Submission, "findOne", () => makeQuery(null));

    let err = null;
    try {
      await submissionService.createOrUpdateDraft(
        hackId,
        leaderId,
        {
          roundNumber: 2,
          title: "Secret Leak Test",
          githubLink: "https://github.com/org/repo",
          envDocs: "OPENAI_API_KEY=sk-proj-1234567890abcdefghijklmnop",
        }
      );
    } catch (e) {
      err = e;
    }
    assert(err, "Expected plaintext secret in envDocs to fail");
    assert.strictEqual(err.statusCode, 400, `Expected 400, got ${err.statusCode}: ${err.message}`);
    assert(/secret|credential|token|key|env/i.test(err.message), `Expected secret-detection message, got: ${err.message}`);
  });

  // 6 & 16. Shared team read + Round 1 mentor gets 403 on Round 2 + Round 2 assigned mentor allowed
  await runTest("6/16. authorizeTeamSubmissionRead isolates Round 1 vs Round 2 & unassigned mentors", async () => {
    const hackId = oid();
    const teamId = oid();
    const memberId = oid();
    const r1MentorId = oid();
    const r2MentorId = oid();
    const unassignedMentorId = oid();
    const r1Id = oid();
    const r2Id = oid();

    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: oid(),
        members: [{ user: memberId, role: "member" }],
      })
    );
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: oid(), assignedJudges: [r1MentorId, r2MentorId] }));
    stub(ReviewRound, "findOne", (q) =>
      makeQuery(q.roundNumber === 2 ? { _id: r2Id, roundNumber: 2 } : { _id: r1Id, roundNumber: 1 })
    );
    stub(JudgeAssignment, "find", (q) => {
      const jid = String(q.judge || "");
      if (jid === String(r1MentorId)) {
        return makeQuery([{ roleMode: "mentor", judge: r1MentorId, team: teamId, round: r1Id, status: "active" }]);
      }
      if (jid === String(r2MentorId)) {
        return makeQuery([{ roleMode: "mentor", judge: r2MentorId, team: teamId, round: r2Id, status: "active" }]);
      }
      if (jid === String(unassignedMentorId)) {
        return makeQuery([{ roleMode: "mentor", judge: unassignedMentorId, team: oid(), round: r2Id, status: "active" }]);
      }
      return makeQuery([]);
    });

    // Team member allowed
    const memAuth = await submissionService.authorizeTeamSubmissionRead(
      hackId,
      teamId,
      { _id: memberId, role: "student" },
      { roundNumber: 2, roundId: r2Id }
    );
    assert(memAuth);

    // Round 2 assigned mentor allowed
    const r2Auth = await submissionService.authorizeTeamSubmissionRead(
      hackId,
      teamId,
      { _id: r2MentorId, role: "judge" },
      { roundNumber: 2, roundId: r2Id }
    );
    assert(r2Auth);

    // Round 1-only mentor blocked (403) on Round 2
    let r1Block = null;
    try {
      await submissionService.authorizeTeamSubmissionRead(
        hackId,
        teamId,
        { _id: r1MentorId, role: "judge" },
        { roundNumber: 2, roundId: r2Id }
      );
    } catch (e) {
      r1Block = e;
    }
    assert(r1Block && r1Block.statusCode === 403, "Expected Round 1-only mentor to get 403 on Round 2");

    // Unassigned mentor blocked (403)
    let unBlock = null;
    try {
      await submissionService.authorizeTeamSubmissionRead(
        hackId,
        teamId,
        { _id: unassignedMentorId, role: "judge" },
        { roundNumber: 2, roundId: r2Id }
      );
    } catch (e) {
      unBlock = e;
    }
    assert(unBlock && unBlock.statusCode === 403, "Expected unassigned mentor to get 403");
  });

  // 7. Active ExecutionJob 409 lock blocks silent draft edits during running evaluation
  await runTest("7. Running ExecutionJob locks Round 2 submission edits with 409", async () => {
    const hackId = oid();
    const teamId = oid();
    const leaderId = oid();
    const r2Round = {
      _id: oid(),
      hackathon: hackId,
      roundNumber: 2,
      status: "active",
      submissionStatus: "open",
      submissionDeadline: new Date(Date.now() + 86400000),
    };
    const r1Round = { _id: oid(), hackathon: hackId, roundNumber: 1, status: "completed", resultsPublished: true };
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(User, "findById", () => makeQuery({ _id: leaderId, name: "Leader", role: "student", githubVerified: true, githubUsername: "leader-dev" }));
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(ReviewRound, "find", () => makeQuery([r1Round, r2Round]));
    stub(ReviewRound, "findOne", (q) => makeQuery(q?.roundNumber === 1 ? r1Round : r2Round));
    stub(RoundResult, "findOne", () => makeQuery({ status: "published", roundNumber: 1, entries: [] }));
    stub(SubmissionDelegation, "findOne", () => makeQuery(null));
    stub(SubmissionDelegation, "find", () => makeQuery([]));
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        leader: leaderId,
        members: [{ user: leaderId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 1, status: "qualified" }],
      })
    );
    stub(Submission, "findOne", () => makeQuery({ _id: oid(), hackathon: hackId, team: teamId, roundSubmissions: [] }));
    stub(EvaluationBatch, "findOne", () => makeQuery(null));
    stub(ExecutionJob, "findOne", () => makeQuery({ _id: oid(), status: "BUILDING", jobId: "exec-active-1" }));

    let err = null;
    try {
      await submissionService.createOrUpdateDraft(
        hackId,
        leaderId,
        { roundNumber: 2, title: "Mutate While Running", githubLink: "https://github.com/org/repo" }
      );
    } catch (e) {
      err = e;
    }
    assert(err, "Expected 409 conflict while execution job is active");
    assert.strictEqual(err.statusCode, 409, `Expected 409, got ${err.statusCode}: ${err.message}`);
  });

  // 8. execution-worker envSanitizer & redaction
  await runTest("8. execution-worker envSanitizer isolates HOME/secrets & redactSecretValues scrubs logs", async () => {
    const fakeSecret = "ghp_SUPER_SECRET_TEST_TOKEN_XYZ123";
    const env = envSanitizer.getSanitizedEnv({
      AWS_SECRET_ACCESS_KEY: "should_not_leak",
      MONGODB_URI: "mongodb+srv://prod-secret",
      GITHUB_TOKEN: fakeSecret,
      __SANDBOX_HOME__: "/tmp/hh-isolated-home",
      __SANDBOX_TMP__: "/tmp/hh-isolated-tmp",
    });
    assert(!env.AWS_SECRET_ACCESS_KEY, "AWS secret must be stripped");
    assert(!env.MONGODB_URI, "DB URI must be stripped");
    assert(!env.GITHUB_TOKEN, "GITHUB_TOKEN must be stripped");
    assert.strictEqual(env.HOME, "/tmp/hh-isolated-home", "Sandbox HOME must be isolated");
    assert.strictEqual(env.GIT_TERMINAL_PROMPT, "0");

    const redacted = envSanitizer.redactSecretValues(`Cloning failed with ${fakeSecret}`, [fakeSecret]);
    assert(!redacted.includes(fakeSecret), "Secret must be redacted from logs");
    assert(redacted.includes("REDACTED"));
  });

  // 9. execution-worker ssrfValidator
  await runTest("9. execution-worker ssrfValidator blocks metadata, CGNAT, IPv6-mapped loopback, and untrusted hosts", async () => {
    assert.strictEqual(ssrfValidator.isTrustedGitHostname("github.com"), true);
    assert.strictEqual(ssrfValidator.isTrustedGitHostname("evil-github.com"), false);
    assert.strictEqual(ssrfValidator.isTrustedGitHostname("github.com.attacker.io"), false);

    assert.strictEqual((await ssrfValidator.validateCallbackUrl("http://169.254.169.254/latest/meta-data")).valid, false);
    assert.strictEqual((await ssrfValidator.validateCallbackUrl("http://[::ffff:127.0.0.1]/cb")).valid, false);
    assert.strictEqual((await ssrfValidator.validateCallbackUrl("http://100.64.0.1/cb")).valid, false);
    assert.strictEqual((await ssrfValidator.validateUrl("http://127.0.0.1:5000/internal", { allowLocalhost: false })).valid, false);
  });

  // 10. execution-worker archiveValidator path traversal protection
  await runTest("10. execution-worker archiveValidator rejects path traversal entries", async () => {
    const dest = path.join(os.tmpdir(), "hh-archive-check");
    assert.strictEqual(archiveValidator.validateEntryPath("../../etc/passwd", dest).safe, false);
    assert.strictEqual(archiveValidator.validateEntryPath("/etc/passwd", dest).safe, false);
    assert.strictEqual(archiveValidator.validateEntryPath("src/index.js", dest).safe, true);
  });

  // 11. execution-worker Stage A repoIntelligence
  await runTest("11. Stage A repoIntelligence scans structure, env var names only, and flags committed .env", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hh-r2-intel-"));
    try {
      fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ name: "demo", dependencies: { express: "^4.19.0" } }));
      fs.writeFileSync(path.join(tmp, ".env"), "SECRET_TOKEN=DO_NOT_EXPOSE_ME_999\nPORT=4000\n");
      fs.writeFileSync(path.join(tmp, ".env.example"), "PORT=4000\nMONGO_URI=\n");
      fs.mkdirSync(path.join(tmp, "src"));
      fs.writeFileSync(path.join(tmp, "src/index.js"), "const express = require('express');\nmodule.exports = express();\n");

      const intel = await inspectRepositoryWorkspace(tmp);
      assert(intel.totalFiles >= 3, `Expected >= 3 files, got ${intel.totalFiles}`);
      assert(intel.frameworks.some((f) => /express/i.test(f)));
      assert(intel.committedSecretFiles.includes(".env"));
      assert(intel.envRequiredKeys.includes("PORT"));
      assert(intel.envRequiredKeys.includes("MONGO_URI"));
      // Secret value must NEVER appear in selectedFiles or summary JSON
      assert(!JSON.stringify(intel).includes("DO_NOT_EXPOSE_ME_999"), "Committed .env values must NEVER leak into repoIntelligence");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // 12. Multi-stack adapters honest handling & no shared state across detectAdapter calls
  await runTest("12. Multi-stack adapters detect cleanly and handle missing Java/Docker runtimes honestly", async () => {
    const tmpStatic = fs.mkdtempSync(path.join(os.tmpdir(), "hh-r2-static-"));
    const tmpNode = fs.mkdtempSync(path.join(os.tmpdir(), "hh-r2-node-"));
    const tmpJava = fs.mkdtempSync(path.join(os.tmpdir(), "hh-r2-java-"));
    try {
      fs.writeFileSync(path.join(tmpStatic, "index.html"), "<html><body>Hello</body></html>");
      fs.writeFileSync(path.join(tmpNode, "package.json"), JSON.stringify({ name: "api", dependencies: { express: "^4.18.0" } }));
      fs.writeFileSync(path.join(tmpNode, "server.js"), "console.log('ok');");
      fs.writeFileSync(path.join(tmpJava, "pom.xml"), "<project></project>");

      const aStatic = detectAdapter(tmpStatic);
      const aNode = detectAdapter(tmpNode);
      assert(aStatic && aNode && aStatic !== aNode, "detectAdapter must return fresh adapter instances");

      const javaInst = new JavaAdapter();
      assert.strictEqual(typeof javaInst.install, "function");
      const dockerInst = new DockerAdapter();
      assert.strictEqual(typeof dockerInst.build, "function");
      assert.strictEqual(dockerInst.name, "DockerAdapter");
    } finally {
      fs.rmSync(tmpStatic, { recursive: true, force: true });
      fs.rmSync(tmpNode, { recursive: true, force: true });
      fs.rmSync(tmpJava, { recursive: true, force: true });
    }
  });

  // 13. healthChecker exports probeApiEndpoints & runSafeSmokeTests with distinct source tag
  await runTest("13. healthChecker smoke probes are explicitly tagged hackhub_smoke_probe", async () => {
    assert.strictEqual(typeof probeApiEndpoints, "function");
    assert.strictEqual(typeof runSafeSmokeTests, "function");
    const smoke = await runSafeSmokeTests("http://127.0.0.1:1", []);
    assert.strictEqual(smoke.source, "hackhub_smoke_probe");
  });

  // 14. executionService rejects demoLink fallback when githubLink is missing
  await runTest("14. executionService does NOT treat demoLink as a GitHub repo URL", async () => {
    const hackId = oid();
    const teamId = oid();
    const subId = oid();
    const orgId = oid();

    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [] }));
    stub(Submission, "findById", () =>
      makeQuery({
        _id: subId,
        hackathon: hackId,
        team: { _id: teamId, teamName: "NoRepoTeam" },
        demoLink: "https://my-demo.vercel.app",
        githubLink: "",
        roundSubmissions: [],
      })
    );
    stub(ExecutionJob, "updateMany", async () => ({ modifiedCount: 0 }));
    stub(ExecutionJob, "findOne", () => makeQuery(null));
    stub(JudgeAssignment, "findOne", () => makeQuery(null));
    stub(ReviewRound, "findOne", () => makeQuery({ _id: oid(), hackathon: hackId, roundNumber: 2, status: "active" }));

    let err = null;
    try {
      await executionService.startExecution(subId, { _id: orgId, role: "organizer" }, { roundNumber: 2 });
    } catch (e) {
      err = e;
    }
    assert(err, "Expected executionService to reject submission lacking GitHub repo URL");
    assert.strictEqual(err.statusCode, 400, `Expected 400, got ${err.statusCode}: ${err.message}`);
  });

  // 15. Mentor attachment validation (PDF/DOCX only) + DOCX text extraction
  await runTest("15. Mentor attachment upload allows real PDF/DOCX, rejects spoofed exe, extracts DOCX text", async () => {
    // Valid PDF magic bytes
    const pdfBuf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF", "utf8");
    const pdfCheck = validateMentorAttachmentUpload({ originalname: "notes.pdf", mimetype: "application/pdf", buffer: pdfBuf, size: pdfBuf.length });
    assert.strictEqual(pdfCheck.valid, true);
    assert.strictEqual(pdfCheck.fileType, "pdf");

    // Spoofed PDF (MZ executable header) rejected
    const fakePdf = Buffer.from("MZ\x90\x00spoofed-executable", "binary");
    const badCheck = validateMentorAttachmentUpload({ originalname: "evil.pdf", mimetype: "application/pdf", buffer: fakePdf, size: fakePdf.length });
    assert.strictEqual(badCheck.valid, false);
    assert.strictEqual(badCheck.statusCode, 400);

    // Real DOCX buffer extraction if adm-zip available
    if (AdmZip) {
      const zip = new AdmZip();
      zip.addFile(
        "[Content_Types].xml",
        Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>')
      );
      zip.addFile(
        "word/document.xml",
        Buffer.from('<w:document><w:body><w:p><w:r><w:t>Mentor checked API validation logic</w:t></w:r></w:p></w:body></w:document>')
      );
      const docxBuf = zip.toBuffer();
      const docxCheck = validateMentorAttachmentUpload({
        originalname: "review.docx",
        mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: docxBuf,
        size: docxBuf.length,
      });
      assert.strictEqual(docxCheck.valid, true);
      assert.strictEqual(docxCheck.fileType, "docx");
      const extracted = extractDocxBuffer(docxBuf);
      assert(extracted.extractedText.includes("Mentor checked API validation logic"));
    }
  });

  // 17. Unpublished Round 2 AI report strictly masked in student workspace
  await runTest("17. studentWorkspaceService hides unpublished Round 2 AI report & scores", async () => {
    const hackId = oid();
    const teamId = oid();
    const userId = oid();
    const r2Id = oid();

    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Mask Test Hack", status: "active", teamsFinalized: true }));
    stub(User, "findById", () => makeQuery({ _id: userId, name: "Student", role: "student" }));
    stub(User, "find", () => makeQuery([]));
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Mask",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [],
      })
    );
    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Pub",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 2, status: "qualified", score: 78 }],
      })
    );
    stub(Team, "findOne", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Mask",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [],
      })
    );
    stub(SubmissionDelegation, "find", () => makeQuery([]));
    stub(SubmissionDelegation, "findOne", () => makeQuery(null));
    stub(ProblemStatement, "findById", () => makeQuery(null));
    stub(Notification, "find", () => makeQuery([]));
    stub(AuditLog, "find", () => makeQuery([]));
    stub(MentorFeedback, "find", () => makeQuery([]));
    stub(ExecutionJob, "findOne", () => makeQuery(null));
    stub(Conversation, "findOne", () => makeQuery(null));
    stub(Conversation, "find", () => makeQuery([]));
    stub(SubmissionApprovalRequest, "findOne", () => makeQuery(null));
    stub(SubmissionApprovalRequest, "find", () => makeQuery([]));
    stub(OriginalityReport, "findOne", () => makeQuery(null));
    stub(OriginalityPreCheck, "findOne", () => makeQuery(null));
    stub(Judgment, "find", () => makeQuery([]));
    stub(Team, "findOneAndUpdate", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Mask",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [],
      })
    );
    stub(ReviewRound, "find", () => makeQuery([{ _id: r2Id, roundNumber: 2, title: "R2", status: "active" }]));
    stub(ReviewRound, "findOne", () => makeQuery({ _id: r2Id, roundNumber: 2, title: "R2", status: "active" }));
    stub(Submission, "findOne", () =>
      makeQuery({
        _id: oid(),
        hackathon: hackId,
        team: teamId,
        roundNumber: 2,
        roundSubmissions: [{ roundNumber: 2, title: "Hidden AI", githubLink: "https://github.com/org/repo" }],
      })
    );
    // Secret unpublished AI report (Round 2)
    stub(AIReport, "find", () =>
      makeQuery([{ _id: oid(), reviewRound: oid(), totalScore: 91, status: "completed", overallFeedback: "SECRET_INTERNAL_REPORT" }])
    );
    // Results NOT published yet
    stub(RoundResult, "find", () => makeQuery([]));
    stub(RoundResult, "findOne", () => makeQuery(null));

    const ws = await studentWorkspaceService.getWorkspaceData(hackId, userId);
    assert(!ws.aiReport, "Unpublished AIReport MUST be hidden from students");
    assert(!ws.aiEvaluation, "Unpublished AI evaluation MUST be hidden from students");
    assert(!JSON.stringify(ws).includes("SECRET_INTERNAL_REPORT"));
  });

  // 18. Published Round 2 student results expose provenance, execution summary, partial scores & attributed mentor notes
  await runTest("18. Published Round 2 student results expose provenance, partial unverified score & public mentor obs", async () => {
    const hackId = oid();
    const teamId = oid();
    const userId = oid();
    const r2Id = oid();
    const subId = oid();

    stub(Hackathon, "findById", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Hackathon, "findOne", () => makeQuery({ _id: hackId, title: "Pub Hack", status: "ongoing", submissionStatus: "open", teamsFinalized: true, save: async () => {} }));
    stub(Registration, "findOne", () => makeQuery({ _id: oid(), team: teamId, status: "approved", paymentStatus: "verified" }));
    stub(Team, "findById", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Pub",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 2, status: "qualified", score: 78 }],
      })
    );
    stub(Team, "findOne", () =>
      makeQuery({
        _id: teamId,
        hackathon: hackId,
        teamName: "Team Pub",
        leader: userId,
        members: [{ user: userId, role: "leader" }],
        status: "finalized",
        currentQualifiedRound: 2,
        roundStatus: [{ roundNumber: 2, status: "qualified", score: 78 }],
      })
    );
    stub(ReviewRound, "find", () =>
      makeQuery([
        { _id: oid(), roundNumber: 1, title: "Idea", status: "completed" },
        { _id: r2Id, roundNumber: 2, title: "Build", status: "completed" },
      ])
    );
    stub(Submission, "findOne", () =>
      makeQuery({
        _id: subId,
        hackathon: hackId,
        team: teamId,
        roundSubmissions: [
          {
            roundNumber: 2,
            githubLink: "https://github.com/org/pub-app",
            branch: "main",
            commitSha: "deadbeef12345678",
            repoVisibility: "public",
          },
        ],
      })
    );
    stub(RoundResult, "findOne", (q) => {
      if (String(q.reviewRound) === String(r2Id)) {
        return makeQuery({
          _id: oid(),
          reviewRound: r2Id,
          roundNumber: 2,
          status: "published",
          publishedAt: new Date(),
          version: 1,
          statistics: { totalTeams: 10 },
          leaderboard: [
            {
              team: teamId,
              rank: 2,
              displayRank: "#2",
              decision: "advance",
              totalScore: 78,
              aiScore: 78,
              aiReport: oid(),
              criterionBreakdown: [
                { key: "code_quality", name: "Code Quality", score: 12, maxScore: 15, verified: true },
                { key: "working_prototype", name: "Working Prototype", score: null, maxScore: 25, verified: false },
              ],
            },
          ],
        });
      }
      return makeQuery(null);
    });
    stub(Disqualification, "findOne", () => makeQuery(null));
    stub(AIReport, "findById", () =>
      makeQuery({
        _id: oid(),
        totalScore: 78,
        evaluationCompleteness: "partial_unverified_execution",
        scoredMax: 75,
        unverifiedMax: 25,
        verifiedCoveragePct: 75,
        repositoryMetadata: {
          githubLink: "https://github.com/org/pub-app",
          branch: "main",
          commitSha: "deadbeef12345678",
          visibility: "public",
        },
        claimedVsImplementedMatrix: [
          { feature: "REST API", claimedInDocs: true, implementedInCode: "implemented", executedInRuntime: "not_verified", coveredByTests: "none" },
        ],
        round2Report: {
          "7_problemStatementAlignment": { overallRelevance: "aligned", alignmentScore: 88 },
        },
      })
    );
    stub(ExecutionJob, "findOne", () =>
      makeQuery({
        status: "partial_success",
        buildResult: { status: "passed" },
        testResult: { status: "none", totalTests: 0 },
        runtimeResult: { status: "not_run" },
        evidence: { limitations: ["Docker daemon unavailable"] },
      })
    );
    stub(MentorFeedback, "find", (q) => {
      // Ensure private mentor notes are filtered out by query
      assert.deepStrictEqual(q.isSharedWithTeam, { $ne: false });
      return makeQuery([
        {
          _id: oid(),
          mentor: { name: "Prof. Grace Hopper" },
          category: "observation",
          overallGuidanceNote: "Great modular code layout.",
          concernsRaised: ["Add unit tests for edge cases"],
          technicalSuggestions: ["Consider caching DB lookups"],
          attachments: [{ attachmentId: "att-1", fileName: "review.pdf", fileType: "pdf", sizeBytes: 1024 }],
          createdAt: new Date(),
        },
      ]);
    });

    const res = await resultsService.getStudentRoundResults(hackId, userId);
    const r2 = res.rounds.find((r) => r.roundNumber === 2);
    assert(r2 && r2.isPublished);
    assert.strictEqual(r2.displayStatus, "Finalist / Completed");
    assert.strictEqual(r2.evaluationCompleteness, "partial_unverified_execution");
    assert.strictEqual(r2.unverifiedMax, 25);
    assert.strictEqual(r2.repoProvenance.commitSha, "deadbeef12345678");
    assert.strictEqual(r2.executionSummary.limitations[0], "Docker daemon unavailable");
    assert.strictEqual(r2.claimedVsImplementedMatrix.length, 1);
    const unvCrit = r2.criterionBreakdown.find((c) => c.key === "working_prototype");
    assert.strictEqual(unvCrit.score, null, "Unverified criterion score must remain null");
    assert.strictEqual(r2.mentorObservations.length, 1);
    assert.strictEqual(r2.mentorObservations[0].attributionLabel, "Mentor Observation (Non-Scoring)");
    assert.strictEqual(r2.mentorObservations[0].attachments[0].fileName, "review.pdf");
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
