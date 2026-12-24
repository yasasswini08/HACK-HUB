// =========================================================================
// HACKHUB FRONTEND — SCHEDULE SYNCHRONIZATION & TIMEZONE CONSISTENCY SUITE
// =========================================================================
// Verifies shared canonical round schedule helpers, timezone formatting
// equivalence across modules, unconfigured ("Not Configured") handling, and
// React Query cache invalidation + component source invariants.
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
  console.log("  HACKHUB FRONTEND — SCHEDULE SYNCHRONIZATION UNIT TEST SUITE            ");
  console.log("=========================================================================\n");

  const vite = await createServer({
    root: rootDir,
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: "custom",
    logLevel: "silent",
  });

  try {
    const utils = await vite.ssrLoadModule("/src/lib/utils.ts");
    const {
      resolveRoundScheduleSummary,
      formatDate,
      formatDateByTimezone,
      formatTimeByTimezone,
      fromLocalDateTimeInput,
      toLocalDateTimeInput,
      resolveHackathonTimezone,
    } = utils;

    test("1. resolveRoundScheduleSummary formats configured 10:00 AM round consistently across IST and UTC", () => {
      const round = {
        startAt: "2026-12-26T04:30:00.000Z", // 10:00 AM IST
        endAt: "2026-12-26T08:30:00.000Z",   // 02:00 PM IST
        timezone: "Asia/Kolkata",
      };
      const summary = resolveRoundScheduleSummary(round, "Asia/Kolkata");
      assert.strictEqual(summary.configured, true);
      assert.strictEqual(summary.timezone, "Asia/Kolkata");
      assert.strictEqual(summary.startDisplay, formatDate(round.startAt, true, "Asia/Kolkata"));
      assert.strictEqual(summary.endDisplay, formatDate(round.endAt, true, "Asia/Kolkata"));
      assert.match(summary.startDisplay, /10:00\s*am/i);
      assert.match(summary.endDisplay, /0?2:00\s*pm/i);
      assert.strictEqual(formatDateByTimezone(round.startAt, "Asia/Kolkata"), "2026-12-26");
      assert.strictEqual(formatTimeByTimezone(round.startAt, "Asia/Kolkata"), "10:00");

      const utcSummary = resolveRoundScheduleSummary({ ...round, timezone: "UTC" }, "UTC");
      assert.strictEqual(utcSummary.timezone, "UTC");
      assert.strictEqual(formatTimeByTimezone(round.startAt, "UTC"), "04:30");
      assert.match(utcSummary.startDisplay, /0?4:30\s*am/i);
    });

    test("2. Updating 10:00 AM -> 11:00 AM produces identical zoned inputs and displays without drift", () => {
      const iso11am = fromLocalDateTimeInput("2026-12-26T11:00", "Asia/Kolkata");
      assert.strictEqual(iso11am, "2026-12-26T05:30:00.000Z");
      assert.strictEqual(toLocalDateTimeInput(iso11am, "Asia/Kolkata"), "2026-12-26T11:00");

      const updatedSummary = resolveRoundScheduleSummary({
        startAt: iso11am,
        endAt: "2026-12-26T09:30:00.000Z",
        timezone: "Asia/Kolkata",
      });
      assert.match(updatedSummary.startDisplay, /11:00\s*am/i);
      assert.strictEqual(formatTimeByTimezone(updatedSummary.startAt, "Asia/Kolkata"), "11:00");
    });

    test("3. Unconfigured round returns configured=false and 'Not Configured' with zero invented timestamps", () => {
      const unconf = resolveRoundScheduleSummary({ startAt: null, endAt: null, deadline: null }, "Asia/Kolkata");
      assert.strictEqual(unconf.configured, false);
      assert.strictEqual(unconf.startAt, null);
      assert.strictEqual(unconf.endAt, null);
      assert.strictEqual(unconf.startDisplay, "Not Configured");
      assert.strictEqual(unconf.endDisplay, "Not Configured");
      assert.strictEqual(unconf.windowDisplay, "Not Configured");
      assert.strictEqual(resolveHackathonTimezone(null), "Asia/Kolkata");
    });

    test("4. UI components consistently use resolved hackathon/round timezone & 'Not Configured' (no invented defaults)", () => {
      const readSrc = (rel) => fs.readFileSync(path.join(rootDir, "src", rel), "utf8");

      const roundsSec = readSrc("components/organizer-workspace/RoundsSubmissionsSection.tsx");
      assert.doesNotMatch(roundsSec, /const defaultStart = start \|\| new Date\(\)/);
      assert.doesNotMatch(roundsSec, /formatDate\(r\.startAt, true\)/);
      assert.match(roundsSec, /Not Configured/);
      assert.match(roundsSec, /resolveHackathonTimezone/);

      const configSec = readSrc("components/organizer-workspace/HackathonConfigurationSection.tsx");
      assert.match(configSec, /Not Configured/);
      assert.match(configSec, /formatDate\(val, true, resolveRoundTimezone\(tz/);

      const modal = readSrc("components/lifecycle/StageScheduleEditorModal.tsx");
      assert.match(modal, /resolveHackathonTimezone/);
      assert.doesNotMatch(modal, /Default to startVal \+ 48 hours/);

      const lcc = readSrc("components/lifecycle/LifecycleCommandCenter.tsx");
      assert.match(lcc, /formatDate\(dateStr, includeTime, effectiveTz\)/);
      assert.match(lcc, /formatDate\(evt\.createdAt, true, effectiveTz\)/);
      assert.match(lcc, /Not Configured/);

      const overview = readSrc("components/organizer-workspace/OverviewSection.tsx");
      assert.match(overview, /Not Configured/);

      const timelineSec = readSrc("components/student-workspace/TimelineSection.tsx");
      assert.match(timelineSec, /resolveHackathonTimezone/);
      assert.match(timelineSec, /formatDate\(deadline\.deadline, true, effectiveTz\)/);
      assert.doesNotMatch(timelineSec, /toLocaleString\(\[\]/);
      assert.doesNotMatch(timelineSec, /toLocaleDateString\(\[\]/);

      const studentTl = readSrc("components/student-workspace/StudentRoundTimeline.tsx");
      assert.match(studentTl, /resolveRoundTimezone/);
      assert.match(studentTl, /Not Configured/);

      const evalPanel = readSrc("components/organizer-workspace/EvaluationCenterSubpanels.tsx");
      assert.match(evalPanel, /Round Schedule/);
      assert.match(evalPanel, /readiness\.schedule/);
      assert.match(evalPanel, /Not Configured/);

      const judgeRounds = readSrc("components/judge-workspace/JudgeRoundsSection.tsx");
      assert.match(judgeRounds, /fromLocalDateTimeInput/);
      assert.match(judgeRounds, /Not Configured/);
    });

    test("5. React Query mutation hooks invalidate evaluation readiness, timeline, rounds, and workspace caches", () => {
      const readSrc = (rel) => fs.readFileSync(path.join(rootDir, "src", rel), "utf8");
      const rrHooks = readSrc("hooks/useReviewRounds.ts");
      assert.match(rrHooks, /\["evaluationCenter"\]/);
      assert.match(rrHooks, /\["lifecycleTimeline", hackathonId\]/);
      assert.match(rrHooks, /\["reviewRounds", hackathonId\]/);
      assert.match(rrHooks, /\["student-workspace", hackathonId\]/);

      const hackHooks = readSrc("hooks/useHackathons.ts");
      assert.match(hackHooks, /\["evaluationCenter"\]/);
      assert.match(hackHooks, /\["lifecycleTimeline", id\]/);
      assert.match(hackHooks, /\["reviewRounds", id\]/);
      assert.match(hackHooks, /\["lifecycleStages", id\]/);
    });

    console.log(`\n=========================================================================`);
    console.log(`  FRONTEND SCHEDULE SYNC RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log(`=========================================================================\n`);

    if (failed > 0) process.exitCode = 1;
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
