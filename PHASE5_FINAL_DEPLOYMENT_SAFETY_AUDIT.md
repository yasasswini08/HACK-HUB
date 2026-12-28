# HackHub Phase 5 — Final Pre-Deployment Safety Audit

**Audit Date:** 2026-12-28  
**Mode:** Strictly Read-Only Audit (zero code/Dockerfile/adapter modifications, zero `.env` access, zero live DB/EC2/Render/Vercel connections, zero commits/pushes/deployments, zero migrations executed).  
**Supersedes / Refines:** Tightens Phase 4 index-sync and EC2 concurrency guidance in [PRODUCTION_DEPLOYMENT_READINESS.md](file:///Users/yasasswini_idimukkala/Desktop/hhpp/PRODUCTION_DEPLOYMENT_READINESS.md).  
**Final Verdict:** **`READY FOR CONTROLLED DEPLOYMENT`** *(strictly conditioned on the non-destructive index plan, EC2 `MAX_CONCURRENT_JOBS=1` / `MAX_ACTIVE_PREVIEWS=2` throttling, and coordinated rollback sequence below)*

---

## Executive Findings Summary (By Severity)

| ID | Severity | Finding | Evidence / File Reference | Required Pre-Deploy Control |
|---|---|---|---|---|
| **F-1** | **HIGH** | Phase 4 recommended running `syncIndexes` per model; **blind `Model.syncIndexes()` drops non-schema indexes** (Atlas manual/Advisor/legacy rollback indexes) and aborts mid-run on pre-existing duplicates (`E11000`). | [config/db.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/config/db.js#L120-L123) (`autoIndex: !isHardenedEnv()`), `grep syncIndexes` returned `0` | Run read-only `getIndexes()` + duplicate aggregation probes first; use **additive `createIndex()` only** (never `syncIndexes()` during deploy). |
| **F-2** | **HIGH** | Default worker limits (`MAX_CONCURRENT_JOBS=2`, `MAX_ACTIVE_PREVIEWS=4`) overcommit a **`~3.7 GiB` RAM / 2 vCPU EC2 host** (`~5.2–6.0 GiB` worst-case RAM across active cgroups, RAM `tmpfs`, sidecar proxies, and lingering previews). | [execution-worker/server.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/server.js#L29), [previewSessionManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/previewSessionManager.js#L16-L20), [resourcePlanner.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/resourcePlanner.js#L15-L185), [isolationRuntime.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js#L280-L315) | Pin `MAX_CONCURRENT_JOBS=1`, `MAX_ACTIVE_PREVIEWS=2`, `MAX_PREVIEW_TTL_MS=120000`, `MAX_WORKER_MEMORY_MB=1536`, `EXECUTION_DEPENDENCY_CACHE_MAX_MB=300`, and EBS-backed `TMPDIR` / cache dir. |
| **F-3** | **HIGH** | `User.js` unique partial indexes on `githubId` & `githubUserId` filter `{ $type: "string" }`, which **matches empty string `""`**. Any legacy production users with `githubId: ""` will fail unique index creation (`E11000`). | [User.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/User.js#L234-L242), [User.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/User.js#L347-L360) | Run pre-flight duplicate/empty-string check on `users.githubId` / `users.githubUserId` before creating indexes. |
| **F-4** | **MEDIUM** | **Coordinated Rollback Trap:** Rolling back Frontend alone restores the `/api/api/` preview URL 404 bug; rolling back Backend alone while newer Worker runs causes Phase 2 `errorCode` enum values (`UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED`, `DISK_QUOTA_EXCEEDED`, `JOB_CANCELLED`) & `structuredError`/`resourcePlan` to be dropped. | [ExecutionJob.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js#L128-L170), [executions.ts](file:///Users/yasasswini_idimukkala/Desktop/hhpp/hackhub-ai-frontend-comms/src/api/executions.ts#L148-L157) | Always roll back Frontend + Backend together (and Worker -> Backend -> Frontend if reverting below Phase 2/3), and **never** drop MongoDB unique/compound indexes during rollback. |
| **F-5** | **MEDIUM** | Under `MAX_CONCURRENT_JOBS=1`, `executionService.js` only retries HTTP `429` 3 times (`1s + 2s` wait), so two simultaneous judge/student runs collide cleanly (`FAILED` with `HTTP 429`) instead of queueing >3s. | [executionService.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/services/executionService.js#L714-L746) | Documented operational behavior for 1-slot EC2 sizing (user retries once active run finishes) and batch evaluations stay `organizer_batch` serialized (`keepPreviewAliveMs: 0`). |
| **F-6** | **MEDIUM** | Bookworm `amd64` ships `golang-go 1.19` and `rustc 1.63 / cargo 0.66`: Go `>=1.21` features fail compile; Rust external crates fail both MSRV and Cargo `0.66` git-index (`github.com` blocked); Composer GitHub zipballs hit strict proxy allowlist; Ruby lacks `build-essential`. | [Dockerfile.sandbox](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile.sandbox#L9-L28), [packageManifestValidator.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/packageManifestValidator.js#L15-L30) | Accept as documented Phase 2 universal boundaries for this deploy; only upgrade Go/Rust in a dedicated post-deploy sandbox bump. |
| **F-7** | **LOW** | `Hackathon.js` has `0` declared indexes; `Team.js` `{ hackathon: 1, inviteCode: 1 }, { sparse: true }` still indexes every doc because `hackathon` is required; no TTL (`expireAfterSeconds`) indexes exist across all 40 models. | [Hackathon.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Hackathon.js), [Team.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Team.js#L526-L527) | Non-blocking; monitor collection sizes (`executionjobs`, `auditlogs`, `notifications`) over time. |

---

## 1. MongoDB Index & Migration Safety Audit

### 1.1 Verified Schema & Index Inventory (All 40 Models Audited)
Inspected all 40 files in `HackHub-AI-backend-comms/HackHub-AI/models/*.js` and migration scripts in `HackHub-AI/scripts/` (`backfillMissingHackathonRounds.js`, `migrateRoundDeliveryModes.js`, `resetDatabase.js`, `verifyStagingDbConnection.js`).

- **Production Connection Behavior ([config/db.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/config/db.js#L120-L123)):** `autoIndex: !isHardenedEnv()` sets `autoIndex: false` in `production` and `staging`. No application file invokes `syncIndexes()` or `createIndexes()` on boot.
- **Unique & Partial/Sparse Indexes Across Models Requiring Pre-Flight Verification:**
  1. [User.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/User.js#L45): `email` (`unique: true`); [User.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/User.js#L347-L360): `githubId` & `githubUserId` (`unique: true, partialFilterExpression: { <field>: { $type: "string" } }`).
     - **Duplicate-Data Risk:** Both schema fields omit `default` in `User.js`, and [githubOAuthService.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/services/githubOAuthService.js#L727) omits unlinked IDs (`undefined`). However, `$type: "string"` matches empty strings `""`, so legacy DB documents with `githubId: ""` or `githubUserId: ""` (or historical shared GitHub accounts) will fail unique index creation (`E11000`).
  2. [ExecutionJob.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js#L21-L75): `jobId` (`unique: true, index: true`), `idempotencyKey` (`default: undefined` + `{ unique: true, sparse: true }` at [line 400](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js#L400)), plus compounds `{ submission: 1, createdAt: -1 }`, `{ hackathon: 1, round: 1, team: 1 }`, `{ judge: 1, createdAt: -1 }`.
     - **Duplicate-Data Risk:** New docs omit `idempotencyKey` (`undefined`, skipped by `sparse: true`). Risk exists ONLY if legacy docs persisted explicit `idempotencyKey: null` or `""`.
  3. [SubmissionDelegation.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/SubmissionDelegation.js#L107-L110): `{ hackathon: 1, team: 1, roundNumber: 1, member: 1 }, { unique: true }` (introduced in commit `95b55cb`).
     - **Duplicate-Data Risk:** If staging/prod received duplicate delegation writes prior to index creation, unique index creation will reject with `E11000`.
  4. [SubmissionApprovalRequest.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/SubmissionApprovalRequest.js#L126-L131): `{ hackathon: 1, team: 1, roundNumber: 1, status: 1 }` (non-unique).
  5. Other Unique Indexes (Existing Pre-`0373ec2` Models):
     - [EvaluationBatch.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/EvaluationBatch.js#L45) & [L118](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/EvaluationBatch.js#L118): `idempotencyKey` (`default: undefined`, `{ unique: true, sparse: true }`).
     - [EvaluationJob.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/EvaluationJob.js#L21): `jobId` (`unique: true`).
     - [ProblemStatement.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ProblemStatement.js#L156): `presetKey` (`unique: true, sparse: true`, no default — safe unless `""` stored).
     - Compound uniques: [Team.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Team.js#L526) (`{ hackathon: 1, teamNumber: 1 }`), [Registration.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Registration.js#L285) (`{ student: 1, hackathon: 1 }`), [Submission.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Submission.js#L741) (`{ hackathon: 1, team: 1 }`), [SubmissionVersion.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/SubmissionVersion.js#L252) (`{ submission: 1, versionNumber: 1 }`), [ReviewRound.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ReviewRound.js#L967) (`{ hackathon: 1, roundNumber: 1 }`), [JudgeAssignment.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/JudgeAssignment.js#L101) (`{ round: 1, judge: 1, team: 1 }`), [Judgment.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Judgment.js#L438) (`{ reviewRound: 1, team: 1 }`), [EvaluationScore.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/EvaluationScore.js#L131) (`{ reviewRound: 1, team: 1, judge: 1 }`), [AIReport.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/AIReport.js#L889) (`{ reviewRound: 1, team: 1 }`), [RoundResult.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/RoundResult.js#L474) (`{ reviewRound: 1, version: 1 }`), [QualificationRule.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/QualificationRule.js#L159) (`{ reviewRound: 1 }`), [OriginalityReport.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/OriginalityReport.js#L284) (`{ hackathon: 1, team: 1 }`), [Payment.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Payment.js#L156) (`{ registration: 1 }`).
  6. Text index: [Message.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Message.js#L62) (`{ body: "text" }`). TTL indexes (`expireAfterSeconds`): **0** across all 40 models.
- **Note on Existing Schema Additions (Commits `95b55cb`, `ee5fe3f`, & Phase 3 Working Tree):**
  All Phase 2/3/4 changes to [ExecutionJob.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js), [AuditLog.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/AuditLog.js), and [Notification.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/Notification.js) are additive (`Mixed` defaults to `null`, expanded `enum` arrays). Zero existing document rewrites are required.

### 1.2 Why Blind `Model.syncIndexes()` Is Destructive
Running `Model.syncIndexes()` blindly in production can damage live databases in four ways:
1. **Silent Index Deletion:** `syncIndexes()` diffs live collection indexes against Mongoose's current schema and executes **`dropIndex()` on every live index not identically declared in the schema** — including Atlas Performance Advisor indexes, manual ops/analytics indexes, legacy code indexes needed during rolling deploys/rollbacks, or indexes whose option names differ subtly (e.g., `sparse` vs `partialFilterExpression`).
2. **Instant `COLLSCAN` Regressions:** Dropping a live query index immediately forces full collection scans across production endpoints until recreated.
3. **Half-Failed Partial Execution:** If a unique index creation fails midway (`E11000` from dirty/legacy rows), `syncIndexes()` throws **after** having already dropped prior differing indexes.
4. **Build/Lock Disruption on Large Collections:** Unverified index drops + rebuilds consume Atlas IOPS/CPU during live traffic.

### 1.3 Safe Additive MongoDB Index Migration Plan & Verification Commands

#### Phase A — Read-Only Inspection & Duplicate-Data Probes (Execute BEFORE Any Index Build)
Run in `mongosh` against target cluster (read-only):

```javascript
// 1. Inspect existing indexes on collections touched by recent commits/phases
["users", "executionjobs", "submissiondelegations", "submissionapprovalrequests",
 "evaluationbatches", "auditlogs", "notifications", "problemstatements"].forEach((c) => {
  print("=== " + c + " ===");
  printjson(db.getCollection(c).getIndexes());
});

// 2. Check User.githubId / githubUserId for empty strings or duplicates (blocker for partialFilterExpression $type:"string")
db.users.aggregate([
  { $match: { $or: [{ githubId: "" }, { githubUserId: "" }, { githubId: null }, { githubUserId: null }] } },
  { $project: { _id: 1, role: 1, hasEmptyId: { $eq: ["$githubId", ""] }, hasEmptyUserId: { $eq: ["$githubUserId", ""] } } }
]).toArray();
db.users.aggregate([
  { $match: { githubId: { $type: "string" } } },
  { $group: { _id: "$githubId", count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]).toArray();
db.users.aggregate([
  { $match: { githubUserId: { $type: "string" } } },
  { $group: { _id: "$githubUserId", count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]).toArray();

// 3. Check ExecutionJob duplicate jobId or duplicate/null idempotencyKey
db.executionjobs.aggregate([
  { $group: { _id: "$jobId", count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]).toArray();
db.executionjobs.aggregate([
  { $match: { idempotencyKey: { $exists: true } } },
  { $group: { _id: "$idempotencyKey", count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]).toArray();

// 4. Check SubmissionDelegation uniqueness prior to unique compound index
db.submissiondelegations.aggregate([
  { $group: { _id: { h: "$hackathon", t: "$team", r: "$roundNumber", m: "$member" }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]).toArray();
```

#### Phase B — Pre-Index Remediation (ONLY if Phase A Returns Rows)
- If `users` contains `githubId: ""` or `githubUserId: ""` legacy placeholders, **$unset** only empty fields (`db.users.updateMany({ githubId: "" }, { $unset: { githubId: "" } })`) rather than storing `""` so partial `$type: "string"` indexes never collide on unlinked accounts.
- If duplicate `submissiondelegations` or `executionjobs.idempotencyKey: null` rows exist, deduplicate/unset cleanly with backup snapshot first BEFORE creating unique indexes.

#### Phase C — Additive-Only Index Creation (`createIndex` / `Model.createIndexes()` — NEVER `syncIndexes()`)
`Model.createIndexes()` (or explicit `db.<col>.createIndex(...)`) creates missing indexes idempotently **without dropping any existing Atlas indexes**:

```javascript
// Safe additive creation of newly required / Phase 2-3 critical indexes
db.executionjobs.createIndex({ jobId: 1 }, { unique: true });
db.executionjobs.createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true });
db.executionjobs.createIndex({ submission: 1, createdAt: -1 });
db.executionjobs.createIndex({ hackathon: 1, round: 1, team: 1 });
db.executionjobs.createIndex({ judge: 1, createdAt: -1 });

db.submissiondelegations.createIndex(
  { hackathon: 1, team: 1, roundNumber: 1, member: 1 },
  { unique: true }
);
db.submissionapprovalrequests.createIndex({
  hackathon: 1, team: 1, roundNumber: 1, status: 1
});
db.notifications.createIndex({ recipient: 1, read: 1, createdAt: -1 });
```

#### Phase D — Verification
- Re-run `db.<collection>.getIndexes()` and confirm `unique: true` / `sparse: true` match schema expectations, and check Atlas Index Build status (`db.currentOp({ "command.createIndexes": { $exists: true } })`) finishes empty.

---

## 2. EC2 Resource Safety Analysis (`~3.7 GiB` RAM, `2 vCPUs`)

> **Fact vs Assumption Disclosure:** Target host specs (**`~3.7 GiB` RAM / `3788 MiB`, `2 vCPUs`**) are provided as an operational constraint/assumption from user requirements (host was NOT accessed via SSH; exact AWS instance type, swapfile presence, and `/tmp` mount `df -h` / `findmnt` remain unverified until host check). All container quotas, ceilings, and defaults below are verified directly in repository code.

### 2.1 Why Default Worker Settings Overcommit `~3.7 GiB` RAM / `2 vCPUs`

Inspecting [resourcePlanner.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/resourcePlanner.js#L15-L185), [isolationRuntime.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js#L280-L315), [execution-worker/server.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/server.js#L29), and [previewSessionManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/previewSessionManager.js#L16-L20):

1. **Dynamic 50% Host Ceiling:** `getWorkerHardResourceCeiling()` sets:
   `maxAllowedRam = Math.min(2048, Math.max(1024, Math.floor(3788 * 0.5))) = 1894 MiB` per container.
   With zero swap inside student cgroups (`--memory-swap=${safeMemMb}m`), hitting that limit OOM-kills only the student container — **provided** sum of concurrent containers stays below host RAM.
2. **RAM Pressure Under Defaults (`MAX_CONCURRENT_JOBS=2` + `MAX_ACTIVE_PREVIEWS=4`):**
   - **Host OS + Docker + `cloudflared` + `node server.js`:** `~450–650 MiB` baseline resident RAM.
   - **2 Concurrent Execution Jobs (e.g., `large_frontend` / `multi_service` / `java_build` at `1536 MB` each, or `ml_heavyweight` at `1894 MB`):** `3072–3788 MiB` container memory cap.
   - **RAM-Backed `tmpfs` Mounts Per Container (`isolationRuntime.js:304-305`):** Every active job container AND every lingering preview container mounts `--tmpfs /tmp:...size=<256–512m>` AND `--tmpfs /home/hackhub:...size=128m`. These live in Linux `tmpfs` (host RAM/page cache). Under 2 builds + sidecar proxies (`installProxy.js`), active `tmpfs` + sidecar overhead adds **`~500–1280 MiB`**.
   - **4 Lingering Live Preview Containers (`MAX_ACTIVE_PREVIEWS=4`, TTL `180s`):** Preview sessions keep the full `hackhub-sandbox:latest` runtime container running in RAM alongside new `/execute` jobs (up to **6 containers** total: 2 running builds + 4 live previews). At `~150–350 MiB` RSS each (+ `tmpfs`), 4 previews add **`~600–1400 MiB`**.
   - **Total Worst-Case Commit:** `~5.2–6.0 GiB` demand on **`~3.7 GiB` physical RAM** -> **host OOM killer can terminate `dockerd`, `cloudflared`, or `hackhub-worker`!**
3. **CPU Contention:** `2 vCPUs` cannot cleanly run 2 concurrent `--cpus=1.5` builds (`3.0 vCPU` demand) + 4 preview containers + host Docker overlay2 compression without severe throttling (especially on burstable `t3` instances if CPU credits drain).
4. **Disk & `/var/cache/hh-job` Scratch Pressure:**
   - Pre-installed `hackhub-sandbox:latest` image (`~2.92 GB` ARM64; comparable on `amd64`), plus `EXECUTION_DEPENDENCY_CACHE_MAX_MB=500 MB`, plus 1–2 active jobs (`up to 1.5 GB` workspace + `/var/cache/hh-job` scratch each), plus up to `MAX_ACTIVE_PREVIEWS` live workspaces (`up to 600 MB` each before eviction).
   - **Ubuntu `/tmp` Hazard:** [sandboxRunner.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/sandboxRunner.js#L180) and [dependencyCache.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/dependencyCache.js#L17) default to `os.tmpdir()` (`/tmp`) for `hackhub-sandboxes` (host workspace + `/var/cache/hh-job` scratch) and tarball caches. **If Ubuntu `/tmp` is mounted as `tmpfs`, workspace + scratch writes consume host RAM instead of EBS disk!**

### 2.2 Recommended Conservative Worker Settings (`3.7 GiB RAM / 2 vCPUs`)

| Worker Env Variable | Code Default | Recommended (`3.7 GiB / 2 vCPU`) | Rationale (Preserves Security Boundaries) |
|---|---:|---:|---|
| `MAX_CONCURRENT_JOBS` | `2` | **`1`** | Eliminates concurrent build RAM/CPU collision; peak single build <= `1536 MB` + `<= 512 MB` `tmpfs` fits `3.7 GiB` safely. |
| `MAX_ACTIVE_PREVIEWS` | `4` | **`2`** | Limits lingering preview containers + active job to max **3** live containers total (`~300–700 MiB` preview RSS). |
| `MAX_PREVIEW_TTL_MS` | `180000` | **`120000`** | Releases preview container RAM and sandbox disk after 2 minutes idle (`clamped >= 15s, <= 300s`). |
| `MAX_WORKER_MEMORY_MB` | `1894` (50% host) | **`1536`** | Matches `large_frontend`/`multi_service`/`java_build`/`scientific_python`/`computer_vision`/`systems_compiled` cleanly (`1536 MB`), leaving `> 2.1 GiB` for tmpfs, previews, OS & Docker overhead without weakening cgroup hard limits. *(Note: `ml_heavyweight` will also clamp at `1536 MB`, while `torch`/`tensorflow` already fail preflight disk check.)* |
| `MAX_WORKER_TMPFS_MB` | `512` | **`384`** *(or `512` if `MAX_CONCURRENT_JOBS=1`)* | Keeps single-container RAM `tmpfs` bounded while supporting `large_frontend`/`multi_service`. |
| `MAX_WORKER_DISK_QUOTA_MB` | `750` | **`750`** | Unchanged; supports all profiles up to `ml_heavyweight` cap. |
| `MAX_WORKER_SCRATCH_MB` | `800` | **`750`** | Unchanged; bounds `/var/cache/hh-job` scratch usage. |
| `EXECUTION_DEPENDENCY_CACHE_MAX_MB` | `500` | **`300`** | Bounds LRU tarball cache disk footprint cleanly. |
| `EXECUTION_DEPENDENCY_CACHE_DIR` | `/tmp/hackhub-dep-cache` | **`/var/lib/hackhub-worker/dep-cache`** | Forces EBS disk path rather than `/tmp`. |
| Host `TMPDIR` (systemd unit) | OS default (`/tmp`) | **`/var/lib/hackhub-worker/tmp`** | Guarantees `hackhub-sandboxes` & `/var/cache/hh-job` scratch bind-mounts sit on EBS disk even if host `/tmp` is `tmpfs`. |

- **Operational Consequence Note:** With `MAX_CONCURRENT_JOBS=1`, [executionService.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/services/executionService.js#L723-L735) only retries `429` for `1s + 2s = 3s`, so overlapping user requests fail fast with `HTTP 429` (`Retry shortly`); organizer batch evaluations serialize via `organizer_batch` (`keepPreviewAliveMs: 0`).
- **Recommended Monitoring Thresholds (EC2 Host & Worker):**
  - **Host RAM Available (`MemAvailable`):** Warn `< 800 MiB`; Critical `< 400 MiB` -> check `docker ps` & inspect `/health`.
  - **Disk Utilization (EBS `/` and `/var/lib/docker` + `/var/lib/hackhub-worker`):** Warn `> 75%` (or `< 8 GiB` free); Critical `> 85%` (or `< 4 GiB` free) -> pause new runs / prune stale exited non-active images carefully.
  - **Dangling Containers / Networks:** Alert if `docker ps -a -f name=hh_` count `> MAX_CONCURRENT_JOBS + MAX_ACTIVE_PREVIEWS + 1` or exited `hh_` containers persist > 60s, or `docker network ls -f name=hh_` shows leaked `--internal` networks when `runningJobs === 0`.
  - **`/tmp` Mount Type Check on EC2:** Verify `findmnt /tmp` — if `fstype=tmpfs`, setting `TMPDIR=/var/lib/hackhub-worker/tmp` and `EXECUTION_DEPENDENCY_CACHE_DIR` on EBS is mandatory before start.

---

## 3. Sandbox Compatibility Audit (`Dockerfile.sandbox` & Adapters)

Audited [execution-worker/Dockerfile.sandbox](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile.sandbox), all 11 adapters, [nodePackageHelper.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/nodePackageHelper.js), [packageManifestValidator.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/packageManifestValidator.js), and [dependencyResolver.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/dependencyResolver.js).

| Ecosystem | Current Sandbox (`bookworm-slim` `amd64`) | Verified Compatibility & Modern Repo Gaps | Recommendation (Zero Code Changes Now) |
|---|---|---|---|
| **Node.js / npm / pnpm / yarn** | `Node v20.20.2`, `npm 11.21.3`, `pnpm 9.15.4`, `yarn 1.22.22` | Pinned `npm@11.21.3` resolves the prior `npm@10.8.2` exit-handler failure. Gaps: (1) packages requiring Node `>=22`; (2) `pnpm`/`yarn` networked install fails closed unless `EXECUTION_ALLOW_PNPM_YARN_NETWORK=true`; (3) `--ignore-scripts` blocks `postinstall` hooks (`prisma generate`, `esbuild` fallback downloads); (4) `next@16` + `@next/swc` unpacked trees (`>250–550 MB`) can exceed workspace quota. | **Keep for deploy.** Modern LTS Node 20 covers standard React/Vite/Express/Next 14–15; consider optional Node 22 LTS upgrade post-deploy if student submissions migrate to Node 22-only syntax. |
| **Python / pip** | `Python 3.11.2`, `pip 23.0.1`, `venv` | Enforces `--only-binary=:all:` and rejects `setup.py`/non-PEP-621 build hooks under network access (`PythonAdapter.js:116-127`, `sandboxRunner.js:584`); `torch`/`tensorflow` preflight-blocked (`>750 MB`); Python `3.12+` syntax (PEP 695 `type`) fails on 3.11. | **Keep for deploy.** Security policy intentionally requires `--only-binary=:all:`; most FastAPI/Flask/Django/CV (`opencv-python-headless`) repos have Python 3.11 wheels. |
| **Java (JDK / Maven / Gradle)** | `OpenJDK 17.0.21.1`, `Maven 3.8.7`, `Gradle 8.10.2` (SHA-256 verified) | Covers Java `<=17` and Gradle pure/cached builds (`GRADLE_USER_HOME=/workspace/.gradle-cache`). Gaps: Java `21+` LTS target code (`switch` patterns, virtual threads) fails on JDK 17; Maven remote plugins/transitive parent POMs fail closed unless `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL=true` (host POM SHA-1 resolver). | **Keep OpenJDK 17 for deploy** (widest compatibility for student Spring Boot 3 / Maven 3 / Gradle 8); evaluate `openjdk-21` or multi-JDK only post-deploy if Java 21 repos appear. |
| **Go** | `golang-go 2:1.19~1` (`Go 1.19`) | `GoAdapter.js` enforces `CGO_ENABLED=0` and `GOPROXY=https://proxy.golang.org` (`proxy.golang.org` / `sum.golang.org` allowlisted). **Gap:** Debian Bookworm ships **Go 1.19**; repos with `go 1.21` / `1.22+` (`toolchain`, `slices`, `maps`, HTTP method routing `GET /path`) fail compile. | **Justified post-deploy upgrade:** Replace `apt` Go 1.19 with checksum-verified official `go1.22.x`/`1.23.x` Linux tarball (`linux-amd64`/`linux-arm64`) in a follow-up release if modern Go projects are targeted. |
| **Rust / Cargo** | `rustc 1.63.0`, `cargo 0.66.0` | Zero-dep stdlib Rust compiles & runs cleanly (`Test 27`). **Double Gap:** (1) MSRV `1.63` rejects current `tokio`/`axum`/`actix-web` & `Cargo.lock` v4; (2) `Cargo 0.66` uses the legacy git crates index on `github.com` (sparse `index.crates.io` arrived in Rust `1.68`), while `github.com` is intentionally NOT allowlisted in `installProxy.js` / `packageManifestValidator.js`. | **Justified post-deploy upgrade:** Install checksum-verified `rust 1.80+` (`sparse` registry default) if external-crate Rust builds are expected; do NOT add `github.com` to `BASE_ALLOWED_REGISTRY_HOSTS`. |
| **Ruby / Bundler** | `ruby 3.1`, `bundler 2.3.15` | Pure-Ruby / Rack / Sinatra work cleanly. **Gap:** `build-essential` (`gcc`/`make`/`ruby-dev`) is omitted intentionally -> C-extension gems (`puma`, `nokogiri` source builds) fail install. | **Keep without `gcc`** (minimal attack surface inside student sandbox; pure Ruby + precompiled gems supported cleanly). |
| **PHP / Composer** | `PHP 8.2`, `composer 2.5.5`, `php-cli`, `php-mbstring`, `php-xml` | Built-in `php -S` and local/vendored PHP run cleanly (`Test 27`). **Gap:** `composer install` downloads Packagist distribution zipballs which redirect to `api.github.com` / `codeload.github.com`, blocked by `BASE_ALLOWED_REGISTRY_HOSTS` (intentional SSRF restriction). Also lacks `php-curl` / `php-zip` for Composer HTTP archive unzipping performance. | **Document limitation** (vendored/stdlib PHP works; avoid opening `github.com` wildcard egress to untrusted install containers without dedicated artifact verification). |

---

## 4. Rollback Safety Audit

### 4.1 Component Rollback Interaction Risks
1. **Worker Image + Worker Process Rollback (LOW RISK):**
   - Tagging `docker tag hackhub-sandbox:latest hackhub-sandbox:rollback-prev` before rebuilding preserves instant rollback: `docker tag hackhub-sandbox:rollback-prev hackhub-sandbox:latest` + restart `hackhub-worker`.
   - Phase 3 backend [executionService.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/services/executionService.js) & [ExecutionJob.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js) treat `structuredError`, `resourcePlan`, and `previewRouting` as optional nullable fields (`|| null`), so an older worker image/process works cleanly with Phase 3 Backend.
   - **Emergency Instant Pause (Zero Code Revert Needed):** Set `DOCKER_EXECUTION_VERIFIED=false` (or `EXECUTION_ISOLATION_MODE=unavailable`) and restart `hackhub-worker` -> fails closed cleanly (`503 ENVIRONMENT_UNAVAILABLE`) without impacting Round 1 or existing submissions.
2. **Backend vs Frontend Skew Risk (MEDIUM-HIGH RISK IF NOT PAIRED):**
   - **Broken Preview Hazard:** Rolling back **Frontend alone** to `73e5661` while Phase 3 Backend remains deployed keeps `apiPreviewUrl: "/api/..."` paired with old frontend URL joining that lacked `base.endsWith("/api") && suffix.startsWith("/api/")` stripping -> **reintroduces the `/api/api/` 404 preview failure**.
   - **Schema/Enum Drop Hazard:** Rolling back **Backend alone** to pre-Phase-3 (`73e5661` / `ee5fe3f`) while newer Worker remains deployed causes `handleJobCompletion()`'s older `VALID_ERROR_CODES` set & `ExecutionJob` schema (`strict: true`) to drop `UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED`, `DISK_QUOTA_EXCEEDED`, `JOB_CANCELLED`, `structuredError`, `resourcePlan`, and `previewRouting` on new webhooks (status itself still saves, avoiding fatal write crashes, but diagnostics disappear and **pre-existing Phase 3 DB docs read cleanly without breaking old queries**, EXCEPT old Mongoose enum re-validation would fail if an older controller mutates+saves an existing doc holding `errorCode: "UNSUPPORTED_STACK"`!).
   - **Cross-Round / Data Loss Check:** Zero changes touch Round 1 schemas, scoring, `AIReport` calculations, `Payment`, or `Team` collections. Rolling back code will NOT corrupt or delete Round 1/2 submissions or historical reports.
3. **MongoDB Index Rollback Risk (HIGH IF DROPPED BLINDLY):**
   - **DO NOT drop newly added additive indexes (`ExecutionJob`, `SubmissionDelegation`, `SubmissionApprovalRequest`, `Notification`) on application rollback.** Prior releases ignore unused indexes cleanly (aside from negligible write overhead), whereas dropping `ExecutionJob` or `SubmissionDelegation` indexes mid-rollback degrades live queries (`COLLSCAN`) or breaks idempotency duplicate protection (`E11000`). Only revert an index if that specific index creation failed midway or caused an operator-confirmed regression, using `dropIndex("<exact_index_name>")` (never `dropIndexes()`!).

### 4.2 Safe Deployment & Rollback Sequence
1. **Deployment Order:**
   1. MongoDB Phase A read-only audit -> Phase B remediation (if any legacy empty `githubId` / duplicates) -> Phase C additive `createIndex()`.
   2. EC2 Worker: backup `hackhub-sandbox:rollback-prev` -> pull commit -> configure `MAX_CONCURRENT_JOBS=1`, `MAX_ACTIVE_PREVIEWS=2`, `MAX_PREVIEW_TTL_MS=120000`, `MAX_WORKER_MEMORY_MB=1536`, `EXECUTION_DEPENDENCY_CACHE_MAX_MB=300`, EBS-backed `TMPDIR` & `EXECUTION_DEPENDENCY_CACHE_DIR` -> rebuild `amd64` `hackhub-sandbox:latest` from empty `sandbox-context/` -> restart `hackhub-worker` + verify `/health`.
   3. Render Backend (`hackhub-backend`) + Python AI (`hackhub-python-ai-service`) -> verify `/health`.
   4. Vercel Frontend (`hackhub-ai-frontend-comms`) -> verify preview iframe smoke test.
2. **Safe Rollback Order (If Smoke Test Fails):**
   1. **First (if sandbox runtime issue):** Flip `DOCKER_EXECUTION_VERIFIED=false` on EC2 worker OR restore `hackhub-sandbox:rollback-prev` & prior worker commit -> restart `hackhub-worker`.
   2. **Second (if UI/API regression):** Roll back **Vercel Frontend and Render Backend together** to previous verified commit (`73e5661` / `95b55cb` before Phase 2/3, or redeploy paired commit).
   3. **Do NOT drop MongoDB indexes or run `Model.syncIndexes()` during rollback.** Keep additive documents/indexes intact; only unset new `errorCode` values in a targeted cleanup query if an older backend version fails `.save()` re-validation on a Phase-3-created `ExecutionJob`.

---

## 5. Remaining Pre-Launch Verification Steps & Final Verdict

Before authorizing production deployment:
1. Run Section 1.3 Phase A read-only duplicate & index checks in Atlas `mongosh`, then apply Phase C additive `createIndex()` statements.
2. Inspect EC2 host (outside this audit): `free -m`, `df -h`, `findmnt /tmp`, `iptables -L DOCKER-USER -v -n`, `cloudflared` named tunnel service status, and `systemctl status hackhub-worker`.
3. Rebuild `hackhub-sandbox:latest` on EC2 `amd64` after tagging `hackhub-sandbox:rollback-prev`, apply conservative Section 2.2 worker limits, deploy Backend + Frontend, and execute health checks + live Vite+Express preview & `UNSUPPORTED_STACK` smoke test.

**Final Verdict:** **`READY FOR CONTROLLED DEPLOYMENT`**
