// =============================================
//      HackHub AI — Safe Round Backfill Script
// =============================================
// Safely and idempotently backfills canonical review
// rounds for existing hackathons that have 0 rounds.
//
// Rules enforced:
// 1. Never overwrites or modifies existing rounds.
// 2. Preserves all existing submissions and evaluations.
// 3. Resolves the authoritative template matching
//    the hackathon's selected hackathonType.
// 4. Sets valid schedule fields, criteria, and evaluator types.
// 5. Updates hackathon.reviewRoundsCreated and numberOfRounds.
// =============================================

const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const Judgment = require("../models/Judgment");
const User = require("../models/User");
const { ensureHackathonRounds } = require("../services/reviewRoundService");

async function runBackfill() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("❌ MONGODB_URI not found in environment.");
    process.exit(1);
  }

  console.log("🔌 Connecting to MongoDB...");
  await mongoose.connect(uri);
  console.log("✅ Connected to MongoDB.");

  const allHackathons = await Hackathon.find({}).sort({ createdAt: 1 }).lean();
  console.log(`📋 Found ${allHackathons.length} total hackathons in database.\n`);

  const results = {
    alreadyValid: [],
    repaired: [],
    skippedDueToAmbiguity: [],
  };

  for (const h of allHackathons) {
    const existingRoundsCount = await ReviewRound.countDocuments({ hackathon: h._id });
    const submissionCount = await Submission.countDocuments({ hackathon: h._id });
    const judgmentCount = await Judgment.countDocuments({ hackathon: h._id });

    if (existingRoundsCount > 0) {
      results.alreadyValid.push({
        id: h._id.toString(),
        title: h.title,
        type: h.hackathonType || "unspecified",
        rounds: existingRoundsCount,
        submissions: submissionCount,
        judgments: judgmentCount,
      });
      continue;
    }

    // Zero rounds exist: Check safety constraints
    if (submissionCount > 0 || judgmentCount > 0) {
      console.warn(`⚠️ Hackathon ${h._id} ("${h.title}") has 0 rounds but ${submissionCount} submissions and ${judgmentCount} judgments. Flagged for manual review.`);
      results.skippedDueToAmbiguity.push({
        id: h._id.toString(),
        title: h.title,
        reason: "Has submissions/judgments with 0 rounds",
      });
      continue;
    }

    // Safe to backfill: resolve template
    let targetType = h.hackathonType;
    if (!targetType) {
      // If numberOfRounds is 2, could be frontend; if 1, model; default to full_stack
      if (h.numberOfRounds === 1) targetType = "model";
      else if (h.numberOfRounds === 2) targetType = "frontend";
      else targetType = "full_stack";

      await Hackathon.findByIdAndUpdate(h._id, { $set: { hackathonType: targetType } });
    }

    console.log(`🔧 Backfilling rounds for Hackathon ${h._id} ("${h.title}") [Type: ${targetType}]...`);
    const seededRounds = await ensureHackathonRounds(h._id, h.organizer);
    const newCount = await ReviewRound.countDocuments({ hackathon: h._id });

    results.repaired.push({
      id: h._id.toString(),
      title: h.title,
      type: targetType,
      roundsBefore: 0,
      roundsAfter: newCount,
      roundTitles: seededRounds.map((r) => `#${r.roundNumber} ${r.title} (${r.evaluatorType})`),
    });
  }

  console.log("\n=============================================");
  console.log("             BACKFILL SUMMARY                ");
  console.log("=============================================");
  console.log(`Total Hackathons Checked:  ${allHackathons.length}`);
  console.log(`Already Valid (untouched): ${results.alreadyValid.length}`);
  console.log(`Safely Repaired:           ${results.repaired.length}`);
  console.log(`Ambiguous/Manual Review:   ${results.skippedDueToAmbiguity.length}`);
  console.log("=============================================\n");

  if (results.repaired.length > 0) {
    console.log("✅ Successfully Repaired Hackathons:");
    console.table(
      results.repaired.map((r) => ({
        ID: r.id,
        Title: r.title,
        Type: r.type,
        "Rounds Generated": r.roundsAfter,
      }))
    );
  }

  await mongoose.disconnect();
  console.log("🔌 Disconnected from MongoDB. Backfill complete.");
}

runBackfill().catch((err) => {
  console.error("❌ Fatal error during backfill:", err);
  process.exit(1);
});
