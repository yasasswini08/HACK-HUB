// =================================================================
// HackHub AI — Judge Account Verification Email Test Suite
// =================================================================
// Covers:
// 1. Email provider selection and SMTP configuration (port 465 SSL)
// 2. Email template verification (subject, hackathon title, activation URL, 72h expiry)
// 3. Email format validation and organizer authorization
// 4. Duplicate assignment prevention and role conflict prevention
// 5. New judge account creation with SHA-256 token and activation email dispatch
// 6. Existing pending judge token refreshment and resend verification email
// 7. Existing verified judge safe assignment without account invalidation
// 8. Resend activation debounce protection (15 seconds)
// 9. Activation token validation (including /verify/:token alias)
// 10. Activation with password and token invalidation (one-time use)
// 11. Invalid and expired token rejection
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const { getEmailProvider, isSmtpConfigured } = require("../services/email");
const emailService = require("../services/emailService");
const {
  createJudge,
  listJudges,
  resendActivation,
} = require("../controllers/judgeAccountController");
const {
  validateActivationToken,
  activateAccount,
} = require("../controllers/authController");

// Helper: Mock Express req, res, next
function mockReqRes({ user, params = {}, body = {}, query = {} }) {
  const req = { user, params, body, query };
  let statusCode = 200;
  let responseData = null;

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    },
    send(data) {
      responseData = data;
      return this;
    },
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || err.status || 500;
      responseData = { success: false, message: err.message };
    }
  };

  return {
    req,
    res,
    next,
    getStatus: () => statusCode,
    getData: () => responseData,
  };
}

let passed = 0;
let failed = 0;

function testAssert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

async function runTestSuite() {
  console.log("\n=================================================================");
  console.log("   STARTING JUDGE ACCOUNT VERIFICATION EMAIL TEST SUITE");
  console.log("=================================================================\n");

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("MONGODB_URI is missing from .env");
    process.exit(1);
  }

  await connectSafeTestDB(mongoose, { purpose: "tests/judge_account_verification_email.test.js" });
  console.log("Connected to MongoDB.");

  const timestamp = Date.now();
  const cleanupUserIds = [];
  const cleanupHackathonIds = [];

  try {
    // -------------------------------------------------------------
    // TEST 1: Email Provider Configuration & SMTP Selection
    // -------------------------------------------------------------
    console.log("\n[TEST 1] Email Provider Configuration & SMTP Selection");
    const provider = getEmailProvider(true);
    testAssert(provider.name === "smtp", `Email provider is 'smtp' (actual: ${provider.name})`);
    testAssert(provider.port === 465, `SMTP port is 465 for secure Gmail SSL (actual: ${provider.port})`);
    testAssert(isSmtpConfigured() === true, "isSmtpConfigured() reports true");
    const status = emailService.getEmailProviderStatus();
    testAssert(status.isConfigured === true, "Email transport is configured");
    testAssert(status.mode === "direct_smtp", "Transport mode is direct_smtp");

    // -------------------------------------------------------------
    // TEST 2: Email Template Content & Subject Lines
    // -------------------------------------------------------------
    console.log("\n[TEST 2] Email Template Verification");
    let interceptedEmail = null;
    const originalSend = provider.send;
    provider.send = async (options) => {
      interceptedEmail = options;
      return { status: "sent", messageId: "mock-msg-" + Date.now(), provider: "smtp" };
    };

    const testActivationUrl = "http://localhost:5173/activate/abcdef123456";
    await emailService.sendJudgeInvitation({
      toEmail: "judge.test@example.com",
      judgeName: "Dr. Alan Turing",
      hackathonTitle: "AI Innovation Sprint 2026",
      activationUrl: testActivationUrl,
    });

    testAssert(interceptedEmail !== null, "sendJudgeInvitation called email transport");
    testAssert(interceptedEmail.to === "judge.test@example.com", "Recipient matches target");
    testAssert(interceptedEmail.subject === "Verify Your HackHub Judge Account", `Subject is 'Verify Your HackHub Judge Account' (actual: ${interceptedEmail?.subject})`);
    testAssert(interceptedEmail.html.includes("AI Innovation Sprint 2026"), "HTML template includes hackathon title");
    testAssert(interceptedEmail.html.includes(testActivationUrl), "HTML template includes activation URL");
    testAssert(interceptedEmail.html.includes("72 hours"), "HTML template includes 72 hours expiry notice");
    testAssert(interceptedEmail.text.includes(testActivationUrl), "Plain text template includes fallback activation URL");

    // Test Assignment Notice Email Template for Existing Verified Judge
    interceptedEmail = null;
    const testWorkspaceUrl = "http://localhost:5173/judge";
    await emailService.sendJudgeAssignmentNotice({
      toEmail: "verified.judge@example.com",
      judgeName: "Prof. Ada Lovelace",
      hackathonTitle: "Cloud Computing Hack 2026",
      workspaceUrl: testWorkspaceUrl,
    });
    testAssert(interceptedEmail !== null, "sendJudgeAssignmentNotice called email transport");
    testAssert(interceptedEmail.subject.includes("Cloud Computing Hack 2026"), "Assignment notice subject includes hackathon title");
    testAssert(interceptedEmail.html.includes(testWorkspaceUrl), "Assignment notice includes workspace URL");

    // -------------------------------------------------------------
    // Setup test organizer & hackathons
    // -------------------------------------------------------------
    const organizer = await User.create({
      name: `Organizer ${timestamp}`,
      email: `organizer_${timestamp}@example.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "organizer",
      accountStatus: "active",
    });
    cleanupUserIds.push(organizer._id);

    const otherOrganizer = await User.create({
      name: `Other Organizer ${timestamp}`,
      email: `other_org_${timestamp}@example.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "organizer",
      accountStatus: "active",
    });
    cleanupUserIds.push(otherOrganizer._id);

    const hackathon = await Hackathon.create({
      title: `Hackathon Alpha ${timestamp}`,
      description: "Test Hackathon for Judge Verification",
      organizer: organizer._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000 * 3),
      registrationDeadline: new Date(Date.now() + 86400000),
      maxRegistrations: 100,
      status: "open",
      assignedJudges: [],
    });
    cleanupHackathonIds.push(hackathon._id);

    const hackathon2 = await Hackathon.create({
      title: `Hackathon Beta ${timestamp}`,
      description: "Second Test Hackathon",
      organizer: organizer._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000 * 3),
      registrationDeadline: new Date(Date.now() + 86400000),
      maxRegistrations: 100,
      status: "open",
      assignedJudges: [],
    });
    cleanupHackathonIds.push(hackathon2._id);

    // -------------------------------------------------------------
    // TEST 3: Validation & Authorization Checks
    // -------------------------------------------------------------
    console.log("\n[TEST 3] Validation and Authorization Enforcements");

    // Missing fields
    let mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "", email: "" },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects empty judge name and email with 400");

    // Invalid email format
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "Test Judge", email: "invalid-email-format" },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects invalid email format with 400");
    testAssert(mock.getData()?.message.includes("valid email"), "Returns informative invalid email message");

    // Unauthorized organizer check (other organizer cannot add judges)
    mock = mockReqRes({
      user: otherOrganizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "Test Judge", email: `judge_auth_${timestamp}@example.com` },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 403, "Rejects unauthorized organizer adding judge to hackathon with 403");

    // Role conflict check (existing student cannot be made judge)
    const existingStudent = await User.create({
      name: `Student ${timestamp}`,
      email: `student_${timestamp}@example.com`,
      password: await bcrypt.hash("Password123!", 10),
      role: "student",
      accountStatus: "active",
    });
    cleanupUserIds.push(existingStudent._id);

    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "Student Judge", email: existingStudent.email },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects user with non-judge role with 400");
    testAssert(mock.getData()?.message.includes("student"), "Explains existing user has role student");

    // -------------------------------------------------------------
    // TEST 4: New Judge Creation & Verification Email Dispatch
    // -------------------------------------------------------------
    console.log("\n[TEST 4] New Judge Account Creation & Email Dispatch");
    interceptedEmail = null;
    const newJudgeEmail = `newjudge_${timestamp}@example.com`;

    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "Honorable Judge 1", email: newJudgeEmail },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 201, "Returns 201 Created for new judge");
    testAssert(mock.getData()?.success === true, "Response indicates success");
    testAssert(mock.getData()?.emailStatus === "sent", "emailStatus is 'sent'");
    testAssert(mock.getData()?.judge?.accountStatus === "pending_activation", "Judge accountStatus is pending_activation");

    // Check DB state
    const createdJudge = await User.findOne({ email: newJudgeEmail });
    testAssert(createdJudge !== null, "Judge document created in database");
    cleanupUserIds.push(createdJudge._id);
    testAssert(createdJudge.role === "judge", "Judge role is 'judge'");
    testAssert(createdJudge.accountStatus === "pending_activation", "accountStatus in DB is 'pending_activation'");
    testAssert(Boolean(createdJudge.activationToken), "activationToken exists (SHA-256 hashed)");
    testAssert(createdJudge.activationTokenExpires > new Date(), "activationTokenExpires is in the future (~72h)");
    testAssert(createdJudge.invitationEmailStatus === "sent", "invitationEmailStatus in DB is 'sent'");

    // Check hackathon assignment
    const updatedHackathon = await Hackathon.findById(hackathon._id);
    testAssert(
      updatedHackathon.assignedJudges.some((id) => id.toString() === createdJudge._id.toString()),
      "Judge is assigned to Hackathon Alpha"
    );

    // Verify email was sent with valid link
    testAssert(interceptedEmail !== null, "sendJudgeInvitation was called");
    testAssert(interceptedEmail.to === newJudgeEmail, "Email dispatched to new judge's address");
    const activationLinkMatch = interceptedEmail.html.match(/(?:activate\/|token=)([a-f0-9]{64})/);
    testAssert(activationLinkMatch !== null, "Activation email contains 64-char hex token in URL");
    const rawToken = activationLinkMatch ? activationLinkMatch[1] : null;

    // Verify hash match in database
    const expectedHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    testAssert(createdJudge.activationToken === expectedHash, "DB activationToken matches SHA-256 hash of raw token");

    // -------------------------------------------------------------
    // TEST 5: Duplicate Assignment Prevention
    // -------------------------------------------------------------
    console.log("\n[TEST 5] Duplicate Assignment Prevention");
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString() },
      body: { name: "Honorable Judge 1", email: newJudgeEmail },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects duplicate assignment with 400");
    testAssert(mock.getData()?.message.includes("already assigned"), "Returns 'already assigned' message");

    // -------------------------------------------------------------
    // TEST 6: Existing Pending Judge Assigned to Second Hackathon
    // -------------------------------------------------------------
    console.log("\n[TEST 6] Existing Pending Judge Assigned to Second Hackathon");
    interceptedEmail = null;
    const oldTokenHash = createdJudge.activationToken;

    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon2._id.toString() },
      body: { name: "Honorable Judge 1", email: newJudgeEmail },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Returns 200 for existing pending judge");
    testAssert(mock.getData()?.judge?.isExisting === true, "Response flags isExisting: true");
    testAssert(mock.getData()?.judge?.isVerified === false, "Response flags isVerified: false");

    // Check that hackathon2 now has the judge
    const updatedHackathon2 = await Hackathon.findById(hackathon2._id);
    testAssert(
      updatedHackathon2.assignedJudges.some((id) => id.toString() === createdJudge._id.toString()),
      "Judge is assigned to Hackathon Beta"
    );

    // Check that token was refreshed
    const refreshedJudge = await User.findById(createdJudge._id);
    testAssert(refreshedJudge.activationToken !== oldTokenHash, "Activation token was refreshed");
    testAssert(interceptedEmail !== null, "Verification email resent to pending judge");

    // Extract new raw token
    const newActivationLinkMatch = interceptedEmail.html.match(/(?:activate\/|token=)([a-f0-9]{64})/);
    const refreshedRawToken = newActivationLinkMatch ? newActivationLinkMatch[1] : null;

    // -------------------------------------------------------------
    // TEST 7: Resend Activation Endpoint & Debounce Protection
    // -------------------------------------------------------------
    console.log("\n[TEST 7] Resend Activation & Debounce Protection");

    // Attempt resend immediately (< 15 seconds) -> should be 429
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), judgeId: createdJudge._id.toString() },
    });
    await resendActivation(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 429, "Debounce blocks resend within 15 seconds with 429 Too Many Requests");

    // Simulate elapsed debounce window (set lastInvitationSentAt to 20s ago)
    await User.findByIdAndUpdate(createdJudge._id, {
      lastInvitationSentAt: new Date(Date.now() - 20000),
    });

    interceptedEmail = null;
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), judgeId: createdJudge._id.toString() },
    });
    await resendActivation(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Resend succeeds after debounce window");
    testAssert(interceptedEmail !== null, "Resend dispatches new verification email");
    const resentLinkMatch = interceptedEmail.html.match(/(?:activate\/|token=)([a-f0-9]{64})/);
    const finalRawToken = resentLinkMatch ? resentLinkMatch[1] : null;

    // -------------------------------------------------------------
    // TEST 8: Token Validation & Route Aliases (/activate & /verify)
    // -------------------------------------------------------------
    console.log("\n[TEST 8] Token Validation & Route Aliases");

    // Invalid token
    mock = mockReqRes({ params: { token: "0000000000000000000000000000000000000000000000000000000000000000" } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Invalid token rejected with 400");

    // Old superseded token (refreshedRawToken) should be invalid
    mock = mockReqRes({ params: { token: refreshedRawToken } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Superseded token rejected with 400");

    // Valid current token (finalRawToken)
    mock = mockReqRes({ params: { token: finalRawToken } });
    await validateActivationToken(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Valid token verified successfully with 200");
    testAssert(mock.getData()?.user?.email === newJudgeEmail, "Returns judge user email");

    // -------------------------------------------------------------
    // TEST 9: Account Activation, Password Setup & Token Invalidation
    // -------------------------------------------------------------
    console.log("\n[TEST 9] Account Activation & Token Invalidation");

    // Password mismatch
    mock = mockReqRes({
      params: { token: finalRawToken },
      body: { password: "Password123!", confirmPassword: "MismatchPassword!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects password mismatch with 400");

    // Password too short
    mock = mockReqRes({
      params: { token: finalRawToken },
      body: { password: "123", confirmPassword: "123" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects short password (<6 chars) with 400");

    // Successful activation
    mock = mockReqRes({
      params: { token: finalRawToken },
      body: { password: "SecureJudgePassword2026!", confirmPassword: "SecureJudgePassword2026!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Account activated successfully with 200");
    testAssert(Boolean(mock.getData()?.token), "Returns active JWT token for immediate auto-login");

    // Verify DB state after activation
    const activatedJudge = await User.findById(createdJudge._id);
    testAssert(activatedJudge.accountStatus === "active", "accountStatus is now 'active'");
    testAssert(activatedJudge.activationToken === undefined, "activationToken is cleared in database");
    testAssert(activatedJudge.activationTokenExpires === undefined, "activationTokenExpires is cleared");
    const passwordMatches = await bcrypt.compare("SecureJudgePassword2026!", activatedJudge.password);
    testAssert(passwordMatches === true, "Password hashed and matches bcrypt comparison");

    // Attempt second activation with same token (one-time use check)
    mock = mockReqRes({
      params: { token: finalRawToken },
      body: { password: "NewPassword123!", confirmPassword: "NewPassword123!" },
    });
    await activateAccount(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects reused activation token with 400 (one-time use enforced)");

    // Resend activation on active judge should be rejected
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon._id.toString(), judgeId: createdJudge._id.toString() },
    });
    await resendActivation(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 400, "Rejects resending activation to already active judge with 400");

    // -------------------------------------------------------------
    // TEST 10: Existing Verified Judge Assigned to Another Hackathon
    // -------------------------------------------------------------
    console.log("\n[TEST 10] Existing Verified Judge Assigned to Another Hackathon");
    const hackathon3 = await Hackathon.create({
      title: `Hackathon Gamma ${timestamp}`,
      description: "Third Test Hackathon",
      organizer: organizer._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000 * 3),
      registrationDeadline: new Date(Date.now() + 86400000),
      maxRegistrations: 100,
      status: "open",
      assignedJudges: [],
    });
    cleanupHackathonIds.push(hackathon3._id);

    interceptedEmail = null;
    mock = mockReqRes({
      user: organizer,
      params: { hackathonId: hackathon3._id.toString() },
      body: { name: "Honorable Judge 1", email: newJudgeEmail },
    });
    await createJudge(mock.req, mock.res, mock.next);
    testAssert(mock.getStatus() === 200, "Returns 200 for existing verified judge");
    testAssert(mock.getData()?.judge?.isExisting === true, "isExisting: true");
    testAssert(mock.getData()?.judge?.isVerified === true, "isVerified: true");
    testAssert(mock.getData()?.judge?.accountStatus === "active", "accountStatus remains 'active'");

    // Check DB: account status should not be changed to pending_activation
    const stillActiveJudge = await User.findById(createdJudge._id);
    testAssert(stillActiveJudge.accountStatus === "active", "Judge account was NOT invalidated or reverted to pending");
    testAssert(interceptedEmail !== null, "Dispatched hackathon assignment notice email");
    testAssert(interceptedEmail.subject.includes("Hackathon Gamma"), "Notice email references new hackathon title");

    // Restore provider original send
    provider.send = originalSend;

    // -------------------------------------------------------------
    // SUMMARY
    // -------------------------------------------------------------
    console.log("\n=================================================================");
    console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
    console.log("=================================================================\n");

    if (failed > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error("Test execution failed with error:", error);
    process.exit(1);
  } finally {
    // Cleanup created test records
    try {
      if (cleanupHackathonIds.length > 0) {
        await Hackathon.deleteMany({ _id: { $in: cleanupHackathonIds } });
      }
      if (cleanupUserIds.length > 0) {
        await User.deleteMany({ _id: { $in: cleanupUserIds } });
      }
    } catch (cleanErr) {
      console.warn("Cleanup warning:", cleanErr.message);
    }
    await mongoose.disconnect();
  }
}

runTestSuite();
