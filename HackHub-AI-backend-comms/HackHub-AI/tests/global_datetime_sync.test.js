// =============================================
//  HackHub AI — Global Date & Time Sync Tests
// =============================================
// Run: node --test tests/global_datetime_sync.test.js
// Also run under different system timezones:
//   TZ=UTC node --test tests/global_datetime_sync.test.js
//   TZ=America/New_York node --test tests/global_datetime_sync.test.js
//   TZ=Asia/Kolkata node --test tests/global_datetime_sync.test.js
// =============================================

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  computeRegistrationStatus,
  getRegistrationWindowState,
  assertRegistrationOpen,
} = require("../utils/registrationTiming");
const {
  DEFAULT_TIMEZONE,
  parseZonedDateTime,
  formatDateInTimezone,
  formatTimeInTimezone,
  shouldAutoOpenRound,
  isMissedScheduledWindow,
  isRoundWindowExpired,
} = require("../utils/roundSchedule");
const Hackathon = require("../models/Hackathon");
const LifecycleEvent = require("../models/LifecycleEvent");
const lifecycleService = require("../services/lifecycleService");
const { buildDynamicHackathonTimeline } = require("../services/roundLifecycleService");
const hackathonController = require("../controllers/hackathonController");

// Exact screenshot scenario:
//   21 December 2026
//   Registration Opens : 09:31 AM IST -> 2026-12-21T04:01:00.000Z
//   Registration Closes: 10:00 AM IST -> 2026-12-21T04:30:00.000Z
const REG_OPEN_UTC = parseZonedDateTime("2026-12-21", "09:31", "Asia/Kolkata");
const REG_CLOSE_UTC = parseZonedDateTime("2026-12-21", "10:00", "Asia/Kolkata");

function makeHackathon(overrides = {}) {
  return {
    _id: "507f1f77bcf86cd799439011",
    organizer: "507f1f77bcf86cd799439012",
    title: "DateTime Sync Test Hackathon",
    registrationStartAt: REG_OPEN_UTC,
    registrationDeadline: REG_CLOSE_UTC,
    hackathonStart: new Date("2026-12-21T05:00:00.000Z"), // 10:30 AM IST
    hackathonEnd: new Date("2026-12-22T05:00:00.000Z"),
    registrationCount: 0,
    maxRegistrations: 100,
    registrationOverride: "none",
    registrationStatus: "closed", // deliberately stale cached value
    lifecycleStage: "draft",
    timezone: "UTC", // deliberately simulates legacy MongoDB default
    ...overrides,
  };
}

test("IST <-> UTC conversion matches exact screenshot timestamps and midnight boundary", () => {
  assert.equal(DEFAULT_TIMEZONE, "Asia/Kolkata");
  assert.equal(REG_OPEN_UTC.toISOString(), "2026-12-21T04:01:00.000Z");
  assert.equal(REG_CLOSE_UTC.toISOString(), "2026-12-21T04:30:00.000Z");
  assert.equal(formatDateInTimezone(REG_OPEN_UTC, "Asia/Kolkata"), "2026-12-21");
  assert.equal(formatTimeInTimezone(REG_OPEN_UTC, "Asia/Kolkata"), "09:31");
  assert.equal(formatDateInTimezone(REG_CLOSE_UTC, "Asia/Kolkata"), "2026-12-21");
  assert.equal(formatTimeInTimezone(REG_CLOSE_UTC, "Asia/Kolkata"), "10:00");

  // Midnight IST crossing previous UTC day
  const midnightIst = parseZonedDateTime("2026-12-21", "00:15", "Asia/Kolkata");
  assert.equal(midnightIst.toISOString(), "2026-12-20T18:45:00.000Z");
  assert.equal(formatDateInTimezone(midnightIst, "Asia/Kolkata"), "2026-12-21");
  assert.equal(formatTimeInTimezone(midnightIst, "Asia/Kolkata"), "00:15");
  assert.equal(formatDateInTimezone(midnightIst, "UTC"), "2026-12-20");
  assert.equal(formatTimeInTimezone(midnightIst, "UTC"), "18:45");
});

test("exact screenshot scenario: 09:30 / 09:31 / 09:40 / 09:59 / 10:00 / 10:01 IST", () => {
  const h = makeHackathon();

  // 09:30:59 IST — 1s before opening
  const beforeOpen = new Date("2026-12-21T04:00:59.000Z");
  assert.equal(computeRegistrationStatus(h, beforeOpen), "scheduled");
  const beforeState = getRegistrationWindowState(h, beforeOpen);
  assert.equal(beforeState.remainingMs, 1000);
  assert.equal(beforeState.isExpired, false);
  assert.equal(beforeState.label, "Registration opens in");
  assert.throws(
    () => assertRegistrationOpen(h, beforeOpen),
    (err) => err.statusCode === 400 && /09:31|9:31/.test(err.message) && /IST|GMT\+5:30/.test(err.message)
  );

  // 09:31:00 IST — exact opening boundary (inclusive)
  const exactOpen = new Date("2026-12-21T04:01:00.000Z");
  assert.equal(computeRegistrationStatus(h, exactOpen), "open");
  assert.equal(assertRegistrationOpen(h, exactOpen), "open");

  // 09:40:00 IST — exact screenshot moment (20 minutes remaining)
  const screenshotNow = new Date("2026-12-21T04:10:00.000Z");
  assert.equal(computeRegistrationStatus(h, screenshotNow), "open");
  assert.equal(assertRegistrationOpen(h, screenshotNow), "open");
  const openState = getRegistrationWindowState(h, screenshotNow);
  assert.equal(openState.status, "open");
  assert.equal(openState.label, "Registration closes in");
  assert.equal(openState.remainingMs, 20 * 60 * 1000);
  assert.equal(openState.isExpired, false);
  assert.equal(openState.timezone, "Asia/Kolkata");

  // 09:59:59 IST — 1s before closing
  const justBeforeClose = new Date("2026-12-21T04:29:59.000Z");
  assert.equal(computeRegistrationStatus(h, justBeforeClose), "open");
  assert.equal(getRegistrationWindowState(h, justBeforeClose).remainingMs, 1000);

  // 10:00:00 IST — exact closing boundary (exclusive -> CLOSED)
  const exactClose = new Date("2026-12-21T04:30:00.000Z");
  assert.equal(computeRegistrationStatus(h, exactClose), "closed");
  const closeState = getRegistrationWindowState(h, exactClose);
  assert.equal(closeState.remainingMs, 0);
  assert.equal(closeState.isExpired, true);
  assert.equal(closeState.target, null);
  assert.equal(closeState.endAt, REG_CLOSE_UTC.toISOString());
  assert.throws(
    () => assertRegistrationOpen(h, exactClose),
    (err) => err.statusCode === 400 && /10:00/.test(err.message) && /IST|GMT\+5:30/.test(err.message)
  );

  // 10:01:00 IST — after closing (never negative remainingMs)
  const afterClose = new Date("2026-12-21T04:31:00.000Z");
  assert.equal(computeRegistrationStatus(h, afterClose), "closed");
  assert.equal(getRegistrationWindowState(h, afterClose).remainingMs, 0);
});

test("capacity reached overrides active window and returns full", () => {
  const h = makeHackathon({ registrationCount: 100, maxRegistrations: 100 });
  const now = new Date("2026-12-21T04:10:00.000Z");
  assert.equal(computeRegistrationStatus(h, now), "full");
  const state = getRegistrationWindowState(h, now);
  assert.equal(state.isExpired, true);
  assert.equal(state.remainingMs, 0);
  assert.throws(
    () => assertRegistrationOpen(h, now),
    (err) => err.statusCode === 400 && /capacity/i.test(err.message)
  );
});

test("getTimer and buildDynamicHackathonTimeline stay synchronized despite stale cached fields", () => {
  const screenshotNow = new Date("2026-12-21T04:10:00.000Z"); // 09:40 AM IST
  const h = makeHackathon({
    registrationStatus: "closed", // stale!
    lifecycleStage: "registration_closed", // stale!
    registrationOverride: "none",
  });

  // Upcoming Round 1 must NOT make registration look closed
  const upcomingRound = {
    _id: "round1",
    roundNumber: 1,
    title: "Idea Round",
    status: "upcoming",
    submissionStatus: "closed",
    startAt: new Date("2026-12-21T04:40:35.000Z"), // 10:10:35 AM IST
    endAt: new Date("2026-12-21T08:00:00.000Z"),
  };

  const timer = lifecycleService.getTimer(h, screenshotNow);
  assert.equal(timer.timezone, "Asia/Kolkata");
  assert.equal(timer.registration.phase, "open");
  assert.equal(timer.registration.label, "Registration closes in");
  assert.equal(timer.registration.remainingMs, 20 * 60 * 1000);
  assert.equal(timer.registration.isExpired, false);

  const timeline = buildDynamicHackathonTimeline(h, [upcomingRound], screenshotNow);
  const regOpenStage = timeline.preStages.find((s) => s.key === "registration_open");
  const regClosedStage = timeline.preStages.find((s) => s.key === "registration_closed");
  assert.equal(regOpenStage.status, "active");
  assert.equal(regOpenStage.stateLabel, "Open");
  assert.equal(regClosedStage.status, "upcoming");

  // At exact closing boundary 10:00:00 AM IST
  const exactClose = new Date("2026-12-21T04:30:00.000Z");
  const closedTimer = lifecycleService.getTimer(h, exactClose);
  assert.equal(closedTimer.registration.phase, "closed");
  assert.equal(closedTimer.registration.remainingMs, 0);
  assert.equal(closedTimer.registration.isExpired, true);

  const closedTimeline = buildDynamicHackathonTimeline(h, [upcomingRound], exactClose);
  assert.equal(closedTimeline.preStages.find((s) => s.key === "registration_open").status, "completed");
  assert.equal(closedTimeline.preStages.find((s) => s.key === "registration_closed").status, "active");
});

test("autoSyncLifecycleStage transitions draft -> registration_open -> registration_closed and reverts to draft if rescheduled", async () => {
  const originalUpdateOne = Hackathon.updateOne;
  const originalEventCreate = LifecycleEvent.create;
  const updates = [];
  const events = [];

  Hackathon.updateOne = async (filter, update) => {
    updates.push({ filter, update });
    return { modifiedCount: 1 };
  };
  LifecycleEvent.create = async (doc) => {
    events.push(doc);
    return doc;
  };

  try {
    const h = makeHackathon({ lifecycleStage: "draft", registrationStatus: "scheduled" });

    // Open at 09:40 AM IST
    await lifecycleService.autoSyncLifecycleStage(h, new Date("2026-12-21T04:10:00.000Z"));
    assert.equal(h.lifecycleStage, "registration_open");

    // Close at exact 10:00:00 AM IST
    await lifecycleService.autoSyncLifecycleStage(h, new Date("2026-12-21T04:30:00.000Z"));
    assert.equal(h.lifecycleStage, "registration_closed");

    // Move opening into future -> reverts to draft when no closed_early override
    h.lifecycleStage = "registration_open";
    await lifecycleService.autoSyncLifecycleStage(h, new Date("2026-12-21T03:00:00.000Z"));
    assert.equal(h.lifecycleStage, "draft");

    // Early-close override prevents reverting to draft
    h.registrationOverride = "closed_early";
    h.lifecycleStage = "registration_closed";
    await lifecycleService.autoSyncLifecycleStage(h, new Date("2026-12-21T03:00:00.000Z"));
    assert.equal(h.lifecycleStage, "registration_closed");
    assert.equal(events.length, 3);
  } finally {
    Hackathon.updateOne = originalUpdateOne;
    LifecycleEvent.create = originalEventCreate;
  }
});

test("updateRegistrationStatus close-early preserves original registrationDeadline and reopen restores true schedule", async () => {
  const originalFindById = Hackathon.findById;
  const originalUpdateOne = Hackathon.updateOne;
  const originalEventCreate = LifecycleEvent.create;
  const originalDate = global.Date;
  const persistedDoc = makeHackathon({
    registrationStartAt: new Date("2026-12-21T04:01:00.000Z"),
    registrationDeadline: new Date("2026-12-21T04:30:00.000Z"),
    registrationOverride: "none",
    registrationStatus: "open",
    lifecycleStage: "registration_open",
  });

  // Control wall clock inside controller tests
  let fakeNowMs = new originalDate("2026-12-21T04:10:00.000Z").getTime();
  class MockDate extends originalDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNowMs);
      else super(...args);
    }
    static now() {
      return fakeNowMs;
    }
  }

  global.Date = MockDate;
  Hackathon.findById = async () => persistedDoc;
  Hackathon.updateOne = async (_filter, update) => {
    Object.assign(persistedDoc, update.$set);
    return { modifiedCount: 1 };
  };
  LifecycleEvent.create = async (doc) => doc;

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(body) {
        out.body = body;
        return out;
      },
      out,
    };
  };

  try {
    // 1. Close early at 09:40 AM IST — deadline MUST stay 10:00 AM IST
    const resClose = makeRes();
    await hackathonController.updateRegistrationStatus(
      { params: { id: persistedDoc._id }, body: { registrationStatus: "closed" }, user: { _id: persistedDoc.organizer } },
      resClose,
      (err) => { throw err; }
    );
    assert.equal(resClose.out.statusCode, 200);
    assert.equal(persistedDoc.registrationOverride, "closed_early");
    assert.equal(persistedDoc.registrationStatus, "closed");
    assert.equal(persistedDoc.registrationDeadline.toISOString(), "2026-12-21T04:30:00.000Z");

    // 2. Reopen at 09:45 AM IST (inside original window) -> OPEN again
    fakeNowMs = new originalDate("2026-12-21T04:15:00.000Z").getTime();
    const resReopenInside = makeRes();
    await hackathonController.updateRegistrationStatus(
      { params: { id: persistedDoc._id }, body: { registrationStatus: "open" }, user: { _id: persistedDoc.organizer } },
      resReopenInside,
      (err) => { throw err; }
    );
    assert.equal(persistedDoc.registrationOverride, "none");
    assert.equal(persistedDoc.registrationStatus, "open");
    assert.equal(persistedDoc.lifecycleStage, "registration_open");

    // 3. Reopen at exact 10:00:00 AM IST (after window) -> stays CLOSED
    persistedDoc.registrationOverride = "closed_early";
    fakeNowMs = new originalDate("2026-12-21T04:30:00.000Z").getTime();
    const resReopenAfter = makeRes();
    await hackathonController.updateRegistrationStatus(
      { params: { id: persistedDoc._id }, body: { registrationStatus: "open" }, user: { _id: persistedDoc.organizer } },
      resReopenAfter,
      (err) => { throw err; }
    );
    assert.equal(persistedDoc.registrationOverride, "none");
    assert.equal(persistedDoc.registrationStatus, "closed");
  } finally {
    global.Date = originalDate;
    Hackathon.findById = originalFindById;
    Hackathon.updateOne = originalUpdateOne;
    LifecycleEvent.create = originalEventCreate;
  }
});

test("Hackathon schema defaults timezone to Asia/Kolkata", () => {
  assert.equal(Hackathon.schema.path("timezone").defaultValue, "Asia/Kolkata");
});

test("round submission window boundaries enforce inclusive start and exclusive end", () => {
  const round = {
    roundNumber: 1,
    status: "upcoming",
    submissionStatus: "closed",
    scheduleState: "scheduled",
    autoOpenOnSchedule: true,
    startAt: new Date("2026-12-21T04:30:00.000Z"),
    endAt: new Date("2026-12-21T05:30:00.000Z"),
  };

  assert.equal(shouldAutoOpenRound(round, new Date("2026-12-21T04:29:59.000Z")), false);
  assert.equal(shouldAutoOpenRound(round, new Date("2026-12-21T04:30:00.000Z")), true);
  assert.equal(shouldAutoOpenRound(round, new Date("2026-12-21T05:00:00.000Z")), true);
  assert.equal(shouldAutoOpenRound(round, new Date("2026-12-21T05:29:59.000Z")), true);
  assert.equal(shouldAutoOpenRound(round, new Date("2026-12-21T05:30:00.000Z")), false);
  assert.equal(isRoundWindowExpired(round, new Date("2026-12-21T05:29:59.000Z")), false);
  assert.equal(isRoundWindowExpired(round, new Date("2026-12-21T05:30:00.000Z")), true);
  assert.equal(isMissedScheduledWindow(round, new Date("2026-12-21T05:30:00.000Z")), true);
});

test("frontend modules use centralized timezone and registration status helpers without stale Round 1 fallback", () => {
  const frontendRoot = path.resolve(__dirname, "../../../hackhub-ai-frontend-comms/src");

  const statusTimer = fs.readFileSync(path.join(frontendRoot, "components/common/HackathonStatusTimer.tsx"), "utf8");
  assert.match(statusTimer, /computeRegistrationStatus/);
  assert.match(statusTimer, /computeRegistrationCountdown/);
  assert.match(statusTimer, /isEvaluationStage/);
  assert.match(statusTimer, /isEvaluationStage\s*\?\s*reviewRounds\.find/);

  const overview = fs.readFileSync(path.join(frontendRoot, "components/organizer-workspace/OverviewSection.tsx"), "utf8");
  assert.match(overview, /computeRegistrationStatus/);
  assert.match(overview, /resolveHackathonTimezone/);
  assert.match(overview, /isEvaluationContext/);

  const createPage = fs.readFileSync(path.join(frontendRoot, "pages/organizer/CreateHackathonPage.tsx"), "utf8");
  assert.match(createPage, /fromLocalDateTimeInput\(registrationStartAt,\s*DEFAULT_TIMEZONE\)/);
  assert.match(createPage, /timezone:\s*DEFAULT_TIMEZONE/);

  const scheduleCard = fs.readFileSync(path.join(frontendRoot, "components/organizer-workspace/HackathonScheduleCard.tsx"), "utf8");
  assert.match(scheduleCard, /resolveHackathonTimezone/);
  assert.match(scheduleCard, /fromLocalDateTimeInput\(regStartInput,\s*effectiveTimezone\)/);
  assert.doesNotMatch(scheduleCard, /userTimezone/);

  const stageModal = fs.readFileSync(path.join(frontendRoot, "components/lifecycle/StageScheduleEditorModal.tsx"), "utf8");
  assert.match(stageModal, /resolveHackathonTimezone/);
  assert.match(stageModal, /computeRegistrationStatus/);
});
