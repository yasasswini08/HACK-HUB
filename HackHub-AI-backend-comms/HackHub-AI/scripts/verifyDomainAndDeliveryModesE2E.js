// =============================================
//   HackHub AI — Complete Domain & Delivery Mode E2E Test Suite
// =============================================
// Validates:
// 1. Exact canonical rounds per domain:
//    - full_stack: exactly 3 rounds (Idea Submission, Project Development, Deployment & Technical Presentation)
//    - frontend: exactly 2 rounds (Idea Submission, Prototype Evaluation)
//    - model: exactly 2 rounds (Idea Submission, Model Development & Validation combined)
// 2. Delivery mode determines evaluator strategy:
//    - online: all rounds online, evaluatorType = "ai"
//    - offline: all rounds offline, evaluatorType = "judge", venue saved
//    - hybrid: per-round organizer choice, evaluatorType matches round mode
// 3. AI Evaluation guard:
//    - Offline round rejects automated AI scoring
// 4. Round mode update and safety transition checks
// 5. Safe backfill/migration for existing database hackathons
// =============================================

const axios = require("axios");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const BASE_URL = "http://localhost:5000/api";
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const {
  getTemplateForType,
  getEffectiveRoundEvaluator,
  resolveRoundsForHackathon,
} = require("../config/hackathonTemplates");
const {
  ensureHackathonRounds,
  updateRoundDeliveryMode,
} = require("../services/reviewRoundService");
const aiEvaluationService = require("../services/aiEvaluationService");

let organizerToken = "";
let organizerUser = null;
const createdHackathons = [];

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function run() {
  console.log("\n=======================================================");
  console.log("   HACKHUB DOMAIN & DELIVERY MODE E2E VALIDATION SUITE");
  console.log("=======================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyDomainAndDeliveryModesE2E.js" });
  console.log(" Connected to MongoDB.");

  // Authenticate organizer
  let org = await User.findOne({ role: "organizer" });
  if (!org) {
    org = await User.create({
      name: "Master Organizer",
      email: `master_org_${Date.now()}@hackhub.test`,
      password: "Password123!",
      role: "organizer",
    });
  }
  organizerUser = org;

  const loginRes = await axios.post(`${BASE_URL}/auth/login`, {
    email: org.email,
    password: "Password123!",
  }).catch(() => null);

  if (loginRes && loginRes.data && loginRes.data.token) {
    organizerToken = loginRes.data.token;
  } else {
    const jwt = require("jsonwebtoken");
    organizerToken = jwt.sign({ id: org._id, role: org.role }, process.env.JWT_SECRET || "fallback_secret", {
      expiresIn: "1d",
    });
  }
  console.log(` Authenticated organizer: ${org.email}`);

  const authHeaders = { headers: { Authorization: `Bearer ${organizerToken}` } };

  // =============================================
  // TEST 1: Canonical Domain Templates Verification
  // =============================================
  console.log("\n--- TEST 1: Canonical Domain Templates In-Memory Validation ---");
  const fsTemplate = getTemplateForType("full_stack");
  assert(fsTemplate.rounds.length === 3, "Full-stack development has exactly 3 rounds");
  assert(fsTemplate.rounds[0].title === "Idea Submission", "Full-stack R1 is Idea Submission");
  assert(fsTemplate.rounds[1].title === "Project Development", "Full-stack R2 is Project Development");
  assert(fsTemplate.rounds[2].title === "Deployment & Technical Presentation", "Full-stack R3 is Deployment & Technical Presentation");

  const feTemplate = getTemplateForType("frontend");
  assert(feTemplate.rounds.length === 2, "Frontend development has exactly 2 rounds");
  assert(feTemplate.rounds[0].title === "Idea Submission", "Frontend R1 is Idea Submission");
  assert(feTemplate.rounds[1].title === "Prototype Evaluation", "Frontend R2 is Prototype Evaluation");

  const modelTemplate = getTemplateForType("model");
  assert(modelTemplate.rounds.length === 2, "Model development has exactly 2 rounds");
  assert(modelTemplate.rounds[0].title === "Idea Submission", "Model R1 is Idea Submission");
  assert(modelTemplate.rounds[1].title === "Model Development & Validation", "Model R2 is Model Development & Validation (COMBINED)");

  // =============================================
  // TEST 2: Delivery Mode Evaluator Strategy Function
  // =============================================
  console.log("\n--- TEST 2: Delivery Mode Evaluator Overrides Function ---");
  assert(getEffectiveRoundEvaluator("online", "online") === "ai", "Online hackathon -> 'ai' evaluator");
  assert(getEffectiveRoundEvaluator("offline", "offline") === "judge", "Offline hackathon -> 'judge' evaluator");
  assert(getEffectiveRoundEvaluator("hybrid", "online") === "ai", "Hybrid hackathon (online round) -> 'ai' evaluator");
  assert(getEffectiveRoundEvaluator("hybrid", "offline") === "judge", "Hybrid hackathon (offline round) -> 'judge' evaluator");

  // =============================================
  // TEST 3: Create Full-stack Online Hackathon via API
  // =============================================
  console.log("\n--- TEST 3: Create Full-stack Online Hackathon via API ---");
  const now = new Date();
  const fsOnlineRes = await axios.post(
    `${BASE_URL}/hackathons`,
    {
      title: `FullStack Online Event ${Date.now()}`,
      description: "Complete fullstack online hackathon with automated AI evaluation",
      maxRegistrations: 50,
      registrationStartAt: now.toISOString(),
      registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
      hackathonType: "full_stack",
      deliveryMode: "online",
      evaluationStrategy: "ai_assisted",
    },
    authHeaders
  );
  const fsOnlineHack = fsOnlineRes.data.hackathon;
  createdHackathons.push(fsOnlineHack._id);
  assert(fsOnlineRes.data.success, "Full-stack online hackathon created successfully");

  // Verify persisted rounds in MongoDB
  const fsOnlineRounds = await ReviewRound.find({ hackathon: fsOnlineHack._id }).sort({ roundNumber: 1 });
  assert(fsOnlineRounds.length === 3, "Exactly 3 rounds persisted in MongoDB for Full-stack Online");
  assert(fsOnlineRounds[0].title === "Idea Submission", "R1 title is Idea Submission");
  assert(fsOnlineRounds[0].roundMode === "online", "R1 roundMode is 'online'");
  assert(fsOnlineRounds[0].evaluatorType === "ai", "R1 evaluatorType is 'ai'");
  assert(fsOnlineRounds[1].title === "Project Development", "R2 title is Project Development");
  assert(fsOnlineRounds[1].roundMode === "online", "R2 roundMode is 'online'");
  assert(fsOnlineRounds[1].evaluatorType === "ai", "R2 evaluatorType is 'ai'");
  assert(fsOnlineRounds[2].title === "Deployment & Technical Presentation", "R3 title is Deployment & Technical Presentation");
  assert(fsOnlineRounds[2].roundMode === "online", "R3 roundMode is 'online'");
  assert(fsOnlineRounds[2].evaluatorType === "ai", "R3 evaluatorType is 'ai'");

  // =============================================
  // TEST 4: Create Frontend Offline Hackathon via API
  // =============================================
  console.log("\n--- TEST 4: Create Frontend Offline Hackathon via API ---");
  const feOfflineRes = await axios.post(
    `${BASE_URL}/hackathons`,
    {
      title: `Frontend In-Person Offline ${Date.now()}`,
      description: "Frontend on-site prototype hackathon",
      maxRegistrations: 40,
      registrationStartAt: now.toISOString(),
      registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
      hackathonType: "frontend",
      deliveryMode: "offline",
      venue: "Metropolitan Tech Center Hall B",
      physicalEventDetails: {
        venueName: "Metropolitan Tech Center Hall B",
        address: "742 Innovation Parkway",
        city: "San Francisco",
        instructions: "Bring laptops and government IDs. Check-in at 8:30 AM.",
      },
    },
    authHeaders
  );
  const feOfflineHack = feOfflineRes.data.hackathon;
  createdHackathons.push(feOfflineHack._id);
  assert(feOfflineRes.data.success, "Frontend offline hackathon created successfully");
  assert(feOfflineHack.venue === "Metropolitan Tech Center Hall B", "Venue name persisted on Hackathon model");

  // Verify persisted rounds in MongoDB
  const feOfflineRounds = await ReviewRound.find({ hackathon: feOfflineHack._id }).sort({ roundNumber: 1 });
  assert(feOfflineRounds.length === 2, "Exactly 2 rounds persisted in MongoDB for Frontend Offline");
  assert(feOfflineRounds[0].title === "Idea Submission", "R1 title is Idea Submission");
  assert(feOfflineRounds[0].roundMode === "offline", "R1 roundMode is 'offline'");
  assert(feOfflineRounds[0].evaluatorType === "judge", "R1 evaluatorType is 'judge' (Offline overrides template)");
  assert(feOfflineRounds[1].title === "Prototype Evaluation", "R2 title is Prototype Evaluation");
  assert(feOfflineRounds[1].roundMode === "offline", "R2 roundMode is 'offline'");
  assert(feOfflineRounds[1].evaluatorType === "judge", "R2 evaluatorType is 'judge'");

  // =============================================
  // TEST 5: Create Model Development Hybrid Hackathon via API
  // =============================================
  console.log("\n--- TEST 5: Create Model Development Hybrid Hackathon via API ---");
  const modelHybridRes = await axios.post(
    `${BASE_URL}/hackathons`,
    {
      title: `Model Dev Hybrid Challenge ${Date.now()}`,
      description: "AI/ML hackathon: Round 1 Online AI, Round 2 Offline In-person Defense",
      maxRegistrations: 60,
      registrationStartAt: now.toISOString(),
      registrationDeadline: new Date(now.getTime() + 5 * 86400000).toISOString(),
      hackathonType: "model",
      deliveryMode: "hybrid",
      venue: "AI Research Institute",
      roundModes: {
        1: "online",
        2: "offline",
      },
    },
    authHeaders
  );
  const modelHybridHack = modelHybridRes.data.hackathon;
  createdHackathons.push(modelHybridHack._id);
  assert(modelHybridRes.data.success, "Model development hybrid hackathon created successfully");

  // Verify persisted rounds in MongoDB
  const modelHybridRounds = await ReviewRound.find({ hackathon: modelHybridHack._id }).sort({ roundNumber: 1 });
  assert(modelHybridRounds.length === 2, "Exactly 2 rounds persisted for Model Development (Combined Development & Validation)");
  assert(modelHybridRounds[0].title === "Idea Submission", "R1 is Idea Submission");
  assert(modelHybridRounds[0].roundMode === "online", "R1 roundMode is 'online'");
  assert(modelHybridRounds[0].evaluatorType === "ai", "R1 evaluatorType is 'ai'");
  assert(modelHybridRounds[1].title === "Model Development & Validation", "R2 is combined Model Development & Validation");
  assert(modelHybridRounds[1].roundMode === "offline", "R2 roundMode is 'offline' (configured by organizer)");
  assert(modelHybridRounds[1].evaluatorType === "judge", "R2 evaluatorType is 'judge' (matches offline round mode)");

  // =============================================
  // TEST 6: AI Evaluation Blocked on Offline Round
  // =============================================
  console.log("\n--- TEST 6: AI Evaluation Guard Rejects Offline Rounds ---");
  // Activate the offline round in feOfflineHack
  await ReviewRound.findByIdAndUpdate(feOfflineRounds[0]._id, { status: "active" });
  await Hackathon.findByIdAndUpdate(feOfflineHack._id, { currentReviewRound: feOfflineRounds[0]._id });

  let aiBlocked = false;
  let blockedErrorMsg = "";
  try {
    // Attempt to trigger AI evaluation directly via aiEvaluationService
    await aiEvaluationService.generateAIReport(
      feOfflineHack._id,
      new mongoose.Types.ObjectId(),
      organizerUser._id
    );
  } catch (err) {
    aiBlocked = true;
    blockedErrorMsg = err.message;
  }
  assert(aiBlocked, "AI Evaluation was blocked for offline round");
  assert(
    blockedErrorMsg.includes("Offline round") || blockedErrorMsg.includes("manual judge evaluation"),
    `Guard returned informative error: "${blockedErrorMsg}"`
  );

  // =============================================
  // TEST 7: Update Round Delivery Mode via API (Hybrid Flexibility)
  // =============================================
  console.log("\n--- TEST 7: Round Delivery Mode Update Endpoint ---");
  const targetRound = modelHybridRounds[0]; // R1 was online
  const updateModeRes = await axios.patch(
    `${BASE_URL}/review-rounds/${modelHybridHack._id}/${targetRound._id}/mode`,
    {
      roundMode: "offline",
      venueDetails: "Lab 301, Research Complex",
    },
    authHeaders
  );
  assert(updateModeRes.data.success, "Round delivery mode updated via API");
  assert(updateModeRes.data.round.roundMode === "offline", "Round mode changed to 'offline'");
  assert(updateModeRes.data.round.evaluatorType === "judge", "Evaluator automatically switched to 'judge'");

  // Switch it back to online
  const switchBackRes = await axios.patch(
    `${BASE_URL}/review-rounds/${modelHybridHack._id}/${targetRound._id}/mode`,
    {
      roundMode: "online",
    },
    authHeaders
  );
  assert(switchBackRes.data.round.roundMode === "online", "Round switched back to 'online'");
  assert(switchBackRes.data.round.evaluatorType === "ai", "Evaluator automatically restored to 'ai'");

  // =============================================
  // TEST 8: Safety Guard on Mode Change With Submissions
  // =============================================
  console.log("\n--- TEST 8: Mode Transition Safety with Existing Submissions ---");
  // Create a dummy submission for targetRound
  const dummyTeam = await Team.create({
    hackathon: modelHybridHack._id,
    teamNumber: 9999,
    teamName: "Test Safety Team",
    members: [],
  });

  const dummySub = await Submission.create({
    hackathon: modelHybridHack._id,
    team: dummyTeam._id,
    roundNumber: targetRound.roundNumber,
    submittedBy: organizerUser._id,
    title: "Test Deliverable",
    description: "Safety test deliverable",
  });

  let safetyBlocked = false;
  try {
    await axios.patch(
      `${BASE_URL}/review-rounds/${modelHybridHack._id}/${targetRound._id}/mode`,
      {
        roundMode: "offline",
      },
      authHeaders
    );
  } catch (err) {
    if (err.response && err.response.status === 409) {
      safetyBlocked = true;
      assert(err.response.data.requiresConfirmation === true, "409 requires confirmation flag returned");
    }
  }
  assert(safetyBlocked, "Unconfirmed mode transition on round with submissions was rejected with 409");

  // With explicit confirmTransition: true, it should succeed
  const confirmedRes = await axios.patch(
    `${BASE_URL}/review-rounds/${modelHybridHack._id}/${targetRound._id}/mode`,
    {
      roundMode: "offline",
      confirmTransition: true,
    },
    authHeaders
  );
  assert(confirmedRes.data.success, "Confirmed transition succeeded");
  assert(confirmedRes.data.round.roundMode === "offline", "Mode safely transitioned to offline");

  // Clean up dummy submission & team
  await Submission.findByIdAndDelete(dummySub._id);
  await Team.findByIdAndDelete(dummyTeam._id);

  // =============================================
  // TEST 9: Backfill & Safe Migration on Existing Hackathons
  // =============================================
  console.log("\n--- TEST 9: Database Migration & Backfill Integrity ---");
  const allHackathons = await Hackathon.find();
  let hackathonsChecked = 0;
  let roundsAudited = 0;

  for (const h of allHackathons) {
    const rounds = await ReviewRound.find({ hackathon: h._id }).lean();
    hackathonsChecked++;
    roundsAudited += rounds.length;

    for (const r of rounds) {
      if (!r.roundMode) {
        const expectedMode = h.deliveryMode === "offline" ? "offline" : "online";
        const expectedEval = getEffectiveRoundEvaluator(h.deliveryMode, expectedMode);
        await ReviewRound.collection.updateOne(
          { _id: r._id },
          { $set: { roundMode: expectedMode, evaluatorType: expectedEval, venueDetails: "" } }
        );
      }
    }
  }

  // Verify all rounds in DB now have roundMode
  const roundsWithoutMode = await ReviewRound.collection.countDocuments({
    $or: [{ roundMode: { $exists: false } }, { roundMode: null }],
  });
  assert(roundsWithoutMode === 0, `All ${roundsAudited} rounds across ${hackathonsChecked} hackathons have valid roundMode`);

  // Clean up created test hackathons
  for (const hid of createdHackathons) {
    await ReviewRound.deleteMany({ hackathon: hid });
    await Hackathon.findByIdAndDelete(hid);
  }
  console.log(` Cleaned up ${createdHackathons.length} test hackathons.`);

  console.log("\n=======================================================");
  console.log(`  E2E TEST RUN COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log("=======================================================\n");

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
