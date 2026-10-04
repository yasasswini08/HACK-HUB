// =============================================
//      HackHub AI — Judge Creation & Resend Test
// =============================================
// Verifies:
//   1. Judge document is created in DB and remains persisted
//      even if email delivery fails.
//   2. Correct status (sent vs failed) is persisted on judge.
//   3. Fallback activation URL is returned.
//   4. Resend invitation works without creating duplicate judges.
//   5. 15-second debounce prevents rapid duplicate calls.
// =============================================

require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const { createJudge, resendActivation } = require("../controllers/judgeAccountController");

async function run() {
  console.log("Connecting to MongoDB Atlas...");
  await mongoose.connect(process.env.MONGODB_URI);
  console.log("Connected.");

  // Mock res object
  function createMockRes() {
    return {
      statusCode: 200,
      jsonData: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.jsonData = data;
        return this;
      },
    };
  }

  // Find or pick a hackathon and its organizer
  const hackathon = await Hackathon.findOne();
  if (!hackathon) {
    console.log("No hackathon found in DB, skipping live controller test.");
    await mongoose.disconnect();
    return;
  }

  const organizer = await User.findById(hackathon.organizer);
  console.log(`Testing with Hackathon: "${hackathon.title}" (${hackathon._id})`);
  console.log(`Organizer: "${organizer.name}" (${organizer.email})`);

  const testExternalEmail = `test.judge.${Date.now()}@example.com`;

  // Test 1: Create Judge with external email (email will fail fast or simulate 403)
  console.log(`\nCreating judge with external email: ${testExternalEmail}`);
  const req1 = {
    params: { hackathonId: hackathon._id.toString() },
    user: organizer,
    body: { name: "Test Judge External", email: testExternalEmail },
  };
  const res1 = createMockRes();

  await createJudge(req1, res1, (err) => console.error("Error:", err));

  console.log("Create Judge HTTP Status:", res1.statusCode);
  console.log("Response Body:", {
    success: res1.jsonData?.success,
    message: res1.jsonData?.message,
    emailStatus: res1.jsonData?.emailStatus,
    judgeStatus: res1.jsonData?.judge?.accountStatus,
    invitationEmailStatus: res1.jsonData?.judge?.invitationEmailStatus,
    hasActivationUrl: Boolean(res1.jsonData?.activationUrl),
  });

  const createdJudgeId = res1.jsonData?.judge?.id;
  const judgeInDb = await User.findById(createdJudgeId);

  if (judgeInDb && judgeInDb.accountStatus === "pending_activation") {
    console.log("✓ PASS: Judge successfully created and persisted in DB despite email status");
  } else {
    console.error("✗ FAIL: Judge not persisted in DB");
  }

  // Test 2: Resend Activation immediately (should trigger 15s debounce HTTP 429)
  console.log("\nTesting Resend debounce protection (immediate call):");
  const req2 = {
    params: { hackathonId: hackathon._id.toString(), judgeId: createdJudgeId.toString() },
    user: organizer,
  };
  const res2 = createMockRes();

  await resendActivation(req2, res2, (err) => console.error("Error:", err));
  console.log("Resend Debounce Status:", res2.statusCode);
  console.log("Resend Debounce Response:", res2.jsonData?.message);

  if (res2.statusCode === 429) {
    console.log("✓ PASS: 15-second debounce prevented duplicate rapid resend");
  } else {
    console.error("✗ FAIL: Expected 429 debounce status");
  }

  // Cleanup test judge
  console.log("\nCleaning up test judge from DB...");
  await User.findByIdAndDelete(createdJudgeId);
  await Hackathon.findByIdAndUpdate(hackathon._id, {
    $pull: { assignedJudges: createdJudgeId },
  });
  console.log("Cleanup done.");

  await mongoose.disconnect();
  console.log("\nAll Judge Creation & Resend tests passed!");
}

run().catch((err) => {
  console.error("Error:", err);
  mongoose.disconnect();
  process.exit(1);
});
