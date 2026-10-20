// =============================================
//   HackHub AI — Problem Statement Library Seeder
// =============================================
// Seeds the 100 curated problem statements into MongoDB.
//
// Safety & Idempotency Rules:
//   - Keyed on stable `presetKey` (e.g. "preset_ai_ml_01")
//   - Re-running NEVER duplicates presets
//   - NEVER deletes or touches user-created or hackathon-specific problems
//   - Preserves existing _id and hackathon associations
//   - Safe to run on empty database or existing database
// =============================================

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const mongoose = require("mongoose");
const ProblemStatement = require("../models/ProblemStatement");
const User = require("../models/User");
const { curatedProblems } = require("../data/curatedProblems");

async function seedProblemLibrary(options = {}) {
  const { quiet = false } = options;
  const log = (...args) => {
    if (!quiet) console.log(...args);
  };

  const shouldDisconnect = !mongoose.connection.readyState || mongoose.connection.readyState === 0;

  try {
    if (mongoose.connection.readyState === 0) {
      if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is not set in environment");
      }
      await mongoose.connect(process.env.MONGODB_URI);
      log(`[seedProblemLibrary] Connected to MongoDB: ${mongoose.connection.host}`);
    }

    // Identify system/admin user for createdBy attribution
    const systemUser =
      (await User.findOne({ role: "admin" })) ||
      (await User.findOne({ role: "organizer" })) ||
      null;

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const item of curatedProblems) {
      // Find existing preset by presetKey or title
      const existing =
        (await ProblemStatement.findOne({ presetKey: item.presetKey })) ||
        (await ProblemStatement.findOne({ title: item.title, isPreset: true }));

      if (existing) {
        // Update fields to keep preset updated without changing _id or hackathons
        let changed = false;
        const fieldsToSync = [
          "summary",
          "description",
          "domain",
          "category",
          "difficulty",
          "requiredSkills",
          "tags",
          "targetAudience",
          "motivation",
          "objectives",
          "functionalRequirements",
          "constraints",
          "expectedOutcome",
          "acceptanceCriteria",
          "evaluationCriteria",
          "recommendedTechnologies",
          "estimatedScope",
          "source",
          "publicationStatus",
          "approvalStatus",
        ];

        for (const field of fieldsToSync) {
          if (JSON.stringify(existing[field]) !== JSON.stringify(item[field])) {
            existing[field] = item[field];
            changed = true;
          }
        }

        if (!existing.presetKey) {
          existing.presetKey = item.presetKey;
          changed = true;
        }
        if (!existing.isGlobal) {
          existing.isGlobal = true;
          changed = true;
        }
        if (!existing.isPreset) {
          existing.isPreset = true;
          changed = true;
        }

        if (changed) {
          await existing.save();
          updatedCount++;
        } else {
          skippedCount++;
        }
      } else {
        // Create new preset entry
        await ProblemStatement.create({
          ...item,
          createdBy: systemUser ? systemUser._id : null,
          isPreset: true,
          isGlobal: true,
          hackathons: [],
          status: "active",
          publicationStatus: "published",
          approvalStatus: "approved",
          auditLog: [
            {
              action: "created",
              performedBy: systemUser ? systemUser._id : null,
              performedByRole: "system",
              timestamp: new Date(),
              details: "Curated platform-wide library preset seeded",
            },
          ],
        });
        createdCount++;
      }
    }

    const totalPresets = await ProblemStatement.countDocuments({ isPreset: true });
    log(
      `[seedProblemLibrary] Done! Created: ${createdCount}, Updated: ${updatedCount}, Unchanged: ${skippedCount}. Total presets in DB: ${totalPresets}`
    );

    return {
      success: true,
      created: createdCount,
      updated: updatedCount,
      unchanged: skippedCount,
      total: totalPresets,
    };
  } catch (err) {
    console.error("[seedProblemLibrary] Seed failed:", err.message);
    throw err;
  } finally {
    if (shouldDisconnect && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  seedProblemLibrary()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = { seedProblemLibrary };
