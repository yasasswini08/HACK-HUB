// =========================================================================
// HACKHUB FRONTEND — STAGE-AWARE NAVBAR TIMER & UI GATING TEST SUITE
// =========================================================================
// Uses Vite SSR module resolution inside the frontend workspace (no port
// binding, no live network) to test `resolveNavbarStageTimer` across every
// lifecycle stage plus verify frontend gating contracts in UI components.
// =========================================================================

import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL: ${name}`);
    console.error(err);
  }
}

async function main() {
  console.log("=========================================================================");
  console.log("  HACKHUB FRONTEND — NAVBAR TIMER & STAGE GATING UNIT TEST SUITE         ");
  console.log("=========================================================================\n");

  const vite = await createServer({
    root: rootDir,
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { resolveNavbarStageTimer } = await vite.ssrLoadModule("/src/lib/lifecycleTimer.ts");

    const regDeadline = "2026-10-05T12:30:00.000Z";
    const hackStart = "2026-10-06T04:30:00.000Z";
    const hackEnd = "2026-10-10T12:30:00.000Z";
    const r1 = { _id: "r1", roundNumber: 1, title: "Round 1", status: "upcoming", submissionStatus: "closed", startAt: hackStart, endAt: "2026-10-07T12:30:00.000Z" };
    const r2 = { _id: "r2", roundNumber: 2, title: "Round 2", status: "upcoming", submissionStatus: "closed", startAt: "2026-10-08T04:30:00.000Z", endAt: "2026-10-09T12:30:00.000Z" };
    const r3 = { _id: "r3", roundNumber: 3, title: "Round 3", status: "upcoming", submissionStatus: "closed", startAt: "2026-10-09T14:00:00.000Z", endAt: hackEnd };

    // 1. Registration Open -> "Registration Closes In"
    test("1. Registration Open displays 'Registration Closes In' counting down to registrationDeadline", () => {
      const nowMs = new Date("2026-10-03T12:00:00.000Z").getTime();
      const res = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "registration_open",
          registrationStatus: "open",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          hackathonEnd: hackEnd,
          timezone: "Asia/Kolkata",
        },
        reviewRounds: [r1, r2, r3],
        serverNowMs: nowMs,
      });
      assert.strictEqual(res.mode, "countdown");
      assert.strictEqual(res.label, "Registration Closes In");
      assert.strictEqual(res.target, regDeadline);
      assert.ok(!res.countdownText.startsWith("-"));
    });

    // 2. Past registration deadline stops showing countdown even if cached status stayed open
    test("2. Closing registration stops active registration countdown immediately without negative numbers", () => {
      const nowMs = new Date("2026-10-05T12:31:00.000Z").getTime();
      const res = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "registration_open",
          registrationStatus: "open",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          hackathonEnd: hackEnd,
          timezone: "Asia/Kolkata",
        },
        reviewRounds: [r1, r2, r3],
        serverNowMs: nowMs,
      });
      assert.strictEqual(res.mode, "status");
      assert.strictEqual(res.badgeLabel, "Registration Closed");
      assert.strictEqual(res.target, null);
    });

    // 3. Team Formation & Finalisation -> "Hackathon Starts In" only when future
    test("3. Team Formation & Finalisation displays 'Hackathon Starts In' when start is future and safe status if past/missing", () => {
      const futureNowMs = new Date("2026-10-05T18:00:00.000Z").getTime();
      const resFuture = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "team_finalization",
          registrationStatus: "closed",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          hackathonEnd: hackEnd,
          timezone: "Asia/Kolkata",
        },
        reviewRounds: [r1, r2, r3],
        serverNowMs: futureNowMs,
      });
      assert.strictEqual(resFuture.mode, "countdown");
      assert.strictEqual(resFuture.label, "Hackathon Starts In");
      assert.strictEqual(resFuture.target, hackStart);

      const pastNowMs = new Date("2026-10-06T06:00:00.000Z").getTime();
      const resPast = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "team_finalization",
          registrationStatus: "closed",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          timezone: "Asia/Kolkata",
        },
        serverNowMs: pastNowMs,
      });
      assert.strictEqual(resPast.mode, "status");
      assert.strictEqual(resPast.target, null);
      assert.ok(resPast.countdownText !== "Expired" && !resPast.countdownText.startsWith("-"));

      const resMissing = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "team_finalization",
          registrationStatus: "closed",
          hackathonStart: null,
          timezone: "Asia/Kolkata",
        },
        serverNowMs: futureNowMs,
      });
      assert.strictEqual(resMissing.mode, "status");
      assert.strictEqual(resMissing.statusText, "Awaiting Hackathon Start");
    });

    // 4. Hackathon Start / Problem Allocation -> stage status (never Round 1 or stale registration timer)
    test("4. Hackathon Start and Problem Allocation show stage-specific status, never stale countdown or Expired", () => {
      const nowMs = new Date("2026-10-06T06:00:00.000Z").getTime();

      const resStart = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "hackathon_active",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          hackathonEnd: hackEnd,
          timezone: "Asia/Kolkata",
        },
        activeRound: r1, // simulates stale passedRound check
        reviewRounds: [r1, r2, r3],
        serverNowMs: nowMs,
      });
      assert.strictEqual(resStart.mode, "status");
      assert.strictEqual(resStart.label, "Hackathon Started");
      assert.strictEqual(resStart.target, null);

      const resAlloc = resolveNavbarStageTimer({
        hackathon: {
          lifecycleStage: "problem_allocation",
          registrationDeadline: regDeadline,
          hackathonStart: hackStart,
          hackathonEnd: hackEnd,
          problemAllocationStatus: "not_started",
          timezone: "Asia/Kolkata",
        },
        activeRound: r1,
        reviewRounds: [r1, r2, r3],
        serverNowMs: nowMs,
      });
      assert.strictEqual(resAlloc.mode, "status");
      assert.strictEqual(resAlloc.label, "Problem Allocation");
      assert.strictEqual(resAlloc.statusText, "Pending Allocation");
      assert.strictEqual(resAlloc.target, null);
    });

    // 5. Round 1, Round 2, Round 3 -> "Round N Closes In" + stage transition without reload
    test("5. Round 1, Round 2, Round 3 show exact 'Round N Closes In' and update cleanly across ticks & stage transitions", () => {
      const r1Active = { ...r1, status: "active", submissionStatus: "open" };
      const r1Now = new Date("2026-10-06T12:00:00.000Z").getTime();
      const resR1 = resolveNavbarStageTimer({
        hackathon: { lifecycleStage: "evaluation", currentReviewRound: "r1", timezone: "Asia/Kolkata" },
        reviewRounds: [r1Active, r2, r3],
        serverNowMs: r1Now,
      });
      assert.strictEqual(resR1.mode, "countdown");
      assert.strictEqual(resR1.label, "Round 1 Closes In");
      assert.strictEqual(resR1.target, r1.endAt);

      // Tick right past Round 1 closing deadline between server polls with serverTimer still caching old target
      const resR1Expired = resolveNavbarStageTimer({
        hackathon: { lifecycleStage: "evaluation", currentReviewRound: "r1", timezone: "Asia/Kolkata" },
        reviewRounds: [r1Active, r2, r3],
        serverTimer: {
          serverTime: "2026-10-07T12:29:59.000Z",
          lifecycleStage: "evaluation",
          activeStageTimer: {
            stageKey: "round_1",
            badgeLabel: "Round 1",
            label: "Round 1 Closes In",
            mode: "countdown",
            target: r1.endAt,
            statusText: "Submissions Open",
            remainingMs: 1000,
            isExpired: false,
          },
        },
        serverNowMs: new Date("2026-10-07T12:30:02.000Z").getTime(),
      });
      assert.strictEqual(resR1Expired.mode, "status");
      assert.strictEqual(resR1Expired.target, null);
      assert.ok(!resR1Expired.countdownText.startsWith("-"));

      const r2Active = { ...r2, status: "active", submissionStatus: "open" };
      const resR2 = resolveNavbarStageTimer({
        hackathon: { lifecycleStage: "evaluation", currentReviewRound: "r2", timezone: "America/New_York" },
        reviewRounds: [{ ...r1, status: "completed" }, r2Active, r3],
        serverNowMs: new Date("2026-10-08T12:00:00.000Z").getTime(),
      });
      assert.strictEqual(resR2.label, "Round 2 Closes In");
      assert.strictEqual(resR2.timezone, "America/New_York");

      const r3Active = { ...r3, status: "active", submissionStatus: "open" };
      const resR3 = resolveNavbarStageTimer({
        hackathon: { lifecycleStage: "evaluation", currentReviewRound: "r3", timezone: "Asia/Kolkata" },
        reviewRounds: [{ ...r1, status: "completed" }, { ...r2, status: "completed" }, r3Active],
        serverNowMs: new Date("2026-10-09T18:00:00.000Z").getTime(),
      });
      assert.strictEqual(resR3.label, "Round 3 Closes In");
      assert.strictEqual(resR3.target, r3.endAt);
    });

    // 6. Structural UI verification for Team Formation gating, Verified Problem Allocation & Timer centralization
    test("6. Frontend components enforce stage gating, verified problem allocation, and shared timer resolution", () => {
      const teamPanelSrc = fs.readFileSync(path.join(rootDir, "src/components/organizer-workspace/TeamFormationAndFinalisation.tsx"), "utf8");
      const lifecycleCenterSrc = fs.readFileSync(path.join(rootDir, "src/components/lifecycle/LifecycleCommandCenter.tsx"), "utf8");
      const probBankSrc = fs.readFileSync(path.join(rootDir, "src/components/organizer-workspace/ProblemBankAllocationPanel.tsx"), "utf8");
      const studentJourneySrc = fs.readFileSync(path.join(rootDir, "src/components/student/StudentProgressJourney.tsx"), "utf8");
      const orgManageSrc = fs.readFileSync(path.join(rootDir, "src/pages/organizer/OrganizerHackathonManagePage.tsx"), "utf8");
      const judgeWsSrc = fs.readFileSync(path.join(rootDir, "src/pages/judge/JudgeHackathonWorkspace.tsx"), "utf8");
      const statusTimerSrc = fs.readFileSync(path.join(rootDir, "src/components/common/HackathonStatusTimer.tsx"), "utf8");
      const cardTimerSrc = fs.readFileSync(path.join(rootDir, "src/components/hackathon/HackathonTimer.tsx"), "utf8");

      assert.ok(teamPanelSrc.includes("isTeamFinalisationActive"), "TeamFormationAndFinalisation must enforce isTeamFinalisationActive");
      assert.ok(teamPanelSrc.includes("!isFormationUnlocked"), "Formation buttons must be gated by !isFormationUnlocked");
      assert.ok(teamPanelSrc.includes("!canModifyOrFinalize"), "Finalisation buttons must be gated by !canModifyOrFinalize");

      assert.ok(!probBankSrc.includes('["evaluation", "results", "completed"].includes(lifecycleStage);'), "ProblemBankAllocationPanel must not mark Problem Allocation completed without verified allocation");
      assert.ok(probBankSrc.includes("areTeamFinalizationPrereqsMet"), "ProblemBankAllocationPanel must enforce finalized team prerequisites");

      assert.ok(!studentJourneySrc.includes('isAtLeast(lifecycleStage, "evaluation")'), "StudentProgressJourney must not infer Problem Allocated from evaluation stage");
      assert.ok(lifecycleCenterSrc.includes("isProbAllocVerified"), "LifecycleCommandCenter must verify problem allocation completion");
      assert.ok(orgManageSrc.includes("isEvalPhase") && judgeWsSrc.includes("isEvalPhase"), "Workspaces must not pass upcoming Round 1 to navbar before evaluation phase");
      assert.ok(statusTimerSrc.includes("resolveNavbarStageTimer") && cardTimerSrc.includes("resolveNavbarStageTimer"), "Both navbar and card timers must use shared resolveNavbarStageTimer");
    });
  } finally {
    await vite.close();
  }

  console.log("\n=========================================================================");
  console.log(`  FRONTEND LIFECYCLE & TIMER RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=========================================================================");
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
