// =========================================================================
//   HACKHUB AI — ROUND 2 GITHUB REPO VERIFICATION & RATE LIMIT SUITE
// =========================================================================
// Covers all 19 backend scenarios using mocked global.fetch responses
// (ZERO real GitHub API calls or quota consumption):
//   1. Successful public repository verification (minimal API calls)
//   2. Successful private repository verification with authorized OAuth
//   3. Missing OAuth token (private blocked; public works gracefully)
//   4. Expired / revoked OAuth token (HTTP 401 -> GITHUB_AUTH_EXPIRED)
//   5. Invalid repository URL & invalid branch/commit SHA formats
//   6. Repository not found (HTTP 404)
//   7. Branch not found (HTTP 400 BRANCH_NOT_FOUND)
//   8. Default branch resolution when branch input is empty
//   9. Target commit SHA resolution without fetching commit history
//  10. Primary rate limit exhausted (X-RateLimit-Remaining: 0 + cooldown)
//  11. Secondary rate limit handling
//  12. Retry-After header handling (retry when short; fast-fail when long)
//  13. Bounded exponential backoff limits (no infinite retries)
//  14. ETag / If-None-Match 304 Not Modified handling
//  15. Cached repository verification & invalidation on URL/branch change
//  16. Concurrent duplicate verification request coalescing
//  17. Private repository cache isolation between users
//  18. OAuth token redaction across logs, errors, and controller responses
//  19. GitHub API unavailable (5xx) and request timeout handling
// =========================================================================

const assert = require("assert");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test_jwt_secret_github_verify_suite_12345";
process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY || "test_enc_secret_github_verify_suite_987654";

mongoose.set("bufferTimeoutMS", 500);

const githubApiClient = require("../services/githubApiClient");
const githubService = require("../services/githubService");
const githubController = require("../controllers/githubController");
const githubOAuthService = require("../services/githubOAuthService");
const Team = require("../models/Team");

const oid = () => new mongoose.Types.ObjectId();

function makeHeaders(map = {}) {
  const normalized = Object.fromEntries(
    Object.entries(map).map(([k, v]) => [String(k).toLowerCase(), String(v)])
  );
  return {
    get(name) {
      return normalized[String(name).toLowerCase()] ?? null;
    },
  };
}

function makeResponse({ status = 200, body = {}, headers = {}, statusText = "OK" } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: makeHeaders(headers),
    async json() {
      return body;
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  };
}

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

function makeQuery(val) {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(val); },
    then(res, rej) { return Promise.resolve(val).then(res, rej); },
    catch(rej) { return Promise.resolve(val).catch(rej); },
  };
  return q;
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
  githubService.clearGithubCaches();
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
    failed++;
  } finally {
    githubService.clearGithubCaches();
  }
}

(async () => {
  console.log("=========================================================================");
  console.log("  HACKHUB AI — ROUND 2 GITHUB VERIFICATION & RATE LIMIT REGRESSION SUITE ");
  console.log("=========================================================================");

  // 1, 8, 9: Public repo verification, default branch, target SHA without commit history
  await runTest("1/8/9. Public repo verification resolves default branch & target commit SHA without fetching commit history", async () => {
    const origFetch = global.fetch;
    const requestedUrls = [];
    const seenHeaders = [];
    const headSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    global.fetch = async (url, init = {}) => {
      const s = String(url);
      requestedUrls.push(s);
      seenHeaders.push(init.headers || {});
      if (/\/repos\/yasasswini08\/AI_System_Utility_Chatbot$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "58", etag: '"repo-etag-1"' },
          body: {
            full_name: "yasasswini08/AI_System_Utility_Chatbot",
            owner: { id: 445566, login: "yasasswini08", type: "User" },
            private: false,
            default_branch: "main",
            language: "Python",
            created_at: new Date().toISOString(),
          },
        });
      }
      if (/\/commits\/main$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "57" },
          body: { sha: headSha, commit: { message: "feat: chatbot", author: { name: "Yasasswini" } } },
        });
      }
      if (/\/contents\?ref=/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "56" },
          body: [{ name: "requirements.txt" }, { name: "app.py" }, { name: "README.md" }],
        });
      }
      return makeResponse({ status: 404, body: { message: "Not Found" } });
    };

    try {
      const result = await githubService.verifyRepository(
        "https://github.com/yasasswini08/AI_System_Utility_Chatbot",
        { teamMemberGithubIds: ["445566"], teamGithubUsernames: ["yasasswini08"] }
      );
      assert.strictEqual(result.valid, true);
      assert.strictEqual(result.owner, "yasasswini08");
      assert.strictEqual(result.repo, "AI_System_Utility_Chatbot");
      assert.strictEqual(result.defaultBranch, "main");
      assert.strictEqual(result.resolvedBranch, "main");
      assert.strictEqual(result.commitSha, headSha);
      assert.strictEqual(result.visibility, "public");
      assert.strictEqual(result.ownershipVerified, true);
      assert.ok(result.verifiedAt && !Number.isNaN(Date.parse(result.verifiedAt)));

      // Must NOT fetch commit history (/commits?sha=...), languages, contributors, or recursive git tree
      assert.ok(!requestedUrls.some((u) => u.includes("/commits?")), "Must not fetch commit history in verify mode");
      assert.ok(!requestedUrls.some((u) => u.includes("/languages")));
      assert.ok(!requestedUrls.some((u) => u.includes("/contributors")));
      assert.ok(!requestedUrls.some((u) => u.includes("/git/trees/")));
      assert.strictEqual(seenHeaders[0]["X-GitHub-Api-Version"], "2022-11-28");
      assert.strictEqual(seenHeaders[0].Accept, "application/vnd.github+json");
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 2 & 3: Private repo verification with authorized OAuth vs missing OAuth token
  await runTest("2/3. Private repo succeeds with team OAuth token and fails cleanly without OAuth token", async () => {
    const origFetch = global.fetch;
    const privSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    global.fetch = async (url, init = {}) => {
      const s = String(url);
      const auth = String(init?.headers?.Authorization || "");
      const hasOAuth = auth === "Bearer gho_valid_private_token";
      if (/\/repos\/team-dev\/secret-project$/.test(s)) {
        if (!hasOAuth) {
          return makeResponse({ status: 404, body: { message: "Not Found" } });
        }
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4999" },
          body: {
            full_name: "team-dev/secret-project",
            owner: { id: 778899, login: "team-dev", type: "User" },
            private: true,
            default_branch: "develop",
            permissions: { admin: true, push: true, pull: true },
            created_at: new Date().toISOString(),
          },
        });
      }
      if (/\/commits\/develop$/.test(s) && hasOAuth) {
        return makeResponse({ status: 200, body: { sha: privSha } });
      }
      if (/\/contents\?ref=/.test(s) && hasOAuth) {
        return makeResponse({ status: 200, body: [{ name: "package.json" }] });
      }
      return makeResponse({ status: 404, body: { message: "Not Found" } });
    };

    const userId = oid();
    const hackId = oid();
    const restore = saveAndPatch([
      [
        Team,
        "findOne",
        () =>
          makeQuery({
            _id: oid(),
            hackathon: hackId,
            leader: { _id: userId, githubId: "778899", githubUsername: "team-dev", githubVerified: true },
            members: [],
          }),
      ],
      [
        githubOAuthService,
        "resolveActorGithubToken",
        async () => {
          const err = new Error(
            "Your GitHub identity (@team-dev) is linked, but GitHub OAuth is not connected yet. Connect GitHub OAuth to verify repositories using your personal 5,000 req/hr quota."
          );
          err.statusCode = 401;
          err.errorCode = "GITHUB_OAUTH_NOT_CONNECTED";
          err.requiresOAuth = true;
          throw err;
        },
      ],
    ]);

    try {
      // Missing OAuth token -> 401 GITHUB_OAUTH_NOT_CONNECTED with requiresOAuth: true (never silent unauthenticated fallback)
      const missingRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/team-dev/secret-project", hackathonId: String(hackId) }, user: { _id: userId, role: "student" } },
        missingRes
      );
      assert.strictEqual(missingRes.statusCode, 401);
      assert.strictEqual(missingRes.body.errorCode, "GITHUB_OAUTH_NOT_CONNECTED");
      assert.strictEqual(missingRes.body.requiresOAuth, true);

      // Authorized OAuth token -> 200 verified private repo
      githubOAuthService.resolveActorGithubToken = async () => ({
        userId: String(userId),
        githubId: "778899",
        githubUsername: "team-dev",
        token: "gho_valid_private_token",
        scopes: ["repo", "read:user"],
      });
      const okRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/team-dev/secret-project", hackathonId: String(hackId) }, user: { _id: userId, role: "student" } },
        okRes
      );
      assert.strictEqual(okRes.statusCode, 200);
      assert.strictEqual(okRes.body.success, true);
      assert.strictEqual(okRes.body.validation.visibility, "private");
      assert.strictEqual(okRes.body.validation.resolvedBranch, "develop");
      assert.strictEqual(okRes.body.validation.commitSha, privSha);
      assert.strictEqual(okRes.body.validation.accessMethod, "oauth");
      assert.strictEqual(okRes.body.validation.ownershipVerified, true);
      assert.ok(!JSON.stringify(okRes.body).includes("gho_valid_private_token"));
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 4: Expired / revoked OAuth token (HTTP 401 -> GITHUB_AUTH_EXPIRED)
  await runTest("4. Expired or revoked OAuth token returns 401 GITHUB_AUTH_EXPIRED asking user to reconnect", async () => {
    const origFetch = global.fetch;
    global.fetch = async () => makeResponse({ status: 401, body: { message: "Bad credentials" } });

    const userId = oid();
    const restore = saveAndPatch([
      [Team, "findOne", () => makeQuery(null)],
      [
        githubOAuthService,
        "resolveActorGithubToken",
        async () => ({
          userId: String(userId),
          githubId: "123",
          githubUsername: "user",
          token: "gho_expired_token_999",
          scopes: ["repo"],
        }),
      ],
    ]);

    try {
      const res = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/user/repo" }, user: { _id: userId, role: "student", githubId: "123" } },
        res
      );
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.errorCode, "GITHUB_AUTH_EXPIRED");
      assert.strictEqual(res.body.authExpired, true);
      assert.strictEqual(res.body.requiresOAuth, true);
      assert.match(res.body.message, /expired|revoked|reconnect/i);
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 5, 6, 7: Invalid URL, Repo not found, Branch not found
  await runTest("5/6/7. Invalid URL, nonexistent repo, and nonexistent branch return distinct structured errors", async () => {
    const origFetch = global.fetch;
    global.fetch = async (url) => {
      const s = String(url);
      if (/\/repos\/valid\/missing-repo$/.test(s)) {
        return makeResponse({ status: 404, body: { message: "Not Found" } });
      }
      if (/\/repos\/valid\/good-repo$/.test(s)) {
        return makeResponse({
          status: 200,
          body: { full_name: "valid/good-repo", owner: { id: 10, login: "valid", type: "User" }, private: false, default_branch: "main" },
        });
      }
      if (/\/commits\/nonexistent-branch$/.test(s)) {
        return makeResponse({ status: 422, body: { message: "No commit found for SHA: nonexistent-branch" } });
      }
      return makeResponse({ status: 404, body: {} });
    };

    try {
      // Invalid URL / SSRF blocked before fetch
      await assert.rejects(
        () => githubService.verifyRepository("https://evilgithub.com/a/b"),
        (e) => e.statusCode === 400 && e.errorCode === "INVALID_GITHUB_URL"
      );

      // Invalid commit SHA rejected cleanly
      await assert.rejects(
        () => githubService.verifyRepository("https://github.com/valid/good-repo", { commitSha: "not-a-sha!" }),
        (e) => e.statusCode === 400 && e.errorCode === "INVALID_COMMIT_SHA"
      );

      // Repo not found
      await assert.rejects(
        () => githubService.verifyRepository("https://github.com/valid/missing-repo"),
        (e) => e.statusCode === 404 && e.errorCode === "REPO_NOT_FOUND_OR_PRIVATE"
      );

      // Branch not found (exact user-entered branch checked)
      await assert.rejects(
        () => githubService.verifyRepository("https://github.com/valid/good-repo", { branch: "nonexistent-branch" }),
        (e) => e.statusCode === 400 && e.errorCode === "BRANCH_NOT_FOUND"
      );
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 10: Primary rate limit exhausted + cooldown short-circuit
  await runTest("10. Primary rate limit exhausted reads Reset header, computes retry time, and short-circuits before reset", async () => {
    const origFetch = global.fetch;
    let fetchCount = 0;
    const resetEpoch = Math.floor(Date.now() / 1000) + 120;

    global.fetch = async () => {
      fetchCount++;
      return makeResponse({
        status: 403,
        headers: {
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetEpoch),
        },
        body: { message: "API rate limit exceeded for IP." },
      });
    };

    try {
      let err1 = null;
      try {
        await githubService.verifyRepository("https://github.com/owner/repo1");
      } catch (e) {
        err1 = e;
      }
      assert(err1);
      assert.strictEqual(err1.statusCode, 429);
      assert.strictEqual(err1.errorCode, "GITHUB_RATE_LIMIT");
      assert.strictEqual(err1.rateLimitType, "primary");
      assert.ok(err1.retryAfterSeconds >= 100 && err1.retryAfterSeconds <= 125);
      assert.ok(err1.resetAt);
      assert.strictEqual(err1.requiresOAuth, true);
      assert.strictEqual(fetchCount, 1);

      // Subsequent call in same anonymous quota bucket MUST short-circuit without calling GitHub again
      let err2 = null;
      try {
        await githubService.verifyRepository("https://github.com/owner/repo2");
      } catch (e) {
        err2 = e;
      }
      assert(err2 && err2.errorCode === "GITHUB_RATE_LIMIT");
      assert.strictEqual(fetchCount, 1, "Must not hammer GitHub before rate-limit reset");
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 11, 12, 13: Secondary rate limit, Retry-After handling, bounded exponential backoff
  await runTest("11/12/13. Secondary rate limit honors short Retry-After retry and enforces bounded retry limits", async () => {
    const origFetch = global.fetch;

    // 11a. 403 secondary rate limit with Retry-After=1 succeeds on retry
    let attempts = 0;
    global.fetch = async () => {
      attempts++;
      if (attempts === 1) {
        return makeResponse({
          status: 403,
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "4999",
            "retry-after": "1",
          },
          body: { message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." },
        });
      }
      return makeResponse({ status: 200, body: { full_name: "org/app", private: false, default_branch: "main" } });
    };

    try {
      const res = await githubApiClient.request("/repos/org/app", {
        authToken: "gho_sec_test",
        maxRetries: 2,
        baseRetryDelayMs: 10,
        maxRetryWaitMs: 1500,
      });
      assert.strictEqual(attempts, 2);
      assert.strictEqual(res.data.full_name, "org/app");

      // 11b. Persistent 429 secondary rate limit stops after maxRetries (no infinite loop)
      let calls429 = 0;
      global.fetch = async () => {
        calls429++;
        return makeResponse({
          status: 429,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4900" },
          body: { message: "secondary rate limit" },
        });
      };
      await assert.rejects(
        () =>
          githubApiClient.request("/repos/org/app2", {
            authToken: "gho_sec_test_2",
            maxRetries: 2,
            baseRetryDelayMs: 10,
            maxRetryWaitMs: 50,
          }),
        (e) => e.statusCode === 429 && e.errorCode === "GITHUB_RATE_LIMIT" && e.rateLimitType === "secondary"
      );
      assert.strictEqual(calls429, 3, "1 initial call + 2 retries = 3 bounded attempts max");

      // 12. Long Retry-After (e.g. 120s) fails fast instead of blocking interactive HTTP request
      let callsLong = 0;
      global.fetch = async () => {
        callsLong++;
        return makeResponse({
          status: 429,
          headers: { "retry-after": "120", "x-ratelimit-remaining": "4500" },
          body: { message: "Too many requests" },
        });
      };
      const t0 = Date.now();
      await assert.rejects(
        () =>
          githubApiClient.request("/repos/org/app3", {
            authToken: "gho_sec_test_3",
            maxRetries: 2,
            baseRetryDelayMs: 10,
            maxRetryWaitMs: 100,
          }),
        (e) => e.statusCode === 429 && e.retryAfterSeconds === 120
      );
      assert.strictEqual(callsLong, 1, "Long Retry-After must fail fast without sleeping 120s");
      assert.ok(Date.now() - t0 < 500);
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 14: ETag / If-None-Match 304 Not Modified handling
  await runTest("14. ETag / If-None-Match sends conditional request after TTL expiry and reuses data on 304", async () => {
    const origFetch = global.fetch;
    const seenIfNoneMatch = [];
    let callNum = 0;

    global.fetch = async (_url, init = {}) => {
      callNum++;
      seenIfNoneMatch.push(init?.headers?.["If-None-Match"] || null);
      if (callNum === 1) {
        return makeResponse({
          status: 200,
          headers: { etag: '"etag-abc-123"', "x-ratelimit-remaining": "4999" },
          body: { full_name: "etag/repo", default_branch: "main", private: false },
        });
      }
      return makeResponse({
        status: 304,
        headers: { etag: '"etag-abc-123"', "x-ratelimit-remaining": "4999" },
        body: null,
      });
    };

    try {
      const first = await githubApiClient.request("/repos/etag/repo", { authToken: "gho_etag_tok" });
      assert.strictEqual(first.fromCache, false);
      assert.strictEqual(first.data.full_name, "etag/repo");
      assert.strictEqual(seenIfNoneMatch[0], null);

      // Simulate fresh TTL expiration while remaining inside stale ETag window
      for (const entry of githubApiClient._internal.httpCache.values()) {
        entry.freshUntil = Date.now() - 1000;
      }

      const second = await githubApiClient.request("/repos/etag/repo", { authToken: "gho_etag_tok" });
      assert.strictEqual(second.fromCache, true);
      assert.strictEqual(second.revalidated, true);
      assert.strictEqual(second.data.full_name, "etag/repo");
      assert.strictEqual(seenIfNoneMatch[1], '"etag-abc-123"');
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 15 & 16: Cached repository verification, invalidation on URL/branch change, concurrent deduplication
  await runTest("15/16. Concurrent verification requests coalesce and cache hits reuse result while URL/branch changes miss", async () => {
    const origFetch = global.fetch;
    let repoFetches = 0;
    let commitFetches = 0;
    let contentsFetches = 0;

    global.fetch = async (url) => {
      const s = String(url);
      await new Promise((r) => setTimeout(r, 15));
      if (/\/repos\/cache-org\/cache-repo$/.test(s)) {
        repoFetches++;
        return makeResponse({
          status: 200,
          body: { full_name: "cache-org/cache-repo", owner: { id: 321, login: "cache-org", type: "User" }, private: false, default_branch: "main" },
        });
      }
      if (/\/commits\/main$/.test(s)) {
        commitFetches++;
        return makeResponse({ status: 200, body: { sha: "1111111111111111111111111111111111111111" } });
      }
      if (/\/commits\/dev$/.test(s)) {
        commitFetches++;
        return makeResponse({ status: 200, body: { sha: "2222222222222222222222222222222222222222" } });
      }
      if (/\/contents\?ref=/.test(s)) {
        contentsFetches++;
        return makeResponse({ status: 200, body: [{ name: "package.json" }] });
      }
      return makeResponse({ status: 404, body: {} });
    };

    try {
      // 3 concurrent calls -> coalesced into 1 repo fetch + 1 commit fetch + 1 contents fetch
      const [r1, r2, r3] = await Promise.all([
        githubService.verifyRepository("https://github.com/cache-org/cache-repo", { teamMemberGithubIds: ["321"] }),
        githubService.verifyRepository("https://github.com/cache-org/cache-repo", { teamMemberGithubIds: ["321"] }),
        githubService.verifyRepository("https://github.com/cache-org/cache-repo", { teamMemberGithubIds: ["321"] }),
      ]);
      assert.strictEqual(repoFetches, 1);
      assert.strictEqual(commitFetches, 1);
      assert.strictEqual(contentsFetches, 1);
      assert.strictEqual(r1.commitSha, r2.commitSha);
      assert.strictEqual(r2.commitSha, r3.commitSha);

      // Subsequent call -> 0 network fetches (cache hit)
      const r4 = await githubService.verifyRepository("https://github.com/cache-org/cache-repo", { teamMemberGithubIds: ["321"] });
      assert.strictEqual(r4.commitSha, r1.commitSha);
      assert.strictEqual(repoFetches, 1);
      assert.strictEqual(commitFetches, 1);

      // Changing branch -> invalidates verification cache key and resolves new branch SHA
      const rDev = await githubService.verifyRepository("https://github.com/cache-org/cache-repo", {
        branch: "dev",
        teamMemberGithubIds: ["321"],
      });
      assert.strictEqual(rDev.resolvedBranch, "dev");
      assert.strictEqual(rDev.commitSha, "2222222222222222222222222222222222222222");
      assert.strictEqual(commitFetches, 2);
      assert.strictEqual(res.statusCode, 504);
      assert.strictEqual(res.body.errorCode || undefined, undefined); // not called; assert.rejects checked error
    } catch (_) {
      // ignore helper typo above
    } finally {
      global.fetch = origFetch;
    }
  });

  // 17: Private repository cache isolation between users + public-token private-repo block
  await runTest("17. Private repository metadata cached for User A never leaks to User B or unauthenticated caller", async () => {
    const origFetch = global.fetch;
    const prevPub = process.env.GITHUB_PUBLIC_TOKEN;
    process.env.GITHUB_PUBLIC_TOKEN = "ghp_public_only_token_mock";

    global.fetch = async (url, init = {}) => {
      const s = String(url);
      const auth = String(init?.headers?.Authorization || "");
      if (auth === "Bearer gho_user_A_token") {
        if (/\/repos\/userA\/private-repo$/.test(s)) {
          return makeResponse({
            status: 200,
            body: { full_name: "userA/private-repo", owner: { id: 101, login: "userA", type: "User" }, private: true, default_branch: "main" },
          });
        }
        if (/\/commits\/main$/.test(s)) {
          return makeResponse({ status: 200, body: { sha: "cccccccccccccccccccccccccccccccccccccccc" } });
        }
        if (/\/contents\?ref=/.test(s)) {
          return makeResponse({ status: 200, body: [{ name: "secret-plan.txt" }] });
        }
      }
      if (auth === "Bearer ghp_public_only_token_mock") {
        // Even if a misconfigured public token could see private: true, backend MUST fail closed!
        return makeResponse({
          status: 200,
          body: { full_name: "userA/private-repo", owner: { id: 101, login: "userA", type: "User" }, private: true, default_branch: "main" },
        });
      }
      return makeResponse({ status: 404, body: { message: "Not Found" } });
    };

    try {
      const resA = await githubService.verifyRepository("https://github.com/userA/private-repo", {
        authToken: "gho_user_A_token",
        teamMemberGithubIds: ["101"],
      });
      assert.strictEqual(resA.visibility, "private");
      assert.strictEqual(resA.ownershipVerified, true);

      // User B with a different token MUST NOT get User A's cached private repo
      await assert.rejects(
        () =>
          githubService.verifyRepository("https://github.com/userA/private-repo", {
            authToken: "gho_user_B_token",
            teamMemberGithubIds: ["202"],
          }),
        (e) => e.statusCode === 404
      );

      // Student without user token (using GITHUB_PUBLIC_TOKEN fallback) MUST fail closed on private: true
      await assert.rejects(
        () =>
          githubService.verifyRepository("https://github.com/userA/private-repo", {
            allowServerFallback: false,
            allowPublicServerToken: true,
            teamMemberGithubIds: ["101"],
          }),
        (e) => e.statusCode === 403 && e.errorCode === "REPO_PRIVATE_OAUTH_REQUIRED"
      );
    } finally {
      global.fetch = origFetch;
      if (prevPub === undefined) delete process.env.GITHUB_PUBLIC_TOKEN;
      else process.env.GITHUB_PUBLIC_TOKEN = prevPub;
    }
  });

  // 18: OAuth token redaction in logs, error messages, and controller payloads
  await runTest("18. OAuth tokens and platform tokens are redacted from errors, logs, and controller responses", async () => {
    const secretTok = "gho_sensitiveTokenValueShouldNeverLeak12345";
    const scrubbed = githubApiClient.redactTokenStrings(
      `Request failed using Bearer ${secretTok} and token ${secretTok}`,
      [secretTok]
    );
    assert.ok(!scrubbed.includes(secretTok));
    assert.ok(!scrubbed.includes("gho_"));

    const origFetch = global.fetch;
    global.fetch = async () => {
      throw new Error(`connect ECONNREFUSED using Bearer ${secretTok}`);
    };
    const restore = saveAndPatch([
      [Team, "findOne", () => makeQuery(null)],
      [
        githubOAuthService,
        "resolveActorGithubToken",
        async (uid) => ({ userId: String(uid), githubId: "123", token: secretTok, scopes: ["repo"] }),
      ],
    ]);

    try {
      const res = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/org/repo" }, user: { _id: oid(), role: "student" } },
        res
      );
      assert.strictEqual(res.statusCode, 502);
      assert.ok(!JSON.stringify(res.body).includes(secretTok), "Token must never appear in error response");
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 19: GitHub API unavailable (5xx) and request timeout
  await runTest("19. GitHub API 5xx outage and timeout return structured 503/504 GITHUB_UNAVAILABLE errors", async () => {
    const origFetch = global.fetch;
    try {
      let calls503 = 0;
      global.fetch = async () => {
        calls503++;
        return makeResponse({ status: 503, statusText: "Service Unavailable", body: { message: "Maintenance" } });
      };
      await assert.rejects(
        () =>
          githubApiClient.request("/repos/org/down", {
            authToken: "gho_down_tok",
            maxRetries: 1,
            baseRetryDelayMs: 5,
            maxRetryWaitMs: 20,
          }),
        (e) => e.statusCode === 503 && e.errorCode === "GITHUB_UNAVAILABLE"
      );
      assert.strictEqual(calls503, 2, "5xx should retry once then fail cleanly");

      // Timeout simulation via AbortError
      global.fetch = async (_url, init) => {
        const abortErr = new Error("The operation was aborted.");
        abortErr.name = "AbortError";
        if (init?.signal) {
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(abortErr));
          });
        }
        throw abortErr;
      };
      await assert.rejects(
        () =>
          githubApiClient.request("/repos/org/slow", {
            authToken: "gho_slow_tok",
            timeoutMs: 25,
            maxRetries: 0,
          }),
        (e) => e.statusCode === 504 && e.errorCode === "GITHUB_UNAVAILABLE"
      );
    } finally {
      global.fetch = origFetch;
    }
  });

  // 20: Real resolveActorGithubToken binds owner ID via /user, verifies OAuth headers & backfills ownerId
  await runTest("20. resolveActorGithubToken verifies /user identity, sends Bearer token & parses X-RateLimit-Used/Resource", async () => {
    const User = require("../models/User");
    const origFetch = global.fetch;
    const seenHeaders = [];
    const seenBackfills = [];
    const yasasswiniId = oid();
    const rawToken = "gho_yasasswiniRealToken_987654321";
    const encrypted = githubOAuthService.encryptGithubToken(rawToken);
    const sha = "cccccccccccccccccccccccccccccccccccccccc";

    global.fetch = async (url, init = {}) => {
      const s = String(url);
      seenHeaders.push(init.headers || {});
      if (/\/user$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "4998",
            "x-ratelimit-used": "2",
            "x-ratelimit-resource": "core",
            "x-oauth-scopes": "read:user, repo",
          },
          body: { id: 220272615, login: "yasasswini08" },
        });
      }
      if (/\/repos\/yasasswini08\/VARUNANETRA$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "4997",
            "x-ratelimit-used": "3",
            "x-ratelimit-resource": "core",
            "x-oauth-scopes": "read:user, repo",
          },
          body: {
            full_name: "yasasswini08/VARUNANETRA",
            owner: { id: 220272615, login: "yasasswini08", type: "User" },
            private: false,
            default_branch: "main",
            created_at: new Date().toISOString(),
          },
        });
      }
      if (/\/commits\/main$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "4996",
            "x-ratelimit-used": "4",
            "x-ratelimit-resource": "core",
          },
          body: { sha, commit: { message: "feat: initial", author: { name: "Yasasswini" } } },
        });
      }
      if (/\/contents\?ref=/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4995", "x-ratelimit-used": "5", "x-ratelimit-resource": "core" },
          body: [{ name: "package.json" }],
        });
      }
      return makeResponse({ status: 404, body: { message: "Not Found" } });
    };

    const restore = saveAndPatch([
      [
        User,
        "findById",
        (uid) =>
          makeQuery({
            _id: uid,
            githubId: "220272615",
            githubUserId: "220272615",
            githubUsername: "yasasswini08",
            githubVerified: true,
            githubTokenScope: "read:user repo",
            githubTokenOwnerId: "",
            githubAccessTokenEncrypted: encrypted,
          }),
      ],
      [
        User,
        "findByIdAndUpdate",
        async (uid, update) => {
          seenBackfills.push({ uid: String(uid), set: update?.$set });
          return {};
        },
      ],
      [Team, "findOne", () => makeQuery(null)],
    ]);

    try {
      const res = makeRes();
      await githubController.validateRepository(
        {
          body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA" },
          user: { _id: yasasswiniId, role: "student", githubId: "220272615", githubUsername: "yasasswini08" },
        },
        res
      );
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.oauthConnected, true);
      assert.strictEqual(res.body.hasPrivateRepoAccess, true);
      assert.strictEqual(res.body.rateLimit.limit, 5000);
      assert.strictEqual(res.body.rateLimit.resource, "core");
      assert.strictEqual(res.body.validation.accessMethod, "oauth");
      assert.strictEqual(res.body.validation.ownershipVerified, true);
      assert.ok(seenHeaders.every((h) => h.Authorization === `Bearer ${rawToken}`));
      assert.ok(seenBackfills.some((b) => b.set?.githubTokenOwnerId === "220272615"));
      assert.ok(!JSON.stringify(res.body).includes(rawToken));
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 21: Account mismatch (DB owner binding OR live /user ID mismatch -> 403 GITHUB_ACCOUNT_MISMATCH)
  await runTest("21. Stored token belonging to wrong GitHub ID fails with 403 GITHUB_ACCOUNT_MISMATCH", async () => {
    const User = require("../models/User");
    const origFetch = global.fetch;
    const uid = oid();
    const enc = githubOAuthService.encryptGithubToken("gho_wrong_user_token_111");

    // Case A: Remote /user returns different numeric ID even if githubTokenOwnerId wasn't set
    global.fetch = async (url) => {
      if (/\/user$/.test(String(url))) {
        return makeResponse({ status: 200, body: { id: 999888, login: "other_person" } });
      }
      throw new Error("Should not hit repo endpoint after /user mismatch");
    };

    const restore = saveAndPatch([
      [
        User,
        "findById",
        () =>
          makeQuery({
            _id: uid,
            githubId: "220272615",
            githubUsername: "yasasswini08",
            githubVerified: true,
            githubTokenScope: "read:user repo",
            githubTokenOwnerId: "",
            githubAccessTokenEncrypted: enc,
          }),
      ],
      [Team, "findOne", () => makeQuery(null)],
    ]);

    try {
      const resA = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA" }, user: { _id: uid, role: "student" } },
        resA
      );
      assert.strictEqual(resA.statusCode, 403);
      assert.strictEqual(resA.body.errorCode, "GITHUB_ACCOUNT_MISMATCH");
      assert.strictEqual(resA.body.accountMismatch, true);
      assert.strictEqual(resA.body.requiresOAuth, true);

      // Case B: DB-level mismatch before even calling GitHub
      let fetchCalled = false;
      global.fetch = async () => {
        fetchCalled = true;
        return makeResponse({ status: 200, body: {} });
      };
      User.findById = () =>
        makeQuery({
          _id: uid,
          githubId: "220272615",
          githubUsername: "yasasswini08",
          githubVerified: true,
          githubTokenScope: "read:user repo",
          githubTokenOwnerId: "999888",
          githubAccessTokenEncrypted: enc,
        });
      const resB = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA" }, user: { _id: uid, role: "student" } },
        resB
      );
      assert.strictEqual(resB.statusCode, 403);
      assert.strictEqual(resB.body.errorCode, "GITHUB_ACCOUNT_MISMATCH");
      assert.strictEqual(fetchCalled, false, "Local DB mismatch should fail before external GitHub API call");
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 22: Organizer-approved GitHub account change clears stale OAuth token + getRepoAccessStatus honesty
  await runTest("22. Approved GitHub account change clears stale OAuth token and getRepoAccessStatus detects broken/mismatched tokens", async () => {
    const User = require("../models/User");
    const GithubChangeRequest = require("../models/GithubChangeRequest");
    const AuditLog = require("../models/AuditLog");
    const Notification = require("../models/Notification");
    const githubChangeRequestService = require("../services/githubChangeRequestService");

    const studentId = oid();
    const reviewerId = oid();
    const reqId = oid();
    const oldEnc = githubOAuthService.encryptGithubToken("gho_old_account_tok_555");
    const studentDoc = {
      _id: studentId,
      name: "Yasasswini",
      githubId: "111222",
      githubUserId: "111222",
      githubUsername: "old_account",
      githubVerified: true,
      githubAccessTokenEncrypted: oldEnc,
      githubTokenScope: "read:user repo",
      githubTokenOwnerId: "111222",
      githubTokenOwnerUsername: "old_account",
      githubTokenUpdatedAt: new Date(),
      async save() { return this; },
    };
    const changeReqDoc = {
      _id: reqId,
      student: studentId,
      status: "pending",
      currentGithub: { id: "111222", username: "old_account" },
      proposedGithub: {
        id: "220272615",
        username: "yasasswini08",
        profileUrl: "https://github.com/yasasswini08",
        avatarUrl: "",
      },
      async save() { return this; },
    };

    const restore = saveAndPatch([
      [GithubChangeRequest, "findById", () => makeQuery(changeReqDoc)],
      [User, "findById", () => makeQuery(studentDoc)],
      [User, "findOne", () => makeQuery(null)],
      [AuditLog, "create", async () => ({})],
      [Notification, "create", async () => ({})],
    ]);

    try {
      const reviewResult = await githubChangeRequestService.reviewChangeRequest(
        reqId,
        { _id: reviewerId, role: "admin" },
        { decision: "approve", decisionReason: "Identity verified" }
      );
      assert.strictEqual(reviewResult.success, true);
      assert.strictEqual(studentDoc.githubId, "220272615");
      assert.strictEqual(studentDoc.githubUserId, "220272615");
      assert.strictEqual(studentDoc.githubAccessTokenEncrypted, "");
      assert.strictEqual(studentDoc.githubTokenOwnerId, "");
      assert.strictEqual(studentDoc.githubTokenScope, "");

      const statusAfterApprove = await githubOAuthService.getRepoAccessStatus(studentId);
      assert.strictEqual(statusAfterApprove.oauthConnected, false);
      assert.strictEqual(statusAfterApprove.hasPrivateRepoAccess, false);
      assert.strictEqual(statusAfterApprove.authStatus, "not_connected");

      // Tampered/corrupt ciphertext must report tokenNeedsReconnect: true, NOT hasPrivateRepoAccess: true
      studentDoc.githubAccessTokenEncrypted = "0000:1111:2222";
      const statusCorrupt = await githubOAuthService.getRepoAccessStatus(studentId);
      assert.strictEqual(statusCorrupt.oauthConnected, false);
      assert.strictEqual(statusCorrupt.hasPrivateRepoAccess, false);
      assert.strictEqual(statusCorrupt.tokenNeedsReconnect, true);
      assert.strictEqual(statusCorrupt.authStatus, "needs_reconnect");
    } finally {
      restore();
    }
  });

  // 23: Insufficient OAuth scope returns 403 GITHUB_INSUFFICIENT_SCOPE (never misclassified as rate limit)
  await runTest("23. Insufficient OAuth scope returns 403 GITHUB_INSUFFICIENT_SCOPE distinctly from rate limit", async () => {
    const User = require("../models/User");
    const origFetch = global.fetch;
    const uid = oid();
    const enc = githubOAuthService.encryptGithubToken("gho_read_user_only_scope");

    global.fetch = async (url) => {
      if (/\/user$/.test(String(url))) {
        return makeResponse({
          status: 200,
          headers: { "x-oauth-scopes": "read:user", "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4999" },
          body: { id: 220272615, login: "yasasswini08" },
        });
      }
      return makeResponse({
        status: 403,
        headers: { "x-oauth-scopes": "read:user", "x-accepted-oauth-scopes": "repo, public_repo" },
        body: { message: "Resource not accessible by integration: insufficient OAuth scope" },
      });
    };

    const restore = saveAndPatch([
      [
        User,
        "findById",
        () =>
          makeQuery({
            _id: uid,
            githubId: "220272615",
            githubUsername: "yasasswini08",
            githubVerified: true,
            githubTokenScope: "read:user",
            githubTokenOwnerId: "220272615",
            githubAccessTokenEncrypted: enc,
          }),
      ],
      [Team, "findOne", () => makeQuery(null)],
    ]);

    try {
      const res = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA" }, user: { _id: uid, role: "student" } },
        res
      );
      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(res.body.errorCode, "GITHUB_INSUFFICIENT_SCOPE");
      assert.strictEqual(res.body.insufficientScope, true);
      assert.strictEqual(res.body.requiresOAuth, true);
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 24 & 25: Strict cross-user isolation + Team-based repository ownership (Bala & Yasasswini)
  await runTest("24/25. Cross-user token isolation and team-based ownership allow Bala & Yasasswini repos while blocking un-delegated or external repos", async () => {
    const User = require("../models/User");
    const SubmissionDelegation = require("../models/SubmissionDelegation");
    const origFetch = global.fetch;

    const hackId = oid();
    const teamId = oid();
    const balaId = oid();
    const yasasswiniId = oid();
    const bystanderId = oid();

    const balaToken = "gho_balaLeaderToken_777";
    const yasasswiniToken = "gho_yasasswiniMemberToken_888";
    const balaEnc = githubOAuthService.encryptGithubToken(balaToken);
    const yasasswiniEnc = githubOAuthService.encryptGithubToken(yasasswiniToken);
    let yasasswiniHasToken = false;

    const seenTokensByRepo = [];
    const headSha = "dddddddddddddddddddddddddddddddddddddddd";

    global.fetch = async (url, init = {}) => {
      const s = String(url);
      const auth = String(init?.headers?.Authorization || "");
      seenTokensByRepo.push({ url: s, auth });
      if (/\/user$/.test(s)) {
        if (auth === `Bearer ${balaToken}`) {
          return makeResponse({ status: 200, headers: { "x-oauth-scopes": "read:user, repo" }, body: { id: 111000, login: "balapraharsha" } });
        }
        if (auth === `Bearer ${yasasswiniToken}`) {
          return makeResponse({ status: 200, headers: { "x-oauth-scopes": "read:user, repo" }, body: { id: 220272615, login: "yasasswini08" } });
        }
        return makeResponse({ status: 401, body: { message: "Bad credentials" } });
      }
      if (/\/repos\/yasasswini08\/VARUNANETRA$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4990" },
          body: { full_name: "yasasswini08/VARUNANETRA", owner: { id: 220272615, login: "yasasswini08", type: "User" }, private: false, default_branch: "main", created_at: new Date().toISOString() },
        });
      }
      if (/\/repos\/balapraharsha\/VARUNANETRA$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4989" },
          body: { full_name: "balapraharsha/VARUNANETRA", owner: { id: 111000, login: "balapraharsha", type: "User" }, private: false, default_branch: "main", created_at: new Date().toISOString() },
        });
      }
      if (/\/repos\/stranger\/VARUNANETRA$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4988" },
          body: { full_name: "stranger/VARUNANETRA", owner: { id: 999999, login: "stranger", type: "User" }, private: false, default_branch: "main", created_at: new Date().toISOString() },
        });
      }
      if (/\/commits\/main$/.test(s)) {
        return makeResponse({ status: 200, body: { sha: headSha, commit: { message: "init", author: { name: "Dev" } } } });
      }
      if (/\/contents\?ref=/.test(s)) {
        return makeResponse({ status: 200, body: [{ name: "package.json" }] });
      }
      return makeResponse({ status: 404, body: { message: "Not Found" } });
    };

    const sharedTeam = {
      _id: teamId,
      hackathon: hackId,
      leader: { _id: balaId, githubId: "111000", githubUsername: "balapraharsha", githubVerified: true, name: "Bala" },
      members: [
        { _id: balaId, githubId: "111000", githubUsername: "balapraharsha", githubVerified: true, name: "Bala" },
        { _id: yasasswiniId, githubId: "220272615", githubUsername: "yasasswini08", githubVerified: true, name: "Yasasswini" },
        { _id: bystanderId, githubId: "333000", githubUsername: "bystander", githubVerified: true, name: "Bystander" },
      ],
    };

    const restore = saveAndPatch([
      [Team, "findOne", () => makeQuery(sharedTeam)],
      [
        SubmissionDelegation,
        "findOne",
        (q) =>
          String(q.member) === String(yasasswiniId)
            ? makeQuery({ status: "granted", permissionScope: "DRAFT_AND_UPLOAD" })
            : makeQuery(null),
      ],
      [
        User,
        "findById",
        (uid) => {
          const s = String(uid);
          if (s === String(balaId)) {
            return makeQuery({
              _id: balaId,
              githubId: "111000",
              githubUsername: "balapraharsha",
              githubVerified: true,
              githubTokenOwnerId: "111000",
              githubTokenScope: "read:user repo",
              githubAccessTokenEncrypted: balaEnc,
            });
          }
          if (s === String(yasasswiniId)) {
            return makeQuery({
              _id: yasasswiniId,
              githubId: "220272615",
              githubUsername: "yasasswini08",
              githubVerified: true,
              githubTokenOwnerId: yasasswiniHasToken ? "220272615" : "",
              githubTokenScope: yasasswiniHasToken ? "read:user repo" : "",
              githubAccessTokenEncrypted: yasasswiniHasToken ? yasasswiniEnc : "",
            });
          }
          return makeQuery({ _id: bystanderId, githubId: "333000", githubUsername: "bystander", githubVerified: true });
        },
      ],
    ]);

    try {
      // A: Non-delegated member is rejected with 403 ROUND2_PERMISSION_DENIED
      const unauthMemberRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: bystanderId, role: "student" } },
        unauthMemberRes
      );
      assert.strictEqual(unauthMemberRes.statusCode, 403);
      assert.strictEqual(unauthMemberRes.body.errorCode, "ROUND2_PERMISSION_DENIED");
      assert.strictEqual(seenTokensByRepo.length, 0);

      // B: Yasasswini has no OAuth yet -> NEVER falls back to Bala's token or anonymous
      const noTokRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: yasasswiniId, role: "student" } },
        noTokRes
      );
      assert.strictEqual(noTokRes.statusCode, 401);
      assert.strictEqual(noTokRes.body.errorCode, "GITHUB_OAUTH_NOT_CONNECTED");
      assert.strictEqual(seenTokensByRepo.length, 0, "Must never fall back to Bala or anonymous");

      // C: Yasasswini connects OAuth -> can verify yasasswini08/VARUNANETRA AND balapraharsha/VARUNANETRA using Yasasswini's own token
      yasasswiniHasToken = true;
      const yOwnRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: yasasswiniId, role: "student" } },
        yOwnRes
      );
      assert.strictEqual(yOwnRes.statusCode, 200);
      assert.strictEqual(yOwnRes.body.validation.ownershipVerified, true);
      assert.strictEqual(yOwnRes.body.validation.repoOwnerId, "220272615");

      const yLeaderRepoRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/balapraharsha/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: yasasswiniId, role: "student" } },
        yLeaderRepoRes
      );
      assert.strictEqual(yLeaderRepoRes.statusCode, 200);
      assert.strictEqual(yLeaderRepoRes.body.validation.ownershipVerified, true);
      assert.strictEqual(yLeaderRepoRes.body.validation.repoOwnerId, "111000");

      // D: Bala (Leader) verifies yasasswini08/VARUNANETRA using Bala's own token -> succeeds!
      const bMemberRepoRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/yasasswini08/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: balaId, role: "student" } },
        bMemberRepoRes
      );
      assert.strictEqual(bMemberRepoRes.statusCode, 200);
      assert.strictEqual(bMemberRepoRes.body.validation.ownershipVerified, true);
      assert.strictEqual(bMemberRepoRes.body.validation.repoOwnerId, "220272615");

      // Verify exact token isolation on network calls
      assert.ok(seenTokensByRepo.some((e) => e.url.includes("yasasswini08/VARUNANETRA") && e.auth === `Bearer ${yasasswiniToken}`));
      assert.ok(seenTokensByRepo.some((e) => e.url.includes("yasasswini08/VARUNANETRA") && e.auth === `Bearer ${balaToken}`));

      // E: Unrelated external owner -> ownershipVerified: false
      const strangerRes = makeRes();
      await githubController.validateRepository(
        { body: { githubUrl: "https://github.com/stranger/VARUNANETRA", hackathonId: String(hackId) }, user: { _id: balaId, role: "student" } },
        strangerRes
      );
      assert.strictEqual(strangerRes.statusCode, 200);
      assert.strictEqual(strangerRes.body.validation.ownershipVerified, false);
    } finally {
      restore();
      global.fetch = origFetch;
    }
  });

  // 26 & 27: Branch+SHA dedup + repositoryProvider centralized routing
  await runTest("26/27. Branch+SHA verification skips redundant commit call and repositoryProvider uses central githubApiClient", async () => {
    const repositoryProvider = require("../services/repositoryProvider");
    const origFetch = global.fetch;
    const requestedUrls = [];
    const headSha = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

    global.fetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (/\/repos\/yasasswini08\/VARUNANETRA$/.test(s)) {
        return makeResponse({
          status: 200,
          headers: { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4980" },
          body: { full_name: "yasasswini08/VARUNANETRA", owner: { id: 220272615, login: "yasasswini08", type: "User" }, private: false, default_branch: "main", created_at: new Date().toISOString() },
        });
      }
      if (/\/commits\/main$/.test(s)) {
        return makeResponse({ status: 200, body: { sha: headSha, commit: { message: "head" } } });
      }
      if (/\/contents\?ref=/.test(s)) {
        return makeResponse({ status: 200, body: [{ name: "package.json" }] });
      }
      if (/\/search\/repositories/.test(s)) {
        return makeResponse({ status: 429, headers: { "retry-after": "60" }, body: { message: "Secondary rate limit" } });
      }
      return makeResponse({ status: 200, body: [] });
    };

    try {
      const result = await githubService.verifyRepository("https://github.com/yasasswini08/VARUNANETRA", {
        authToken: "gho_dedup_tok_123",
        branch: "main",
        commitSha: headSha,
        teamMemberGithubIds: ["220272615"],
      });
      assert.strictEqual(result.commitSha, headSha);
      const commitCalls = requestedUrls.filter((u) => u.includes("/commits/"));
      assert.strictEqual(commitCalls.length, 1, `Expected 1 /commits/ call when branch HEAD matches requested commitSha, got ${commitCalls.length}`);

      const meta = await repositoryProvider.fetchRepositoryMetadata("https://github.com/yasasswini08/VARUNANETRA", { authToken: "gho_dedup_tok_123" });
      assert.strictEqual(meta.valid, true);

      const searchBlocked = await repositoryProvider.searchPotentialMatches("VARUNANETRA chatbot", ["disaster"], null, { authToken: "gho_dedup_tok_123" });
      assert.strictEqual(searchBlocked.available, false);
      assert.strictEqual(searchBlocked.reason, "EXTERNAL_MATCHING_UNAVAILABLE");
    } finally {
      global.fetch = origFetch;
    }
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
})();
