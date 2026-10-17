// ==============================================================
//   HackHub AI — Create Judge Endpoint Comprehensive Verification
//   Tests POST /api/judge-accounts with hackathonIds array & path param
// ==============================================================

const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_BASE = "http://localhost:5000/api";
const PYTHON_API = "http://localhost:8000/api";

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");

let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName, details = "") {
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
  const headers = {
    "Content-Type": "application/json",
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {})
  };

  const res = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const contentType = res.headers.get("content-type") || "";
  let data;
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  return { status: res.status, ok: res.ok, data };
}

async function runTests() {
  console.log("==============================================================");
  console.log("🧪 STARTING CREATE JUDGE END-TO-END VERIFICATION TEST SUITE");
  console.log("==============================================================\n");

  await mongoose.connect(process.env.MONGODB_URI);

  // 1. Authenticate Golden Organizer
  const orgLogin = await request(API_BASE, "/auth/login", {
    method: "POST",
    body: { email: "golden_organizer@hackhub.ai", password: "Password@123" }
  });
  assert(orgLogin.ok, "Organizer Authentication", `Logged in as ${orgLogin.data?.user?.email}`);
  const orgToken = orgLogin.data.token;
  const organizerId = orgLogin.data.user.id;

  // 2. Authenticate Other Organizer (to test ownership permissions)
  let otherOrg = await User.findOne({ role: "organizer", _id: { $ne: new mongoose.Types.ObjectId(organizerId) } });
  let otherOrgToken = null;
  if (otherOrg) {
    // Generate token directly or login
    const jwt = require("jsonwebtoken");
    otherOrgToken = jwt.sign({ id: otherOrg._id, role: otherOrg.role }, process.env.JWT_SECRET, { expiresIn: "1d" });
  }

  // 3. Find a Hackathon owned by Golden Organizer
  const hackathon = await Hackathon.findOne({ organizer: organizerId });
  assert(!!hackathon, "Organizer Owned Hackathon Found", `ID: ${hackathon._id} ("${hackathon.title}")`);
  const hackathonId = String(hackathon._id);

  console.log("\n--- TEST GROUP 1: Route Registration & Path Correctness ---");

  // Test 1a: POST /api/judge-accounts without token -> 401
  const unauth = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    body: { name: "Unauthorized Test", email: "unauth@test.com", hackathonIds: [hackathonId] }
  });
  assert(unauth.status === 401, "Rejects Unauthorized Request", `Status: ${unauth.status}`);

  // Test 1b: Python Service exposes POST /api/judge-accounts
  const pyTest = await request(PYTHON_API, "/judge-accounts", {
    method: "POST",
    body: { name: "Python Judge", email: "py@test.com", hackathonIds: [hackathonId] }
  });
  assert(pyTest.status === 200, "Python Service Route Exists", `Status: ${pyTest.status}, msg: ${pyTest.data?.message}`);

  console.log("\n--- TEST GROUP 2: Validation & Missing Fields ---");

  // Test 2a: Missing Name
  const missName = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    token: orgToken,
    body: { name: "", email: "valid@test.com", hackathonIds: [hackathonId] }
  });
  assert(missName.status === 400, "Rejects Missing Name", `Status: ${missName.status}, msg: ${missName.data?.message}`);

  // Test 2b: Missing Email
  const missEmail = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    token: orgToken,
    body: { name: "Valid Name", email: "", hackathonIds: [hackathonId] }
  });
  assert(missEmail.status === 400, "Rejects Missing Email", `Status: ${missEmail.status}, msg: ${missEmail.data?.message}`);

  // Test 2c: Missing Hackathon ID
  const missHack = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    token: orgToken,
    body: { name: "Valid Name", email: "valid@test.com", hackathonIds: [] }
  });
  assert(missHack.status === 400, "Rejects Missing Hackathon ID", `Status: ${missHack.status}, msg: ${missHack.data?.message}`);

  console.log("\n--- TEST GROUP 3: Authorization & Ownership Validation ---");

  // Test 3a: Non-Owner Organizer attempts to assign to Golden Organizer's hackathon
  if (otherOrgToken) {
    const wrongOrg = await request(API_BASE, "/judge-accounts", {
      method: "POST",
      token: otherOrgToken,
      body: { name: "Attacker Judge", email: "attacker@test.com", hackathonIds: [hackathonId] }
    });
    assert(wrongOrg.status === 403, "Forbids Non-Owner Organizer", `Status: ${wrongOrg.status}, msg: ${wrongOrg.data?.message}`);
  }

  // Test 3b: Student attempts to call POST /api/judge-accounts
  const student = await User.findOne({ role: "student" });
  if (student) {
    const jwt = require("jsonwebtoken");
    const studentToken = jwt.sign({ id: student._id, role: student.role }, process.env.JWT_SECRET, { expiresIn: "1d" });
    const studentCall = await request(API_BASE, "/judge-accounts", {
      method: "POST",
      token: studentToken,
      body: { name: "Student Judge", email: "studentjudge@test.com", hackathonIds: [hackathonId] }
    });
    assert(studentCall.status === 403, "Forbids Student Role (RBAC)", `Status: ${studentCall.status}`);
  }

  console.log("\n--- TEST GROUP 4: Successful Creation & Database Persistence ---");

  // Test 4a: Create New Judge via POST /api/judge-accounts with hackathonIds array (Frontend Payload)
  const newEmail = `verified_judge_${Date.now()}@hackhub.ai`;
  const createRes = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    token: orgToken,
    body: {
      name: "Dr. Evelyn Reed",
      email: newEmail,
      hackathonIds: [hackathonId]
    }
  });

  assert(createRes.status === 201, "Creates New Judge via POST /api/judge-accounts", `Status: ${createRes.status}`);
  assert(createRes.data?.success === true, "Response reports success = true");
  assert(createRes.data?.judge?.name === "Dr. Evelyn Reed", "Response contains correct judge name");
  assert(createRes.data?.judge?.email === newEmail.toLowerCase(), "Response contains normalized email");
  assert(createRes.data?.judge?.accountStatus === "pending_activation", "Judge starts in pending_activation status");
  assert(!createRes.data?.judge?.password, "Plaintext password is NEVER returned");
  assert(!createRes.data?.judge?.activationToken, "Raw/Hashed activation token is NEVER leaked in judge object");

  // Test 4b: Verify Database Persistence
  const createdUser = await User.findOne({ email: newEmail.toLowerCase() });
  assert(!!createdUser, "Judge Persisted in MongoDB User Collection", `ID: ${createdUser?._id}`);
  assert(createdUser?.role === "judge", "Judge User has Role = 'judge'");
  assert(createdUser?.accountStatus === "pending_activation", "DB Account Status is 'pending_activation'");
  assert(!!createdUser?.activationToken, "Secure Hashed Activation Token Stored");

  // Verify Hackathon Assignment Persistence
  const updatedHackathon = await Hackathon.findById(hackathonId);
  const isAssigned = updatedHackathon.assignedJudges.some(j => j.toString() === createdUser._id.toString());
  assert(isAssigned, "Judge ID Persisted in Hackathon assignedJudges Array");

  console.log("\n--- TEST GROUP 5: Assignment of Existing Judge Without Duplication ---");

  // Test 5a: Assign the existing judge again to the same hackathon -> 400 (duplicate prevention)
  const dupAssign = await request(API_BASE, "/judge-accounts", {
    method: "POST",
    token: orgToken,
    body: {
      name: "Dr. Evelyn Reed",
      email: newEmail,
      hackathonIds: [hackathonId]
    }
  });
  assert(dupAssign.status === 400, "Prevents Duplicate Judge Assignment", `Status: ${dupAssign.status}, msg: ${dupAssign.data?.message}`);

  // Test 5b: Assign an existing judge to another hackathon owned by organizer -> 200
  const secondHack = await Hackathon.findOne({ organizer: organizerId, _id: { $ne: new mongoose.Types.ObjectId(hackathonId) } });
  if (secondHack) {
    const assignSecond = await request(API_BASE, "/judge-accounts", {
      method: "POST",
      token: orgToken,
      body: {
        name: "Dr. Evelyn Reed",
        email: newEmail,
        hackathonIds: [String(secondHack._id)]
      }
    });
    assert(assignSecond.status === 200, "Reuses Existing Judge for Second Hackathon", `Status: ${assignSecond.status}, isExisting: ${assignSecond.data?.judge?.isExisting}`);
  }

  console.log("\n--- TEST GROUP 6: Backward Compatibility with Path Param ---");

  // Test 6a: POST /api/judge-accounts/:hackathonId
  const paramEmail = `param_judge_${Date.now()}@hackhub.ai`;
  const paramRes = await request(API_BASE, `/judge-accounts/${hackathonId}`, {
    method: "POST",
    token: orgToken,
    body: {
      name: "Dr. Marcus Bell",
      email: paramEmail
    }
  });
  assert(paramRes.status === 201, "Supports POST /api/judge-accounts/:hackathonId (Backward Compatibility)", `Status: ${paramRes.status}`);

  console.log("\n--- TEST GROUP 7: Account Status Access Enforcement ---");

  // Test 7a: Pending activation judge attempting protected route access -> 403
  const pendingJudgeUser = await User.findOne({ email: newEmail });
  const pendingJudgeToken = jwt.sign(
    { id: pendingJudgeUser._id, role: pendingJudgeUser.role },
    process.env.JWT_SECRET || "hackhub_jwt_super_secret_key_change_in_production",
    { expiresIn: "1h" }
  );

  const pendingAccess = await request(API_BASE, `/judge-accounts/${hackathonId}`, {
    method: "GET",
    token: pendingJudgeToken
  });
  assert(pendingAccess.status === 403, "Blocks Pending Activation Judge from Protected Routes", `Status: ${pendingAccess.status}, msg: ${pendingAccess.data?.message}`);

  // Test 7b: Deactivated user attempting protected route access -> 403
  await User.updateOne({ _id: pendingJudgeUser._id }, { accountStatus: "deactivated" });
  const deactivatedAccess = await request(API_BASE, `/judge-accounts/${hackathonId}`, {
    method: "GET",
    token: pendingJudgeToken
  });
  assert(deactivatedAccess.status === 403, "Blocks Deactivated Account from Protected Routes", `Status: ${deactivatedAccess.status}, msg: ${deactivatedAccess.data?.message}`);

  // Restore account status
  await User.updateOne({ _id: pendingJudgeUser._id }, { accountStatus: "pending_activation" });

  console.log("\n==============================================================");
  console.log(`🏁 TEST RESULTS: ${testsPassed} Passed, ${testsFailed} Failed`);
  console.log("==============================================================\n");

  await mongoose.disconnect();
  process.exit(testsFailed > 0 ? 1 : 0);
}

runTests().catch(err => {
  console.error("Test Suite Execution Error:", err);
  process.exit(1);
});
