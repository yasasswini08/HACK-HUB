// =========================================================================
//   HACKHUB AI — LEGACY HACKATHON VALIDATION & READ-SYNC REGRESSIONS
// =========================================================================
const assert = require("assert");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const LifecycleEvent = require("../models/LifecycleEvent");
const hackathonController = require("../controllers/hackathonController");
const { syncRegistrationStatus } = require("../utils/registrationTiming");
const lifecycleService = require("../services/lifecycleService");
const {
  validatePresentationUpload,
  MAX_PRESENTATION_SIZE_MB,
} = require("../utils/submissionFileStorage");
const { MAX_PRESENTATION_MULTIPART_BYTES } = require("../middleware/uploadMiddleware");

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

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function makeHackathonDoc(overrides = {}) {
  return new Hackathon({
    title: "Legacy Test Hackathon",
    maxRegistrations: 100,
    registrationStartAt: new Date("2026-01-01T00:00:00Z"),
    registrationDeadline: new Date("2026-02-01T00:00:00Z"),
    organizer: new mongoose.Types.ObjectId(),
    ...overrides,
  });
}

async function main() {
  console.log("=== LEGACY HACKATHON VALIDATION & READ-SYNC TESTS ===");

  await runTest("1. Legacy document with maxFileSizeMb=25 validates and new default remains 20 MB", async () => {
    const legacyDoc = makeHackathonDoc({
      submissionConfig: { maxFileSizeMb: 25 },
    });
    assert.strictEqual(legacyDoc.validateSync(), undefined);
    await legacyDoc.validate();
    assert.strictEqual(legacyDoc.submissionConfig.maxFileSizeMb, 25);

    const freshDoc = makeHackathonDoc();
    assert.strictEqual(freshDoc.submissionConfig.maxFileSizeMb, 20);
    assert.strictEqual(freshDoc.validateSync(), undefined);

    const overSchemaMax = makeHackathonDoc({
      submissionConfig: { maxFileSizeMb: 101 },
    });
    assert.ok(overSchemaMax.validateSync()?.errors["submissionConfig.maxFileSizeMb"]);
  });

  await runTest("2. updateHackathon rejects maxFileSizeMb > 20, < 1, or NaN while allowing unrelated edits on legacy docs", async () => {
    const origFindById = Hackathon.findById;
    const origFindByIdAndUpdate = Hackathon.findByIdAndUpdate;
    const origUpdateOne = Hackathon.updateOne;
    const orgId = new mongoose.Types.ObjectId();
    const hackId = new mongoose.Types.ObjectId();

    let capturedUpdate = null;
    try {
      const legacy = makeHackathonDoc({
        _id: hackId,
        organizer: orgId,
        lifecycleStage: "draft",
        registrationStatus: "closed",
        registrationDeadline: new Date("2026-02-01T00:00:00Z"),
        submissionConfig: { maxTitleLength: 120, maxFileSizeMb: 25, allowedFileTypes: ["ppt", "pptx", "pdf"] },
      });

      Hackathon.findById = async () => legacy;
      Hackathon.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
      Hackathon.findByIdAndUpdate = (_id, update) => {
        capturedUpdate = update;
        const updatedDoc = makeHackathonDoc({
          _id: hackId,
          organizer: orgId,
          lifecycleStage: "registration_closed",
          registrationStatus: "closed",
          registrationDeadline: new Date("2026-02-01T00:00:00Z"),
          submissionConfig: update.submissionConfig || legacy.submissionConfig,
        });
        return {
          populate() {
            return this;
          },
          then(resolve, reject) {
            return Promise.resolve(updatedDoc).then(resolve, reject);
          },
        };
      };

      for (const badValue of [25, 100, 0, -5, "abc"]) {
        capturedUpdate = null;
        const res = makeRes();
        await hackathonController.updateHackathon(
          {
            params: { id: String(hackId) },
            user: { _id: orgId, role: "organizer" },
            body: { submissionConfig: { maxFileSizeMb: badValue, allowedFileTypes: ["pdf"] } },
          },
          res,
          (err) => {
            throw err;
          }
        );
        assert.strictEqual(res.statusCode, 400, `Expected 400 for maxFileSizeMb=${badValue}`);
        assert.strictEqual(capturedUpdate, null, "Must not write invalid maxFileSizeMb");
      }

      // Updating unrelated submissionConfig fields on legacy 25 MB doc succeeds and caps fallback at 20 MB
      const okRes = makeRes();
      await hackathonController.updateHackathon(
        {
          params: { id: String(hackId) },
          user: { _id: orgId, role: "organizer" },
          body: { submissionConfig: { maxTitleLength: 140, allowedFileTypes: ["pdf", "pptx"] } },
        },
        okRes,
        (err) => {
          throw err;
        }
      );
      assert.strictEqual(okRes.statusCode, 200);
      assert.strictEqual(capturedUpdate.submissionConfig.maxFileSizeMb, 20);
      assert.strictEqual(capturedUpdate.submissionConfig.maxTitleLength, 140);
    } finally {
      Hackathon.findById = origFindById;
      Hackathon.findByIdAndUpdate = origFindByIdAndUpdate;
      Hackathon.updateOne = origUpdateOne;
    }
  });

  await runTest("3. Actual presentation upload enforcement remains strictly capped at 20 MB even for legacy maxFileSizeMb=25/100", () => {
    assert.strictEqual(MAX_PRESENTATION_SIZE_MB, 20);
    assert.strictEqual(MAX_PRESENTATION_MULTIPART_BYTES, 21 * 1024 * 1024);

    const oversize = Buffer.alloc(20 * 1024 * 1024 + 1, 0x20);
    oversize.write("%PDF-1.4", 0, "ascii");

    for (const cfgMb of [20, 25, 100]) {
      const check = validatePresentationUpload(
        { originalname: "deck.pdf", mimetype: "application/pdf", buffer: oversize, size: oversize.length },
        { maxFileSizeMb: cfgMb, allowedFileTypes: ["pdf"] }
      );
      assert.strictEqual(check.valid, false, `Must reject >20 MB even with config maxFileSizeMb=${cfgMb}`);
      assert.strictEqual(check.statusCode, 413);
      assert.match(check.message, /20 MB/);
    }
  });

  await runTest("4. syncRegistrationStatus and autoSyncLifecycleStage use targeted updateOne without calling save()", async () => {
    const origUpdateOne = Hackathon.updateOne;
    const origCreateEvent = LifecycleEvent.create;
    const updateCalls = [];
    const eventsCreated = [];
    let saveCalls = 0;
    try {
      Hackathon.updateOne = async (filter, update) => {
        updateCalls.push({ filter, update });
        return { acknowledged: true, modifiedCount: 1 };
      };
      LifecycleEvent.create = async (doc) => {
        eventsCreated.push(doc);
        return doc;
      };

      const now = new Date("2026-01-15T12:00:00Z");
      const h = makeHackathonDoc({
        registrationStatus: "scheduled",
        lifecycleStage: "draft",
        submissionConfig: { maxFileSizeMb: 25 },
      });
      h.save = async () => {
        saveCalls += 1;
        throw new Error("save() must not be called during read-sync");
      };

      await syncRegistrationStatus(h, now);
      assert.strictEqual(h.registrationStatus, "open");
      assert.strictEqual(saveCalls, 0);
      assert.strictEqual(updateCalls.length, 1);
      assert.deepStrictEqual(updateCalls[0].update, { $set: { registrationStatus: "open" } });

      // Second sync with unchanged status is a no-op
      await syncRegistrationStatus(h, now);
      assert.strictEqual(updateCalls.length, 1);

      await lifecycleService.autoSyncLifecycleStage(h, now);
      assert.strictEqual(h.lifecycleStage, "registration_open");
      assert.strictEqual(h.lifecycleStageEnteredAt.getTime(), now.getTime());
      assert.strictEqual(saveCalls, 0);
      assert.strictEqual(updateCalls.length, 2);
      assert.deepStrictEqual(updateCalls[1].filter, { _id: h._id, lifecycleStage: "draft" });
      assert.deepStrictEqual(updateCalls[1].update, {
        $set: { lifecycleStage: "registration_open", lifecycleStageEnteredAt: now },
      });
      assert.strictEqual(eventsCreated.length, 1);
      assert.strictEqual(eventsCreated[0].previousStage, "draft");
      assert.strictEqual(eventsCreated[0].newStage, "registration_open");

      // Concurrent duplicate transition (modifiedCount: 0) does not emit duplicate LifecycleEvent
      Hackathon.updateOne = async () => ({ acknowledged: true, modifiedCount: 0 });
      const hDup = makeHackathonDoc({
        registrationStatus: "open",
        lifecycleStage: "draft",
      });
      await lifecycleService.autoSyncLifecycleStage(hDup, now);
      assert.strictEqual(eventsCreated.length, 1, "Must skip duplicate LifecycleEvent when modifiedCount === 0");

      // Post-registration manual stages must never be auto-changed
      const hManual = makeHackathonDoc({
        registrationStatus: "closed",
        lifecycleStage: "team_finalization",
      });
      let manualUpdates = 0;
      Hackathon.updateOne = async () => {
        manualUpdates += 1;
        return { acknowledged: true, modifiedCount: 1 };
      };
      await lifecycleService.autoSyncLifecycleStage(hManual, now);
      assert.strictEqual(hManual.lifecycleStage, "team_finalization");
      assert.strictEqual(manualUpdates, 0);
    } finally {
      Hackathon.updateOne = origUpdateOne;
      LifecycleEvent.create = origCreateEvent;
    }
  });

  await runTest("5. updateRegistrationStatus persists override via updateOne while preserving registrationDeadline", async () => {
    const origFindById = Hackathon.findById;
    const origUpdateOne = Hackathon.updateOne;
    const origCreateEvent = LifecycleEvent.create;
    const orgId = new mongoose.Types.ObjectId();
    const hackId = new mongoose.Types.ObjectId();
    const updates = [];
    const eventsCreated = [];
    let saveCalls = 0;
    try {
      const futureDeadline = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const h = makeHackathonDoc({
        _id: hackId,
        organizer: orgId,
        registrationStatus: "open",
        registrationOverride: "none",
        lifecycleStage: "registration_open",
        registrationStartAt: new Date(Date.now() - 60 * 60 * 1000),
        registrationDeadline: futureDeadline,
        submissionConfig: { maxFileSizeMb: 25 },
      });
      h.save = async () => {
        saveCalls += 1;
        throw new Error("save() must not be called in updateRegistrationStatus");
      };
      Hackathon.findById = async () => h;
      Hackathon.updateOne = async (filter, update) => {
        updates.push({ filter, update });
        return { acknowledged: true, modifiedCount: 1 };
      };
      LifecycleEvent.create = async (doc) => {
        eventsCreated.push(doc);
        return doc;
      };

      const res = makeRes();
      await hackathonController.updateRegistrationStatus(
        {
          params: { id: String(hackId) },
          user: { _id: orgId, role: "organizer" },
          body: { registrationStatus: "closed" },
        },
        res,
        (err) => {
          throw err;
        }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(saveCalls, 0);
      assert.strictEqual(updates.length, 3);
      assert.deepStrictEqual(updates[0].update, { $set: { registrationOverride: "closed_early" } });
      assert.strictEqual(h.registrationDeadline.getTime(), futureDeadline.getTime());
      assert.deepStrictEqual(updates[1].update, { $set: { registrationStatus: "closed" } });
      assert.strictEqual(updates[2].update.$set.lifecycleStage, "registration_closed");
      assert.strictEqual(h.registrationStatus, "closed");
      assert.strictEqual(h.lifecycleStage, "registration_closed");
      assert.strictEqual(eventsCreated.length, 1);
    } finally {
      Hackathon.findById = origFindById;
      Hackathon.updateOne = origUpdateOne;
      LifecycleEvent.create = origCreateEvent;
    }
  });

  await runTest("6. GET /api/hackathons succeeds with legacy maxFileSizeMb=25 docs and isolates per-hackathon sync failures", async () => {
    const origFind = Hackathon.find;
    const origUpdateOne = Hackathon.updateOne;
    const origCreateEvent = LifecycleEvent.create;
    const origWarn = console.warn;

    const h1 = makeHackathonDoc({
      title: "Newest Legacy Hackathon",
      registrationStatus: "scheduled",
      registrationStartAt: new Date(Date.now() - 60 * 60 * 1000),
      registrationDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000),
      lifecycleStage: "draft",
      submissionConfig: { maxFileSizeMb: 25 },
    });
    const h2 = makeHackathonDoc({
      title: "Failing Sync Hackathon",
      registrationStatus: "scheduled",
      registrationStartAt: new Date(Date.now() - 60 * 60 * 1000),
      registrationDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000),
      lifecycleStage: "draft",
      submissionConfig: { maxFileSizeMb: 25 },
    });

    const warnings = [];
    try {
      console.warn = (...args) => warnings.push(args.join(" "));
      Hackathon.find = () => ({
        populate() {
          return this;
        },
        sort: async () => [h1, h2],
      });
      Hackathon.updateOne = async (filter) => {
        if (String(filter._id) === String(h2._id)) {
          throw new Error("Simulated single-document sync failure");
        }
        return { acknowledged: true, modifiedCount: 1 };
      };
      LifecycleEvent.create = async (doc) => doc;

      const res = makeRes();
      let forwardedErr = null;
      await hackathonController.getAllHackathons({}, res, (err) => {
        forwardedErr = err;
      });

      assert.strictEqual(forwardedErr, null);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.count, 2);
      assert.ok(typeof res.body.serverTime === "string");
      assert.deepStrictEqual(
        res.body.hackathons.map((h) => h.title),
        ["Newest Legacy Hackathon", "Failing Sync Hackathon"]
      );
      assert.strictEqual(h1.registrationStatus, "open");
      assert.strictEqual(h1.lifecycleStage, "registration_open");
      assert.ok(warnings.length >= 1, "Expected warning log for failed per-hackathon sync");
    } finally {
      console.warn = origWarn;
      Hackathon.find = origFind;
      Hackathon.updateOne = origUpdateOne;
      LifecycleEvent.create = origCreateEvent;
    }
  });

  console.log(`\nLegacy Hackathon Validation Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
