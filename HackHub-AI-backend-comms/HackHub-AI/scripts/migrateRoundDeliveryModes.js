// ============================================================
//   HackHub AI — Safe Migration & Backfill for Round Modes
// ============================================================
// Responsibilities:
// 1. Inspect all existing hackathons and their associated review rounds.
// 2. Safely populate missing `roundMode` and `venueDetails` on ReviewRounds.
// 3. For Offline hackathons, ensure `roundMode: 'offline'` and `evaluatorType: 'judge'`.
// 4. For Online/Hybrid hackathons, ensure valid `roundMode` ('online'/'offline')
//    and consistent evaluator strategy without modifying existing scores,
//    submissions, or evaluations.
// 5. Handle orphaned rounds safely without destructive deletion.
// ============================================================

const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const { getEffectiveRoundEvaluator } = require("../config/hackathonTemplates");

async function migrate() {
  console.log("\n=======================================================");
  console.log("   HACKHUB SAFE DATABASE MIGRATION: ROUND DELIVERY MODES");
  console.log("=======================================================\n");

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(" Connected to MongoDB.\n");

  const hackathons = await Hackathon.find().lean();
  console.log(`Auditing ${hackathons.length} hackathons...`);

  let totalRoundsUpdated = 0;
  let totalHackathonsUpdated = 0;
  const hackathonMap = new Map();

  for (const h of hackathons) {
    hackathonMap.set(String(h._id), h);
    let hUpdated = false;

    // Check if deliveryMode is missing on hackathon
    if (!h.deliveryMode) {
      await Hackathon.findByIdAndUpdate(h._id, { $set: { deliveryMode: "online" } });
      hUpdated = true;
    }

    if (hUpdated) totalHackathonsUpdated++;
  }

  // Find all rounds using lean to see raw DB values
  const allRounds = await ReviewRound.find().lean();
  console.log(`Auditing ${allRounds.length} review rounds across the database...`);

  let orphanedRounds = 0;

  for (const r of allRounds) {
    const parentHackathon = r.hackathon ? hackathonMap.get(String(r.hackathon)) : null;
    const updates = {};

    // 1. Determine delivery mode if not physically stored
    if (!r.roundMode) {
      if (parentHackathon && parentHackathon.deliveryMode === "offline") {
        updates.roundMode = "offline";
      } else {
        updates.roundMode = "online";
      }
    }

    // 2. Ensure evaluatorType matches round mode if invalid or missing
    const effectiveMode = updates.roundMode || r.roundMode;
    const parentDeliveryMode = parentHackathon ? parentHackathon.deliveryMode : "online";
    if (!r.evaluatorType) {
      updates.evaluatorType = getEffectiveRoundEvaluator(parentDeliveryMode, effectiveMode);
    } else if (effectiveMode === "offline" && r.evaluatorType !== "judge") {
      // Offline rounds must have judge evaluator
      updates.evaluatorType = "judge";
    }

    // 3. Ensure venueDetails is a string if missing
    if (r.venueDetails === undefined || r.venueDetails === null) {
      updates.venueDetails = "";
    }

    if (Object.keys(updates).length > 0) {
      await ReviewRound.collection.updateOne(
        { _id: r._id },
        { $set: updates }
      );
      totalRoundsUpdated++;
    }

    if (!parentHackathon) {
      orphanedRounds++;
    }
  }

  console.log("\n--- Migration Summary ---");
  console.log(` Hackathons processed: ${hackathons.length}`);
  console.log(` Hackathons updated: ${totalHackathonsUpdated}`);
  console.log(` Total rounds processed: ${allRounds.length}`);
  console.log(` Rounds backfilled/updated: ${totalRoundsUpdated}`);
  if (orphanedRounds > 0) {
    console.log(` ⚠️ Orphaned rounds noted (preserved safely): ${orphanedRounds}`);
  }

  // Verification step
  const unmigrated = await ReviewRound.collection.countDocuments({
    $or: [{ roundMode: { $exists: false } }, { roundMode: null }],
  });
  console.log(` Remaining rounds without roundMode in MongoDB: ${unmigrated}`);

  console.log("\n Migration completed successfully.\n");
  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error("Migration error:", err);
  process.exit(1);
});
