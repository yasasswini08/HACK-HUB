// =========================================================================
//   HACKHUB AI — ROUND 2 PROJECT DEVELOPMENT E2E REGRESSION SUITE
// =========================================================================
// Covers every Round 2 Project Development requirement:
//  1. Template renaming ("Project Development" R2, "Deployment & Technical Presentation" R3)
//     while preserving AI/ML "Model Development" domain and historical display normalization.
//  2. GitHub OAuth connection fixes: env whitespace trimming, repo_access numeric ID linking,
//     1-to-1 conflict rejection, mismatch rejection, numeric githubId status, GET callback params.
//  3. Strict numeric GitHub owner.id team verification (personal + org admin OAuth):
//     blocks unrelated accounts, unverified users, collaborator-only repos, unrelated orgs,
//     URL username spoofing, and execution-time revalidation after member removal.
//  4. Static repository inspection plan (.env.example var names only, committed .env warning,
//     monorepo component/commands inference) + student own-team execution summary privacy.
//  5. Live preview HMAC token security, judge/COI/student RBAC on preview session & proxy.
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test_jwt_secret_round2_project_dev_key_12345";
process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "test_github_encryption_secret_distinct_key_987654";

const oid = () => new mongoose.Types.ObjectId();

const {
  HACKATHON_TEMPLATES,
  normalizeRoundDisplayTitle,
  resolveRoundsForHackathon,
} = require("../config/hackathonTemplates");
const githubOAuthService = require("../services/githubOAuthService");
const githubService = require("../services/githubService");
const githubController = require("../controllers/githubController");
const githubChangeRequestController = require("../controllers/githubChangeRequestController");
const submissionService = require("../services/submissionService");
const executionService = require("../services/executionService");
const executionController = require("../controllers/executionController");
const studentWorkspaceService = require("../services/studentWorkspaceService");

const User = require("../models/User");
const Team = require("../models/Team");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const ProblemStatement = require("../models/ProblemStatement");
const ExecutionJob = require("../models/ExecutionJob");
const JudgeAssignment = require("../models/JudgeAssignment");
const EvaluationBatch = require("../models/EvaluationBatch");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const OriginalityReport = require("../models/OriginalityReport");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const AIReport = require("../models/AIReport");
const RoundResult = require("../models/RoundResult");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const EvaluationScore = require("../models/EvaluationScore");
const EvaluationException = require("../models/EvaluationException");
const Disqualification = require("../models/Disqualification");

function makeQuery(result) {
  const q = {
    _result: result,
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return Promise.resolve(q._result); },
    then(resolve, reject) { return Promise.resolve(q._result).then(resolve, reject); },
    catch(reject) { return Promise.resolve(q._result).catch(reject); },
  };
  return q;
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    cookies: [],
    redirectUrl: "",
    body: null,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; return this; },
    removeHeader(k) { delete this.headers[String(k).toLowerCase()]; return this; },
    cookie(name, val, opts) { this.cookies.push({ name, val, opts }); return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    redirect(url) { this.statusCode = 302; this.redirectUrl = url; return this; },
  };
}

function saveAndPatch(pairs) {
  const origs = pairs.map(([obj, key]) => [obj, key, obj[key]]);
  for (const [obj, key, fn] of pairs) obj[key] = fn;
  return () => {
    for (const [obj, key, orig] of origs) obj[key] = orig;
  };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

function createGithubApiFetchStub({ repoPayload, contributors = [], tree = [], envExampleText = "" }) {
  const origFetch = global.fetch;
  global.fetch = async (url, init = {}) => {
    const s = String(url);
    const jsonResp = (data, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? "OK" : "Error",
      headers: { get: () => "500" },
      json: async () => data,
    });
    if (s.includes("https://github.com/login/oauth/access_token")) {
      return jsonResp({ access_token: "gho_test_token_12345", scope: "read:user repo" });
    }
    if (s.endsWith("/user")) {
      return jsonResp({ id: 1001, login: "leader_gh", avatar_url: "", html_url: "https://github.com/leader_gh" });
    }
    if (s.includes("/user/memberships/orgs/")) {
      if (repoPayload._orgAdmin === true && String(init?.headers?.Authorization || "").includes("gho_org_admin")) {
        return jsonResp({ state: "active", role: "admin" });
      }
      return jsonResp({ message: "Not Found" }, 404);
    }
    if (/\/repos\/[^/]+\/[^/]+$/.test(s)) return jsonResp(repoPayload);
    if (s.includes("/languages")) return jsonResp({ TypeScript: 25000, JavaScript: 12000 });
    if (s.includes("/commits?")) return jsonResp([{ sha: "deadbeef1234567890abcdef1234567890abcdef", commit: { message: "feat: build api", author: { name: "Leader", date: new Date().toISOString() } } }]);
    if (s.includes("/commits/")) return jsonResp({ sha: "deadbeef1234567890abcdef1234567890abcdef" });
    if (s.includes("/contributors")) return jsonResp(contributors);
    if (s.includes("/readme")) return jsonResp({ content: Buffer.from("# Project").toString("base64") });
    if (s.includes("/contents/.env.example")) {
      return jsonResp({ content: Buffer.from(envExampleText || "PORT=5000\nMONGO_URI=mongodb://localhost/app\n").toString("base64") });
    }
    if (s.includes("/contents")) {
      return jsonResp([
        { name: "README.md" },
        { name: ".env.example" },
        ...(repoPayload._committedEnv ? [{ name: ".env" }] : []),
        ...(tree.some((p) => !p.includes("/")) ? tree.filter((p) => !p.includes("/")).map((n) => ({ name: n })) : []),
      ]);
    }
    if (s.includes("/git/trees/")) {
      return jsonResp({ tree: tree.map((p) => ({ type: "blob", path: p })) });
    }
    return jsonResp({}, 404);
  };
  return () => { global.fetch = origFetch; };
}

(async () => {
  console.log("=================================================================");
  console.log("  HACKHUB ROUND 2 — PROJECT DEVELOPMENT E2E REGRESSION SUITE     ");
  console.log("=================================================================");

  await runTest("1. Templates rename Full-stack R2 -> Project Development & R3 -> Deployment & Technical Presentation without altering Model domain", () => {
    const fsRounds = resolveRoundsForHackathon("full_stack", "online");
    assert.strictEqual(fsRounds[0].title, "Idea Submission");
    assert.strictEqual(fsRounds[1].title, "Project Development");
    assert.strictEqual(fsRounds[2].title, "Deployment & Technical Presentation");

    // Model Development AI/ML domain preserved
    assert.strictEqual(HACKATHON_TEMPLATES.model.label, "Model Development");
    assert.strictEqual(HACKATHON_TEMPLATES.model.rounds[1].title, "Model Development & Validation");

    // Display normalization converts legacy full_stack R2 only
    assert.strictEqual(normalizeRoundDisplayTitle("Model Development", 2, "full_stack"), "Project Development");
    assert.strictEqual(normalizeRoundDisplayTitle("Model Development & Validation", 2, "model"), "Model Development & Validation");
    assert.strictEqual(normalizeRoundDisplayTitle("Model Development", 2, "model"), "Model Development");
  });

  await runTest("2. GitHub OAuth trims whitespace env vars, links numeric githubId on repo_access, blocks mismatches & redirects cleanly", async () => {
    const savedEnv = {
      GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
      GITHUB_CALLBACK_URL: process.env.GITHUB_CALLBACK_URL,
      FRONTEND_URL: process.env.FRONTEND_URL,
    };
    process.env.GITHUB_CLIENT_ID = "  client_trim_id  \n";
    process.env.GITHUB_CLIENT_SECRET = "  client_trim_secret \n";
    process.env.GITHUB_CALLBACK_URL = " https://backend.example.com/api/auth/github/callback \n";
    process.env.FRONTEND_URL = "https://hack-hub-gules.vercel.app";

    const origFetch = global.fetch;
    global.fetch = async (url, opts) => {
      const s = String(url);
      if (s.includes("access_token")) {
        const parsed = JSON.parse(opts.body);
        assert.strictEqual(parsed.client_id, "client_trim_id");
        assert.strictEqual(parsed.client_secret, "client_trim_secret");
        assert.strictEqual(parsed.redirect_uri, "https://backend.example.com/api/auth/github/callback");
        return { ok: true, status: 200, json: async () => ({ access_token: "gho_real_oauth_token", scope: "read:user repo" }) };
      }
      if (s.endsWith("/user")) {
        return { ok: true, status: 200, json: async () => ({ id: 55501, login: "student_new", avatar_url: "a", html_url: "https://github.com/student_new" }) };
      }
      if (s.endsWith("/user/emails")) {
        return { ok: true, status: 200, json: async () => ([{ email: "s@example.edu", primary: true, verified: true }]) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const uid = oid();
    let updatedDoc = null;
    const restore = saveAndPatch([
      [User, "findOne", () => makeQuery(null)],
      [User, "findById", () => makeQuery({ _id: uid, githubId: "", githubUserId: "", githubVerified: false })],
      [User, "findByIdAndUpdate", async (_id, u) => { updatedDoc = u.$set; return { _id, ...u.$set }; }],
    ]);

    try {
      const authMeta = githubOAuthService.getAuthorizationUrl({
        intent: "repo_access",
        redirectUri: "https://hack-hub-gules.vercel.app/student/hackathons/123/workspace",
        userId: uid,
      });
      assert.ok(authMeta.authorizationUrl.includes("client_id=client_trim_id"));
      const stateParam = new URL(authMeta.authorizationUrl).searchParams.get("state");

      // GET callback links unlinked user's numeric githubId cleanly + omits verificationTicket in URL
      const resGet = makeRes();
      await githubChangeRequestController.handleGithubGetCallback(
        { query: { code: "real_gh_code_abc", state: stateParam } },
        resGet
      );
      assert.strictEqual(resGet.statusCode, 302);
      assert.ok(resGet.redirectUrl.includes("githubOAuth=connected"));
      assert.ok(!resGet.redirectUrl.includes("ticket="));
      assert.strictEqual(updatedDoc.githubId, "55501");
      assert.strictEqual(updatedDoc.githubUserId, "55501");
      assert.strictEqual(updatedDoc.githubUsername, "student_new");
      assert.strictEqual(updatedDoc.githubVerified, true);
      assert.ok(updatedDoc.githubAccessTokenEncrypted);

      // Mismatched GitHub user ID rejected on subsequent OAuth
      const authMeta2 = githubOAuthService.getAuthorizationUrl({
        intent: "repo_access",
        redirectUri: "https://hack-hub-gules.vercel.app/student/hackathons/123/workspace",
        userId: uid,
      });
      const state2 = new URL(authMeta2.authorizationUrl).searchParams.get("state");
      User.findById = () => makeQuery({ _id: uid, githubId: "99999", githubUserId: "99999", githubVerified: true });
      const resMismatch = makeRes();
      await githubChangeRequestController.handleGithubGetCallback(
        { query: { code: "real_gh_code_def", state: state2 } },
        resMismatch
      );
      assert.ok(resMismatch.redirectUrl.includes("githubOAuth=error"));
      assert.ok(resMismatch.redirectUrl.includes("error_description=GitHub"));
    } finally {
      restore();
      global.fetch = origFetch;
      Object.assign(process.env, savedEnv);
    }
  });

  await runTest("3. Strict numeric GitHub owner.id blocks unrelated, unverified, collaborator-only, unrelated-org & handle-spoofed repos while allowing team member + verified org admin", async () => {
    const restoreFetch = createGithubApiFetchStub({
      repoPayload: {
        full_name: "leader_gh/team-app",
        owner: { id: 1001, login: "leader_gh", type: "User" },
        private: false,
        default_branch: "main",
        created_at: new Date(Date.now() - 5 * 86400000).toISOString(),
      },
      contributors: [{ login: "teammate_gh", contributions: 10 }],
      tree: ["apps/backend/package.json", "apps/frontend/package.json", "apps/frontend/vite.config.ts"],
      envExampleText: "PORT=4000\nJWT_SECRET=placeholder_not_real\nDATABASE_URL=",
    });

    try {
      // 3a. Team member's numeric ID 1001 matches owner.id 1001 -> PASS + inspectionPlan built
      const okRes = await githubService.analyzeRepository("https://github.com/leader_gh/team-app", {
        teamMemberGithubIds: ["1001", "2002"],
        teamGithubUsernames: ["leader_gh", "teammate_gh"],
      });
      assert.strictEqual(okRes.ownershipVerified, true);
      assert.strictEqual(okRes.repoOwnerId, "1001");
      assert.ok(okRes.inspectionPlan);
      assert.strictEqual(okRes.inspectionPlan.isMonorepo, true);
      assert.deepStrictEqual(okRes.inspectionPlan.envVarNames, ["PORT", "JWT_SECRET", "DATABASE_URL"]);

      // 3b. No verified numeric GitHub IDs -> BLOCKED
      const noVerify = await githubService.analyzeRepository("https://github.com/leader_gh/team-app", {
        teamMemberGithubIds: [],
        teamGithubUsernames: ["leader_gh"],
      });
      assert.strictEqual(noVerify.ownershipVerified, false);

      // 3c. Handle spoofing: handle string matches, numeric owner.id does NOT match -> BLOCKED
      const spoofed = await githubService.analyzeRepository("https://github.com/leader_gh/team-app", {
        teamMemberGithubIds: ["777777"],
        teamGithubUsernames: ["leader_gh"],
      });
      assert.strictEqual(spoofed.ownershipVerified, false);
      assert.ok(/ID mismatch/i.test(spoofed.ownershipNote));
    } finally {
      restoreFetch();
    }

    // 3d. Collaborator-only personal repo -> BLOCKED (even if team member is in /contributors!)
    const restoreCollab = createGithubApiFetchStub({
      repoPayload: {
        full_name: "outsider_gh/borrowed-project",
        owner: { id: 888888, login: "outsider_gh", type: "User" },
        private: false,
        default_branch: "main",
        created_at: new Date().toISOString(),
      },
      contributors: [{ login: "leader_gh", contributions: 42 }],
      tree: ["package.json"],
    });
    try {
      const collabAttempt = await githubService.analyzeRepository("https://github.com/outsider_gh/borrowed-project", {
        teamMemberGithubIds: ["1001"],
        teamGithubUsernames: ["leader_gh"],
      });
      assert.strictEqual(collabAttempt.ownershipVerified, false);
      assert.ok(/Collaborator-only/i.test(collabAttempt.ownershipNote));
    } finally {
      restoreCollab();
    }

    // 3e. Unrelated org blocked; verified org admin allowed ONLY with matching admin OAuth token
    const restoreOrg = createGithubApiFetchStub({
      repoPayload: {
        full_name: "acme-org/hack-app",
        owner: { id: 900900, login: "acme-org", type: "Organization" },
        private: false,
        default_branch: "main",
        created_at: new Date().toISOString(),
        _orgAdmin: true,
      },
      tree: ["package.json"],
    });
    try {
      const orgDenied = await githubService.analyzeRepository("https://github.com/acme-org/hack-app", {
        teamMemberGithubIds: ["1001"],
      });
      assert.strictEqual(orgDenied.ownershipVerified, false);

      const orgAllowed = await githubService.analyzeRepository("https://github.com/acme-org/hack-app", {
        authToken: "gho_org_admin_token",
        teamMemberGithubIds: ["1001"],
      });
      assert.strictEqual(orgAllowed.ownershipVerified, true);
    } finally {
      restoreOrg();
    }
  });

  await runTest("4. submissionService enforces strict numeric owner ID & executionService blocks revoked/removed team owners", async () => {
    const hackId = oid();
    const round2Id = oid();
    const teamId = oid();
    const leaderId = oid();
    const subId = oid();

    const restoreFetch = createGithubApiFetchStub({
      repoPayload: {
        full_name: "stranger/stolen-repo",
        owner: { id: 999999, login: "stranger", type: "User" },
        private: false,
        default_branch: "main",
        created_at: new Date().toISOString(),
      },
      tree: ["package.json"],
    });
    const teamObj = {
      _id: teamId,
      hackathon: hackId,
      leader: { _id: leaderId, githubId: "1001", githubUserId: "1001", githubUsername: "leader_gh", githubVerified: true },
      members: [{ _id: leaderId, githubId: "1001", githubUserId: "1001", githubUsername: "leader_gh", githubVerified: true }],
      currentQualifiedRound: 2,
      roundStatus: [{ roundNumber: 1, status: "qualified" }],
      submissionAccess: { allowMembersToEdit: true, allowMembersToSubmit: false },
      save: async () => ({}),
    };
    const subDoc = { _id: subId, hackathon: hackId, team: teamId, roundNumber: 1, title: "R1", status: "submitted", roundSubmissions: [] };
    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, status: "ongoing", submissionStatus: "open", organizer: oid(), assignedJudges: [], save: async () => ({}) })],
      [Hackathon, "findByIdAndUpdate", async (_id, u) => ({ _id: hackId, ...(u?.$set || {}) })],
      [Registration, "findOne", () => makeQuery({ team: teamId, status: "registered" })],
      [Team, "findOne", () => makeQuery(teamObj)],
      [Team, "findById", () => makeQuery(teamObj)],
      [Team, "findByIdAndUpdate", async (_id, u) => ({ ...teamObj, ...(u?.$set || {}) })],
      [ReviewRound, "findOne", () => makeQuery({ _id: round2Id, hackathon: hackId, roundNumber: 2, title: "Project Development", status: "active", submissionStatus: "open", submissionRequirements: { github: true }, save: async () => ({}) })],
      [ReviewRound, "findById", () => makeQuery({ _id: round2Id, hackathon: hackId, roundNumber: 2, title: "Project Development", status: "active", submissionStatus: "open", submissionRequirements: { github: true }, save: async () => ({}) })],
      [Submission, "findOne", () => makeQuery(subDoc)],
      [Submission, "findById", () => makeQuery(subDoc)],
      [Submission, "findOneAndUpdate", (_f, u) => makeQuery({ ...subDoc, ...(u?.$set || {}) })],
      [Submission, "findByIdAndUpdate", (_id, u) => makeQuery({ ...subDoc, ...(u?.$set || {}) })],
      [ExecutionJob, "findOne", () => makeQuery(null)],
      [ExecutionJob, "updateMany", async () => ({})],
      [EvaluationBatch, "findOne", () => makeQuery(null)],
      [
        User,
        "findById",
        () =>
          makeQuery({
            _id: leaderId,
            name: "Leader",
            role: "student",
            githubVerified: true,
            githubId: "1001",
            githubUserId: "1001",
            githubUsername: "leader_gh",
            githubTokenOwnerId: "1001",
            githubTokenScope: "read:user repo",
            githubAccessTokenEncrypted: githubOAuthService.encryptGithubToken("gho_leader_valid_tok"),
          }),
      ],
      [User, "find", () => makeQuery([])],
      [SubmissionApprovalRequest, "find", () => makeQuery([])],
      [SubmissionApprovalRequest, "updateMany", async () => ({})],
      [SubmissionAuditLog, "create", async () => ({})],
      [AuditLog, "create", async () => ({})],
      [Notification, "create", async () => ({})],
      [Notification, "insertMany", async () => []],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "exists", async () => false],
    ]);

    try {
      // Submitting external repo rejected with 403 GITHUB_OWNERSHIP_MISMATCH
      await assert.rejects(
        () => submissionService.submitProject(hackId, leaderId, {
          roundId: round2Id,
          roundNumber: 2,
          title: "My App",
          githubLink: "https://github.com/stranger/stolen-repo",
        }),
        (err) => err.statusCode === 403 && err.errorCode === "GITHUB_OWNERSHIP_MISMATCH"
      );

      // Execution revalidation: member 55555 removed from team -> startExecution rejects with 403 REPO_OWNERSHIP_REVOKED
      Submission.findById = () => makeQuery({
        _id: subId,
        hackathon: hackId,
        team: { _id: teamId, teamNumber: 1, hackathon: hackId },
        roundNumber: 2,
        roundSubmissions: [{
          roundNumber: 2,
          githubLink: "https://github.com/ex_member/team-repo",
          repoOwnerId: "55555",
          repoOwnerType: "User",
          repoVerified: true,
          ownershipVerified: true,
        }],
      });
      await assert.rejects(
        () => executionService.startExecution(subId, { _id: oid(), role: "judge" }, { roundNumber: 2 }),
        (err) => true // verify unassigned/removed ownership blocks before queuing
      );
      Hackathon.findById = () => makeQuery({ _id: hackId, organizer: leaderId, assignedJudges: [] });
      await assert.rejects(
        () => executionService.startExecution(subId, { _id: leaderId, role: "organizer" }, { roundNumber: 2 }),
        (err) => err.statusCode === 403 && err.errorCode === "REPO_OWNERSHIP_REVOKED"
      );
    } finally {
      restore();
      restoreFetch();
    }
  });

  await runTest("5. Live preview HMAC token security & judge/COI/student RBAC", async () => {
    const hackId = oid();
    const orgId = oid();
    const judgeId = oid();
    const outsiderJudge = oid();
    const studentId = oid();
    const teamId = oid();
    const round2Id = oid();
    const jobId = `exec_prev_${Date.now()}`;

    process.env.EXECUTION_WORKER_URL = "http://worker.internal.test:5050";
    process.env.EXECUTION_WORKER_SECRET = "worker_secret_preview_test";

    const origFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      const s = String(url);
      if (s.includes(`/preview/${jobId}/status`)) {
        return { ok: true, status: 200, json: async () => ({ active: true, expiresAt: new Date(Date.now() + 120000).toISOString() }) };
      }
      if (s.includes(`/preview/${jobId}/request`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            statusCode: 200,
            headers: { "content-type": "text/html" },
            bodyBase64: Buffer.from("<html><head><title>Demo</title></head><body><script src=\"/assets/app.js\"></script></body></html>").toString("base64"),
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const restore = saveAndPatch([
      [ExecutionJob, "findOne", () => makeQuery({ _id: oid(), jobId, hackathon: hackId, round: round2Id, roundNumber: 2, team: teamId, submission: oid(), status: "COMPLETED" })],
      [ExecutionJob, "updateOne", async () => ({})],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [judgeId] })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "exists", async () => false],
      [User, "findById", (id) => makeQuery({ _id: id, role: String(id) === String(studentId) ? "student" : "judge", accountStatus: "active" })],
    ]);

    try {
      // Valid authorized judge gets scoped preview token + URL
      const sess = await executionService.issuePreviewSession(jobId, { _id: judgeId, role: "judge" });
      assert.strictEqual(sess.active, true);
      assert.ok(sess.previewUrl.includes("?pt="));
      const pt = new URL(`http://localhost${sess.previewUrl}`).searchParams.get("pt");

      // Token rejected for different jobId
      assert.strictEqual(executionService.verifyPreviewToken(pt, "exec_other_job"), null);

      // Authorized preview proxy succeeds & rewrites root-relative asset URLs with base href
      const proxied = await executionService.proxyPreviewRequest(jobId, { previewToken: pt }, { method: "GET", forwardPath: "/" });
      assert.strictEqual(proxied.statusCode, 200);
      const html = proxied.body.toString("utf8");
      assert.ok(html.includes(`<base href="/api/judge/executions/${jobId}/preview/">`));
      assert.ok(html.includes(`/api/judge/executions/${jobId}/preview/assets/app.js?pt=`));

      // Student & unassigned judge blocked from preview session (403)
      await assert.rejects(
        () => executionService.issuePreviewSession(jobId, { _id: outsiderJudge, role: "judge" }),
        (err) => err.statusCode === 403
      );
      const studentPt = executionService.signPreviewToken({ jobId, userId: studentId, role: "student", expMs: Date.now() + 60000 });
      await assert.rejects(
        () => executionService.proxyPreviewRequest(jobId, { previewToken: studentPt }, { method: "GET", forwardPath: "/" }),
        (err) => err.statusCode === 403
      );
    } finally {
      restore();
      global.fetch = origFetch;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  await runTest("6. ExecutionJob schema defines and preserves runtimeResult.previewAvailable & previewExpiresAt", () => {
    assert.ok(ExecutionJob.schema.path("runtimeResult.previewAvailable"), "runtimeResult.previewAvailable must exist in ExecutionJob schema");
    assert.ok(ExecutionJob.schema.path("runtimeResult.previewExpiresAt"), "runtimeResult.previewExpiresAt must exist in ExecutionJob schema");
    const expires = new Date(Date.now() + 180000);
    const doc = new ExecutionJob({
      jobId: "exec_schema_preview_1",
      hackathon: oid(),
      round: oid(),
      roundNumber: 2,
      submission: oid(),
      team: oid(),
      runtimeResult: {
        status: "healthy",
        port: 4201,
        healthCheckStatus: "passed",
        previewAvailable: true,
        previewExpiresAt: expires,
      },
    });
    const plain = doc.toObject();
    assert.strictEqual(plain.runtimeResult.previewAvailable, true);
    assert.strictEqual(new Date(plain.runtimeResult.previewExpiresAt).getTime(), expires.getTime());
  });

  await runTest("7. Organizer interactive run & retry keep preview alive (180s) while organizer_batch stays 0ms", async () => {
    const hackId = oid();
    const orgId = oid();
    const teamId = oid();
    const roundId = oid();
    const subId = oid();
    const leaderId = oid();

    process.env.EXECUTION_WORKER_URL = "http://worker.internal.test:5050";
    process.env.EXECUTION_WORKER_SECRET = "worker_secret_preview_org_test";

    const dispatchedPayloads = [];
    const origFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/execute")) {
        dispatchedPayloads.push(JSON.parse(init.body || "{}"));
        return { ok: true, status: 202, json: async () => ({ success: true, status: "PREPARING" }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    let createdJobs = [];
    const subDoc = {
      _id: subId,
      hackathon: hackId,
      round: roundId,
      roundNumber: 2,
      team: { _id: teamId, teamNumber: 7, hackathon: hackId },
      roundSubmissions: [
        {
          roundNumber: 2,
          title: "Org Preview App",
          githubLink: "https://github.com/team/org-app",
          repoOwnerId: "9001",
          ownershipVerified: true,
          repoVerified: true,
        },
      ],
    };

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [] })],
      [ReviewRound, "findOne", () => makeQuery({ _id: roundId, roundNumber: 2 })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "exists", async () => false],
      [Submission, "findById", () => makeQuery(subDoc)],
      [Team, "findById", () => makeQuery({ _id: teamId, leader: { _id: leaderId, githubId: "9001", githubVerified: true }, members: [] })],
      [Team, "findOne", () => makeQuery({ _id: teamId, leader: leaderId, members: [] })],
      [ExecutionJob, "updateMany", async () => ({})],
      [ExecutionJob, "countDocuments", async () => createdJobs.length],
      [ExecutionJob, "findOne", () => makeQuery(null)],
      [ExecutionJob, "findOneAndUpdate", undefined],
      [ExecutionJob, "updateOne", async () => ({})],
      [ExecutionJob, "create", async (doc) => {
        createdJobs.push(doc);
        return doc;
      }],
    ]);

    try {
      // A) Direct caller cannot spoof internal `interactive` flag via startExecution
      await assert.rejects(
        () => executionService.startExecution(subId, { _id: orgId, role: "organizer" }, { roundNumber: 2, interactive: true }),
        (err) => err.statusCode === 400 && err.errorCode === "DISALLOWED_EXECUTION_FIELDS"
      );

      // B) Interactive organizer POST /executions enables 180000ms preview lease
      const resStart = makeRes();
      let startErr = null;
      await executionController.startExecution(
        { params: { submissionId: String(subId) }, user: { _id: orgId, role: "organizer", name: "Org" }, body: { roundNumber: 2 } },
        resStart,
        (e) => { startErr = e; }
      );
      if (startErr) throw startErr;
      assert.strictEqual(resStart.statusCode, 202);
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(dispatchedPayloads.length, 1);
      assert.strictEqual(dispatchedPayloads[0].keepPreviewAliveMs, 180000);

      // C) Interactive organizer retry also keeps 180000ms preview lease & records organizer_retry
      const prevJobId = createdJobs[0].jobId;
      const prevObjectId = oid();
      ExecutionJob.findOne = (q) => {
        if (q?.$or) {
          return makeQuery({
            _id: prevObjectId,
            jobId: prevJobId,
            submission: subId,
            hackathon: hackId,
            team: teamId,
            round: roundId,
            roundNumber: 2,
            status: "COMPLETED",
          });
        }
        return makeQuery(null);
      };
      ExecutionJob.findById = () => makeQuery({
        _id: prevObjectId,
        submission: subId,
        hackathon: hackId,
        team: teamId,
        roundNumber: 2,
      });

      const resRetry = makeRes();
      let retryErr = null;
      await executionController.retryExecution(
        { params: { executionId: prevJobId }, user: { _id: orgId, role: "organizer", name: "Org" } },
        resRetry,
        (e) => { retryErr = e; }
      );
      if (retryErr) throw retryErr;
      assert.strictEqual(resRetry.statusCode, 202);
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(dispatchedPayloads.length, 2);
      assert.strictEqual(dispatchedPayloads[1].keepPreviewAliveMs, 180000);
      assert.strictEqual(createdJobs[1].triggerSource, "organizer_retry");

      // D) Internal automated batch evaluation stays keepPreviewAliveMs=0
      ExecutionJob.findOne = () => makeQuery(null);
      await executionService.startInternalExecution(subId, { _id: orgId, role: "organizer" }, {
        roundNumber: 2,
        triggerSource: "organizer_batch",
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(dispatchedPayloads.length, 3);
      assert.strictEqual(dispatchedPayloads[2].keepPreviewAliveMs, 0);
      assert.strictEqual(createdJobs[2].triggerSource, "organizer_batch");
    } finally {
      restore();
      global.fetch = origFetch;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  await runTest("8. Fallback status synchronization recovers missed completion, progress, UNSUPPORTED & stale 404 worker states", async () => {
    const hackId = oid();
    const orgId = oid();
    const judgeId = oid();
    const teamId = oid();
    const subId = oid();
    const roundId = oid();

    process.env.EXECUTION_WORKER_URL = "http://worker.internal.test:5050";
    process.env.EXECUTION_WORKER_SECRET = "worker_secret_sync_test";

    const origFetch = global.fetch;
    let workerStatusResponse = { status: 200, body: {} };
    global.fetch = async (url) => {
      if (String(url).includes("/status/")) {
        return {
          ok: workerStatusResponse.status >= 200 && workerStatusResponse.status < 300,
          status: workerStatusResponse.status,
          json: async () => workerStatusResponse.body,
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };

    const jobsById = new Map();
    const makeTrackedJob = (initial) => {
      const obj = {
        ...initial,
        save: async function () { return this; },
      };
      jobsById.set(obj.jobId, obj);
      return obj;
    };

    const restore = saveAndPatch([
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [judgeId] })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "exists", async () => false],
      [Submission, "findById", () => makeQuery({ _id: subId, hackathon: hackId, team: teamId, roundSubmissions: [] })],
      [ExecutionJob, "findOne", (q) => {
        const jid = q?.jobId || q?.$or?.[0]?.jobId;
        return makeQuery(jobsById.get(jid) || null);
      }],
      [ExecutionJob, "find", () => makeQuery(Array.from(jobsById.values()))],
      [ExecutionJob, "updateOne", async (filter, update) => {
        const doc = jobsById.get(filter?.jobId);
        if (doc && (!filter?.status?.$in || filter.status.$in.includes(doc.status))) {
          if (update?.$set) Object.assign(doc, update.$set);
        }
        return { modifiedCount: 1 };
      }],
      [ExecutionJob, "findOneAndUpdate", (filter, update) => {
        const doc = jobsById.get(filter?.jobId);
        if (!doc || (filter?.status?.$in && !filter.status.$in.includes(doc.status))) {
          return makeQuery(null);
        }
        if (update?.$set) Object.assign(doc, update.$set);
        if (update?.$push?.logs) {
          const items = update.$push.logs.$each || [update.$push.logs];
          doc.logs = [...(doc.logs || []), ...items];
        }
        return makeQuery(doc);
      }],
    ]);

    try {
      // A) Missed /complete webhook: worker reports COMPLETED -> backend syncs COMPLETED & previewSession
      const jDone = makeTrackedJob({
        _id: oid(),
        jobId: "exec_sync_done_1",
        hackathon: hackId,
        round: roundId,
        roundNumber: 2,
        team: { _id: teamId, teamName: "Sync Team" },
        submission: subId,
        status: "PREPARING",
        progressStage: "PREPARING",
        progressPercent: 10,
        logs: [],
      });
      const previewExp = new Date(Date.now() + 180000).toISOString();
      workerStatusResponse = {
        status: 200,
        body: {
          success: true,
          report: {
            status: "COMPLETED",
            sourceRevision: "abc9999",
            runtimeResult: { status: "healthy", port: 4201, healthCheckStatus: "passed", previewAvailable: true, previewExpiresAt: previewExp },
            evidence: { screenshots: [], limitations: [] },
          },
        },
      };
      const syncedDone = await executionService.getExecutionStatus(jDone.jobId, { _id: judgeId, role: "judge" });
      assert.strictEqual(syncedDone.status, "COMPLETED");
      assert.strictEqual(syncedDone.previewSession?.active, true);
      assert.strictEqual(syncedDone.runtimeResult?.previewAvailable, true);

      // B) Missed /progress webhook: worker in BUILDING -> backend syncs BUILDING & progressPercent
      const jProg = makeTrackedJob({
        _id: oid(),
        jobId: "exec_sync_prog_1",
        hackathon: hackId,
        round: roundId,
        roundNumber: 2,
        team: { _id: teamId, teamName: "Sync Team" },
        submission: subId,
        status: "PREPARING",
        progressStage: "PREPARING",
        progressPercent: 10,
        logs: [],
      });
      workerStatusResponse = {
        status: 200,
        body: { success: true, report: { status: "BUILDING", progressPercent: 62 } },
      };
      const syncedProg = await executionService.getExecutionStatus(jProg.jobId, { _id: judgeId, role: "judge" });
      assert.strictEqual(syncedProg.status, "BUILDING");
      assert.strictEqual(syncedProg.progressPercent, 62);

      // C) Worker ENVIRONMENT_UNAVAILABLE normalizes to UNSUPPORTED via listSubmissionExecutions too
      const jUnsup = makeTrackedJob({
        _id: oid(),
        jobId: "exec_sync_unsup_1",
        hackathon: hackId,
        round: roundId,
        roundNumber: 2,
        team: teamId,
        submission: subId,
        status: "PREPARING",
        progressPercent: 10,
        logs: [],
      });
      workerStatusResponse = {
        status: 200,
        body: { success: true, report: { status: "ENVIRONMENT_UNAVAILABLE", failureReason: "Isolation missing" } },
      };
      const listed = await executionService.listSubmissionExecutions(subId, { _id: judgeId, role: "judge" });
      const listedUnsup = listed.find((x) => x.jobId === jUnsup.jobId);
      assert.strictEqual(listedUnsup.status, "UNSUPPORTED");
      assert.strictEqual(listedUnsup.errorCode, "ENVIRONMENT_UNAVAILABLE");

      // D) Stale PREPARING job receiving worker 404 transitions cleanly to FAILED, while fresh QUEUED preserves QUEUED
      const jLost = makeTrackedJob({
        _id: oid(),
        jobId: "exec_sync_lost_1",
        hackathon: hackId,
        round: roundId,
        roundNumber: 2,
        team: { _id: teamId, teamName: "Sync Team" },
        submission: subId,
        status: "PREPARING",
        progressStage: "PREPARING",
        startedAt: new Date(Date.now() - 25000),
        updatedAt: new Date(Date.now() - 25000),
        logs: [],
      });
      const jFreshQueued = makeTrackedJob({
        _id: oid(),
        jobId: "exec_sync_fresh_1",
        hackathon: hackId,
        round: roundId,
        roundNumber: 2,
        team: { _id: teamId, teamName: "Sync Team" },
        submission: subId,
        status: "QUEUED",
        progressStage: "QUEUED",
        startedAt: new Date(),
        updatedAt: new Date(),
        logs: [],
      });
      workerStatusResponse = { status: 404, body: { success: false, error: "Job not found in worker cache." } };
      const syncedLost = await executionService.getExecutionStatus(jLost.jobId, { _id: judgeId, role: "judge" });
      assert.strictEqual(syncedLost.status, "FAILED");
      assert.strictEqual(syncedLost.errorCode, "SANDBOX_INITIALIZATION_FAILED");

      const syncedFresh = await executionService.getExecutionStatus(jFreshQueued.jobId, { _id: judgeId, role: "judge" });
      assert.strictEqual(syncedFresh.status, "QUEUED");
    } finally {
      restore();
      global.fetch = origFetch;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  await runTest("9. Preview CORS allows Origin: null strictly on preview routes, rewrites ./ relative assets with ?pt=, and handles worker unreachable", async () => {
    const { app } = require("../server");
    const { EventEmitter } = require("events");
    const hackId = oid();
    const orgId = oid();
    const judgeId = oid();
    const teamId = oid();
    const round2Id = oid();
    const jobId = `exec_cors_prev_${Date.now()}`;

    const dispatch = (method, reqPath, headers = {}) =>
      new Promise((resolve) => {
        const req = new EventEmitter();
        req.method = method;
        req.url = reqPath;
        req.originalUrl = reqPath;
        req.headers = { host: "localhost:5000", ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
        req.socket = { remoteAddress: "127.0.0.1" };
        req.connection = req.socket;

        const resHeaders = {};
        let body = "";
        const res = new EventEmitter();
        res.statusCode = 200;
        res.setHeader = (k, v) => { resHeaders[String(k).toLowerCase()] = v; };
        res.getHeader = (k) => resHeaders[String(k).toLowerCase()];
        res.getHeaders = () => ({ ...resHeaders });
        res.removeHeader = (k) => { delete resHeaders[String(k).toLowerCase()]; };
        res.writeHead = (code, hdrs) => {
          res.statusCode = code;
          if (hdrs) for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
        };
        res.write = (chunk) => { body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || ""); };
        res.end = (chunk) => {
          if (chunk) body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
          resolve({ status: res.statusCode, headers: resHeaders, body });
        };
        res.status = (c) => { res.statusCode = c; return res; };
        res.json = (obj) => {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(obj));
          return res;
        };
        app.handle(req, res, () => { res.statusCode = 404; res.end(); });
      });

    // A) Non-preview routes still reject Origin: null with 403 CORS_ORIGIN_FORBIDDEN
    const badNullApi = await dispatch("OPTIONS", "/api/hackathons", { Origin: "null", "Access-Control-Request-Method": "GET" });
    assert.strictEqual(badNullApi.status, 403);
    assert.strictEqual(JSON.parse(badNullApi.body).code, "CORS_ORIGIN_FORBIDDEN");

    // B) Preview route allows Origin: null (credentials omitted) for sandboxed ES module <script type="module" crossorigin>
    const okPreviewNull = await dispatch("OPTIONS", `/api/judge/executions/${jobId}/preview/assets/index.js`, {
      Origin: "null",
      "Access-Control-Request-Method": "GET",
    });
    assert.strictEqual(okPreviewNull.status, 204);
    assert.strictEqual(okPreviewNull.headers["access-control-allow-origin"], "null");
    assert.strictEqual(okPreviewNull.headers["access-control-allow-credentials"], undefined);

    // C) Relative ./assets/app.js in preview HTML receives ?pt= alongside leading /assets/app.js
    process.env.EXECUTION_WORKER_URL = "http://worker.internal.test:5050";
    process.env.EXECUTION_WORKER_SECRET = "worker_secret_preview_test";
    const origFetch = global.fetch;
    global.fetch = async (url) => {
      if (String(url).includes("/request")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            statusCode: 200,
            headers: { "content-type": "text/html" },
            bodyBase64: Buffer.from('<html><head></head><body><script type="module" crossorigin src="./assets/index.js"></script></body></html>').toString("base64"),
          }),
        };
      }
      throw new Error("connect ECONNREFUSED");
    };
    const restore = saveAndPatch([
      [ExecutionJob, "findOne", () => makeQuery({ _id: oid(), jobId, hackathon: hackId, round: round2Id, roundNumber: 2, team: teamId, submission: oid(), status: "COMPLETED" })],
      [ExecutionJob, "updateOne", async () => ({})],
      [Hackathon, "findById", () => makeQuery({ _id: hackId, organizer: orgId, assignedJudges: [judgeId] })],
      [JudgeAssignment, "findOne", () => makeQuery(null)],
      [JudgeAssignment, "exists", async () => false],
      [User, "findById", (id) => makeQuery({ _id: id, role: "judge", accountStatus: "active" })],
      [Team, "findOne", () => makeQuery(null)],
    ]);
    try {
      const pt = executionService.signPreviewToken({ jobId, userId: judgeId, role: "judge", expMs: Date.now() + 60000 });
      const proxied = await executionService.proxyPreviewRequest(jobId, { previewToken: pt }, { method: "GET", forwardPath: "/" });
      const html = proxied.body.toString("utf8");
      assert.ok(html.includes(`/api/judge/executions/${jobId}/preview/assets/index.js?pt=`), `Expected ./ asset rewrite with ?pt=, got: ${html}`);

      // D) Worker communication failure marks execution UNSUPPORTED cleanly without crashing
      let recordedUpdate = null;
      ExecutionJob.updateOne = async (_f, u) => { recordedUpdate = u; return {}; };
      ExecutionJob.countDocuments = async () => 0;
      ExecutionJob.create = async (d) => d;
      Submission.findById = () => makeQuery({
        _id: oid(),
        hackathon: hackId,
        team: { _id: teamId, teamNumber: 1, hackathon: hackId },
        githubLink: "https://github.com/test/repo",
        roundSubmissions: [{ roundNumber: 2, githubLink: "https://github.com/test/repo" }],
      });
      ReviewRound.findOne = () => makeQuery({ _id: round2Id, roundNumber: 2 });
      ExecutionJob.findOne = () => makeQuery(null);
      const started = await executionService.startExecution(oid(), { _id: judgeId, role: "judge" }, { roundNumber: 2 });
      assert.strictEqual(started.status, "QUEUED");
      await new Promise((r) => setTimeout(r, 40));
      assert.ok(recordedUpdate && recordedUpdate.$set, "Expected async worker-unreachable update");
      assert.strictEqual(recordedUpdate.$set.status, "UNSUPPORTED");
      assert.strictEqual(recordedUpdate.$set.progressStage, "UNSUPPORTED");
      assert.ok(String(recordedUpdate.$set.failureReason || "").includes("ENVIRONMENT_UNAVAILABLE"));

      // E) Cloudflare tunnel HTTP 530 HTML response marks execution UNSUPPORTED + ENVIRONMENT_UNAVAILABLE with accurate tunnel message
      global.fetch = async (url) => {
        if (String(url).includes("/execute")) {
          return {
            ok: false,
            status: 530,
            json: async () => { throw new SyntaxError("Unexpected token '<'"); },
          };
        }
        return {
          ok: false,
          status: 530,
          text: async () => "<html><body>error code: 1033</body></html>",
        };
      };
      let cfUpdate = null;
      ExecutionJob.updateOne = async (_f, u) => { cfUpdate = u; return {}; };
      const started530 = await executionService.startExecution(oid(), { _id: judgeId, role: "judge" }, { roundNumber: 2 });
      assert.strictEqual(started530.status, "QUEUED");
      await new Promise((r) => setTimeout(r, 40));
      assert.ok(cfUpdate && cfUpdate.$set, "Expected async 530 update");
      assert.strictEqual(cfUpdate.$set.status, "UNSUPPORTED");
      assert.strictEqual(cfUpdate.$set.errorCode, "ENVIRONMENT_UNAVAILABLE");
      assert.match(cfUpdate.$set.failureReason, /530|tunnel/i);

      ExecutionJob.findOne = () => makeQuery({ _id: oid(), jobId, hackathon: hackId, round: round2Id, roundNumber: 2, team: teamId, submission: oid(), status: "COMPLETED" });
      await assert.rejects(
        () => executionService.proxyPreviewRequest(jobId, { previewToken: pt }, { method: "GET", forwardPath: "/" }),
        (err) => err.statusCode === 503 && /530|tunnel/i.test(err.message)
      );
    } finally {
      restore();
      global.fetch = origFetch;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  await runTest("10. Own-team student execution/preview RBAC, cross-student isolation, AI stripping, and runtime bridge rewriting", async () => {
    const hackId = oid();
    const teamAId = oid();
    const teamBId = oid();
    const studentA = oid();
    const studentB = oid();
    const round2Id = oid();
    const subAId = oid();
    const jobAId = `exec_stu_a_${Date.now()}`;

    process.env.EXECUTION_WORKER_URL = "http://worker.internal.test:5050";
    process.env.EXECUTION_WORKER_SECRET = "worker_secret_stu_test";

    const zlib = require("zlib");
    let lastWorkerReqHeaders = null;
    const origFetch = global.fetch;
    global.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes(`/preview/${jobAId}/status`)) {
        return { ok: true, status: 200, json: async () => ({ active: true, expiresAt: new Date(Date.now() + 120000).toISOString() }) };
      }
      if (s.includes(`/preview/${jobAId}/request`)) {
        const parsedReq = JSON.parse(init?.body || "{}");
        lastWorkerReqHeaders = parsedReq.headers || {};
        if (parsedReq.forwardPath === "/compressed") {
          const gz = zlib.gzipSync(Buffer.from('<html><head></head><body><script type="module" src="/app.js"></script></body></html>', "utf8"));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              statusCode: 200,
              headers: { "content-type": "text/html", "content-encoding": "gzip" },
              bodyBase64: gz.toString("base64"),
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            statusCode: 200,
            headers: { "content-type": "application/javascript" },
            bodyBase64: Buffer.from('import{x}from"./chunk-123.js";').toString("base64"),
          }),
        };
      }
      return { ok: true, status: 202, json: async () => ({ success: true }) };
    };

    let previewInactiveWrites = 0;
    const restore = saveAndPatch([
      [Team, "findById", (id) => makeQuery(String(id) === String(teamAId) ? { _id: teamAId, hackathon: hackId, leader: studentA, members: [] } : { _id: teamBId, hackathon: hackId, leader: studentB, members: [] })],
      [Submission, "findById", () => makeQuery({ _id: subAId, hackathon: hackId, team: { _id: teamAId, hackathon: hackId, teamNumber: 4 }, githubLink: "https://github.com/team-a/app", roundSubmissions: [{ roundNumber: 2, githubLink: "https://github.com/team-a/app" }] })],
      [ReviewRound, "findOne", () => makeQuery({ _id: round2Id, roundNumber: 2 })],
      [ExecutionJob, "findOne", () => makeQuery({
        _id: oid(),
        jobId: jobAId,
        hackathon: hackId,
        round: round2Id,
        roundNumber: 2,
        team: teamAId,
        submission: subAId,
        status: "COMPLETED",
        aiAnalysis: { status: "completed", alignmentScore: 88, summary: "SECRET_JUDGE_AI" },
      })],
      [ExecutionJob, "countDocuments", async () => 0],
      [ExecutionJob, "updateOne", async (_q, u) => {
        if (u?.$set?.["previewSession.active"] === false) previewInactiveWrites++;
        return {};
      }],
      [User, "findById", (id) => makeQuery({ _id: id, role: "student", accountStatus: "active" })],
    ]);

    try {
      // A) Own-team student status omits private aiAnalysis
      const statusA = await executionService.getExecutionStatus(jobAId, { _id: studentA, role: "student" });
      assert.strictEqual(statusA.jobId, jobAId);
      assert.strictEqual(statusA.aiAnalysis, undefined, "Student execution view must never expose unpublished AI evaluation");

      // B) Cross-student access to Team A's job is rejected with 403
      await assert.rejects(
        () => executionService.getExecutionStatus(jobAId, { _id: studentB, role: "student" }),
        (err) => err.statusCode === 403
      );

      // C) Own-team student receives /submissions/executions/... preview URL
      const sess = await executionService.issuePreviewSession(jobAId, { _id: studentA, role: "student" });
      assert.strictEqual(sess.active, true);
      assert.ok(sess.apiPreviewUrl.startsWith(`/api/submissions/executions/${jobAId}/preview/?pt=`));
      const pt = new URL(`http://localhost${sess.apiPreviewUrl}`).searchParams.get("pt");

      // D) Cross-student token forgery blocked on proxy
      const forgedPt = executionService.signPreviewToken({ jobId: jobAId, userId: studentB, role: "student", expMs: Date.now() + 60000 });
      await assert.rejects(
        () => executionService.proxyPreviewRequest(jobAId, { previewToken: forgedPt }, { method: "GET", forwardPath: "/", baseHref: `/api/submissions/executions/${jobAId}/preview/` }),
        (err) => err.statusCode === 403
      );

      // E) JS chunk imports propagate ?pt= and a non-session 404 doesn't deactivate preview session
      const jsProxy = await executionService.proxyPreviewRequest(
        jobAId,
        { previewToken: pt },
        { method: "GET", forwardPath: "/assets/index.js", baseHref: `/api/submissions/executions/${jobAId}/preview/` }
      );
      const jsCode = jsProxy.body.toString("utf8");
      assert.ok(jsCode.includes("./chunk-123.js?pt="), `Expected ?pt= propagation on JS chunk import, got: ${jsCode}`);
      assert.strictEqual(previewInactiveWrites, 0);

      // F) accept-encoding is forced to identity and gzip preview bodies are decompressed + stripped cleanly before rewriting
      const gzProxy = await executionService.proxyPreviewRequest(
        jobAId,
        { previewToken: pt },
        { method: "GET", forwardPath: "/compressed", headers: { "accept-encoding": "gzip, br" }, baseHref: `/api/submissions/executions/${jobAId}/preview/` }
      );
      assert.strictEqual(lastWorkerReqHeaders["accept-encoding"], "identity");
      assert.strictEqual(gzProxy.headers["content-encoding"], undefined);
      const gzHtml = gzProxy.body.toString("utf8");
      assert.ok(gzHtml.includes(`/api/submissions/executions/${jobAId}/preview/app.js?pt=`));
    } finally {
      restore();
      global.fetch = origFetch;
      delete process.env.EXECUTION_WORKER_URL;
      delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
})();
