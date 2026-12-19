// ========================================================================
//   HackHub AI — Schedule Persistence & Deadline Enforcement Test
// ========================================================================

const path = require("path");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_BASE = "http://localhost:5000/api";

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");

let totalTests = 0;
let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName, details = "") {
  totalTests++;
  if (condition) {
    testsPassed++;
    console.log(`  ✅ [PASS] ${testName}${details ? " — " + details : ""}`);
  } else {
    testsFailed++;
    console.error(`  ❌ [FAIL] ${testName}${details ? " — " + details : ""}`);
  }
}

async function request(baseUrl, endpoint, options = {}) {
  const url = `${baseUrl}${endpoint}`;
  const headers = { "Content-Type": "application/json" };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }

  const fetchOptions = {
    method: options.method || "GET",
    headers,
  };
  if (options.body) {
    fetchOptions.body = JSON.stringify(options.body);
  }

  const res = await fetch(url, fetchOptions);
  let data = null;
  const contentType = res.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  return { status: res.status, ok: res.ok, data };
}

function makeToken(user) {
  return jwt.sign(
    { id: user._id, role: user.role, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );
}

async function run() {
  console.log("\n========================================================================");
  console.log("🧪 STARTING SCHEDULE PERSISTENCE & AUTHORITATIVE DEADLINE TESTS");
  console.log("========================================================================\n");

  await connectSafeTestDB(mongoose, { purpose: "scripts/verifyRoundScheduleAndDeadline.js" });

  const timestamp = Date.now();

  // Create organizer
  const organizer = await User.create({
    name: `Org Schedule Test ${timestamp}`,
    email: `org_sched_${timestamp}@example.com`,
    password: "Password123!",
    role: "organizer",
  });
  const orgToken = makeToken(organizer);

  // Create student
  const student = await User.create({
    name: `Student Sched Test ${timestamp}`,
    email: `student_sched_${timestamp}@example.com`,
    password: "Password123!",
    role: "student",
  });
  const studentToken = makeToken(student);

  // Create hackathon with full-stack template
  const createHackRes = await request(API_BASE, "/hackathons", {
    method: "POST",
    token: orgToken,
    body: {
      title: `Schedule Test Hackathon ${timestamp}`,
      description: "Testing schedule persistence & deadline controls",
      hackathonType: "full_stack",
      deliveryMode: "offline",
      evaluationStrategy: "hybrid",
      maxRegistrations: 50,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000).toISOString(),
    },
  });

  assert(createHackRes.status === 201, "Hackathon created successfully", `HTTP ${createHackRes.status}`);
  const hackathonId = createHackRes.data?.hackathon?._id;

  // Fetch rounds
  const rounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  assert(rounds.length === 3, "Created 3 rounds for full_stack template", `Found ${rounds.length}`);
  const round1 = rounds[0];

  // Register student and form team
  const team = await Team.create({
    teamName: `Team Schedule ${timestamp}`,
    teamNumber: 201,
    hackathon: hackathonId,
    createdBy: student._id,
    members: [{ _id: student._id, name: student.name, email: student.email }],
    status: "active",
    currentQualifiedRound: 1,
    roundStatus: [],
  });

  await Registration.create({
    student: student._id,
    hackathon: hackathonId,
    team: team._id,
    status: "registered",
  });

  await Hackathon.findByIdAndUpdate(hackathonId, {
    status: "ongoing",
    lifecycleStage: "hackathon_active",
    teamsFormed: true,
    submissionStatus: "open",
  });

  // TEST 1: Student cannot update schedule (Security enforcement)
  console.log("\n🔒 TEST SUITE 1: Security & Validation on Schedule API");
  const studentPatchRes = await request(
    API_BASE,
    `/review-rounds/${hackathonId}/${round1._id}/schedule`,
    {
      method: "PATCH",
      token: studentToken,
      body: {
        startDate: "2026-10-20",
        startTime: "09:00",
        endDate: "2026-10-22",
        endTime: "18:00",
      },
    }
  );
  assert(
    studentPatchRes.status === 403,
    "Student cannot update round schedule (HTTP 403)",
    studentPatchRes.data?.message || studentPatchRes.data?.error
  );

  // TEST 2: Invalid schedule (End time before start time)
  const invalidPatchRes = await request(
    API_BASE,
    `/review-rounds/${hackathonId}/${round1._id}/schedule`,
    {
      method: "PATCH",
      token: orgToken,
      body: {
        startDate: "2026-10-25",
        startTime: "18:00",
        endDate: "2026-10-25",
        endTime: "10:00", // Earlier on same day!
        timezone: "Asia/Kolkata",
      },
    }
  );
  assert(
    invalidPatchRes.status === 400,
    "Validation rejects end time before start time (HTTP 400)",
    invalidPatchRes.data?.message || invalidPatchRes.data?.error
  );

  // TEST 3: Organizer successfully sets valid schedule
  console.log("\n📅 TEST SUITE 2: Schedule Persistence");
  const validPatchRes = await request(
    API_BASE,
    `/review-rounds/${hackathonId}/${round1._id}/schedule`,
    {
      method: "PATCH",
      token: orgToken,
      body: {
        startDate: "2026-10-20",
        startTime: "10:00",
        endDate: "2026-10-22",
        endTime: "18:00",
        durationHours: 56,
        timezone: "Asia/Kolkata",
      },
    }
  );
  assert(validPatchRes.status === 200, "Organizer saves schedule (HTTP 200)", `Duration 56h`);
  const updatedRound = await ReviewRound.findById(round1._id);
  assert(updatedRound.startDate === "2026-10-20", "startDate persisted correctly", updatedRound.startDate);
  assert(updatedRound.startTime === "10:00", "startTime persisted correctly", updatedRound.startTime);
  assert(updatedRound.endDate === "2026-10-22", "endDate persisted correctly", updatedRound.endDate);
  assert(updatedRound.endTime === "18:00", "endTime persisted correctly", updatedRound.endTime);
  assert(updatedRound.durationHours === 56, "durationHours persisted correctly", `${updatedRound.durationHours}h`);
  assert(updatedRound.timezone === "Asia/Kolkata", "timezone persisted correctly", updatedRound.timezone);
  assert(updatedRound.deadline instanceof Date, "deadline Date object computed & persisted", updatedRound.deadline?.toISOString());

  // TEST 4: Activate round & Open Submissions
  console.log("\n⚡ TEST SUITE 3: Authoritative Deadline Enforcement");
  const activateRes = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/activate`, {
    method: "PATCH",
    token: orgToken,
  });
  assert(activateRes.status === 200, "Round 1 activated", activateRes.data?.message);

  const openSubRes = await request(API_BASE, `/review-rounds/${hackathonId}/${round1._id}/submission-status`, {
    method: "PATCH",
    token: orgToken,
    body: { status: "open" },
  });
  assert(openSubRes.status === 200, "Round 1 submissions opened", openSubRes.data?.message);

  // Draft a project first
  await request(API_BASE, `/submissions/${hackathonId}/draft`, {
    method: "PUT",
    token: studentToken,
    body: {
      title: "Schedule & Deadline Test Project",
      description: "Testing deadline enforcement",
      presentationLink: "https://hackhub.storage/docs/approach.pdf",
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });

  // Subcase A: Set deadline in the past
  const pastDate = new Date(Date.now() - 1000 * 60 * 10); // 10 minutes ago
  round1.deadline = pastDate;
  round1.endAt = pastDate;
  await round1.save();

  const lateSubmissionRes = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: studentToken,
    body: {
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });

  assert(
    lateSubmissionRes.status === 400,
    "Backend blocks submission when deadline has passed (HTTP 400)",
    lateSubmissionRes.data?.message || lateSubmissionRes.data?.error
  );

  // Subcase B: Set deadline in the future
  const futureDate = new Date(Date.now() + 1000 * 60 * 60 * 24); // 24 hours from now
  round1.deadline = futureDate;
  round1.endAt = futureDate;
  await round1.save();

  const validSubmissionRes = await request(API_BASE, `/submissions/${hackathonId}/submit`, {
    method: "POST",
    token: studentToken,
    body: {
      roundNumber: 1,
      roundId: String(round1._id),
    },
  });

  assert(
    validSubmissionRes.status === 200 || validSubmissionRes.status === 201,
    "Backend accepts submission when within deadline (HTTP 200/201)",
    validSubmissionRes.data?.message
  );

  // Clean up
  await Hackathon.findByIdAndDelete(hackathonId);
  await ReviewRound.deleteMany({ hackathon: hackathonId });
  await Team.findByIdAndDelete(team._id);
  await Registration.deleteMany({ hackathon: hackathonId });
  await Submission.deleteMany({ hackathon: hackathonId });
  await User.findByIdAndDelete(organizer._id);
  await User.findByIdAndDelete(student._id);
  await mongoose.disconnect();

  console.log("\n========================================================================");
  console.log(`📊 SCHEDULE & DEADLINE TEST SUMMARY: ${testsPassed} / ${totalTests} PASSED (${testsFailed} FAILED)`);
  console.log("========================================================================\n");

  if (testsFailed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
