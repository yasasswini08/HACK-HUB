/**
 * HackHub AI — Complete Database Reset & Fresh Start Script
 * 
 * Safely resets obsolete student accounts, old hackathons, teams, submissions,
 * evaluations, and related activity while strictly preserving:
 *   1. Primary Organizer: organizer@hackhub.ai (same _id, password hash, role)
 *   2. Financial Records: Entire "payments" collection intact
 *   3. Audit Logs: Entire "auditlogs" and "audit_logs" collections intact
 *   4. Core System Accounts: admin@hackhub.ai & judge@hackhub.ai (seed baseline)
 *   5. Global Problem Bank: "problemstatements" library
 * 
 * Usage:
 *   Dry Run (Simulation only, no data modified):
 *     node scripts/resetDatabase.js --dry-run
 * 
 *   Execute Reset (Destructive - requires explicit flags and confirmation):
 *     node scripts/resetDatabase.js --execute --confirm=RESET_HACKHUB_DATA
 */

const path = require("path");
const backendDir = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(backendDir, ".env") });
const mongoose = require("mongoose");

// Configuration and Preservation Lists
const PRIMARY_ORGANIZER_EMAIL = "organizer@hackhub.ai";
const PRESERVED_USER_EMAILS = [
  PRIMARY_ORGANIZER_EMAIL,
  "admin@hackhub.ai",
  "judge@hackhub.ai",
];

// Collections that MUST NEVER be deleted or modified
const FULLY_PROTECTED_COLLECTIONS = [
  "payments",
  "auditlogs",
  "audit_logs",
];

// Reference / Configuration collections preserved by default
const PRESERVED_REFERENCE_COLLECTIONS = [
  "problemstatements",
  "problem_statements",
];

// Application collections to be reset (deleted in dependency-safe order)
const RESET_COLLECTIONS_ORDER = [
  // 1. Evaluations and feedback
  "aireports",
  "ai_reports",
  "evaluationscores",
  "evaluation_scores",
  "judgments",
  "judgeassignments",
  "roundresults",
  "elimination_decisions",
  "disqualifications",
  "evaluationjobs",

  // 2. Submissions and versions
  "submissionversions",
  "submission_versions",
  "submissions",

  // 3. Screening, pre-checks, and requests
  "originalityprechecks",
  "originalityreports",
  "originality_reports",
  "githubchangerequests",

  // 4. Activity, notifications, messaging
  "notifications",
  "conversations",
  "messages",
  "lifecycleevents",

  // 5. Allocations & Rules
  "problemallocations",
  "problem_allocations",
  "qualificationrules",
  "qualification_rules",

  // 6. Teams & Registrations
  "teams",
  "registrations",

  // 7. Hackathons & Rounds
  "reviewrounds",
  "review_rounds",
  "hackathons",
];

async function runReset() {
  const args = process.argv.slice(2);
  const isExecute = args.includes("--execute");
  const isDryRun = args.includes("--dry-run") || !isExecute;
  const confirmArg = args.find((a) => a.startsWith("--confirm="));
  const confirmValue = confirmArg ? confirmArg.split("=")[1] : null;

  console.log("========================================================================");
  console.log("⚡ HACKHUB AI — DATABASE RESET & FRESH START ENGINE");
  console.log("========================================================================");
  console.log(`Execution Mode: ${isExecute ? "🚨 LIVE DESTRUCTIVE RESET" : "🔍 DRY RUN (Simulation Only)"}`);
  console.log(`Timestamp:      ${new Date().toISOString()}`);

  if (isExecute) {
    if (confirmValue !== "RESET_HACKHUB_DATA") {
      console.error("\n❌ ABORTED: Missing or invalid confirmation value.");
      console.error("To execute the destructive database reset, you MUST provide:");
      console.error("  --execute --confirm=RESET_HACKHUB_DATA\n");
      process.exit(1);
    }
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("❌ Fatal: MONGODB_URI is not set in environment.");
    process.exit(1);
  }

  // Parse host without revealing credentials
  try {
    const parsed = new URL(uri.replace("mongodb+srv://", "https://").replace("mongodb://", "https://"));
    console.log(`Target Host:    ${parsed.host}`);
  } catch (_) {
    console.log("Target Host:    (Masked MongoDB cluster)");
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const dbName = mongoose.connection.name;
  console.log(`Target Database: ${dbName}`);
  console.log("========================================================================\n");

  // Step 1: Pre-reset validation and inspection
  console.log("--- 1. VERIFYING PRIMARY ORGANIZER & PROTECTED RECORDS ---");
  const usersCol = db.collection("users");
  const primaryOrganizer = await usersCol.findOne({ email: PRIMARY_ORGANIZER_EMAIL });

  if (!primaryOrganizer) {
    console.error(`❌ FATAL: Primary organizer '${PRIMARY_ORGANIZER_EMAIL}' not found in 'users' collection!`);
    console.error("Aborting reset to prevent accidental lockout.");
    await mongoose.disconnect();
    process.exit(1);
  }

  console.log(`✅ Primary Organizer Found:`);
  console.log(`   - ID:        ${primaryOrganizer._id}`);
  console.log(`   - Name:      ${primaryOrganizer.name}`);
  console.log(`   - Email:     ${primaryOrganizer.email}`);
  console.log(`   - Role:      ${primaryOrganizer.role}`);
  console.log(`   - Status:    ${primaryOrganizer.accountStatus || "active"}`);
  console.log(`   - Password:  [Protected Hash Present: ${Boolean(primaryOrganizer.password)}]`);

  // Verify financial records
  const paymentsCol = db.collection("payments");
  const initialPaymentCount = await paymentsCol.countDocuments();
  console.log(`✅ Financial Records ('payments'): ${initialPaymentCount} documents (Protected)`);

  // Verify audit records
  const auditLogsCol = db.collection("auditlogs");
  const initialAuditCount = await auditLogsCol.countDocuments();
  console.log(`✅ Audit Records ('auditlogs'):    ${initialAuditCount} documents (Protected)`);

  // Step 2: Collection-by-Collection Audit
  console.log("\n--- 2. COLLECTION AUDIT & PLANNED ACTIONS ---");
  const existingCollections = await db.listCollections().toArray();
  const existingColNames = new Set(existingCollections.map((c) => c.name));

  const plan = [];

  for (const c of existingCollections.sort((a, b) => a.name.localeCompare(b.name))) {
    const colName = c.name;
    const col = db.collection(colName);
    const count = await col.countDocuments();

    let action = "PRESERVE";
    let deleteCount = 0;
    let keepCount = count;
    let reason = "Protected / Reference Collection";

    if (FULLY_PROTECTED_COLLECTIONS.includes(colName)) {
      action = "PRESERVE";
      deleteCount = 0;
      keepCount = count;
      reason = "Protected Compliance / Financial Records";
    } else if (PRESERVED_REFERENCE_COLLECTIONS.includes(colName)) {
      action = "PRESERVE";
      deleteCount = 0;
      keepCount = count;
      reason = "Global Problem Bank Reference Library";
    } else if (colName === "users") {
      action = "SELECTIVE_RESET";
      // Count preserved vs deleted users
      const preservedUsers = await col.countDocuments({ email: { $in: PRESERVED_USER_EMAILS } });
      keepCount = preservedUsers;
      deleteCount = count - preservedUsers;
      reason = `Delete ${deleteCount} students & test users; Preserve ${keepCount} core accounts`;
    } else if (RESET_COLLECTIONS_ORDER.includes(colName)) {
      action = "RESET_DELETE";
      deleteCount = count;
      keepCount = 0;
      reason = "Obsolete Student / Hackathon Application Data";
    } else {
      action = "AMBIGUOUS_SKIP";
      deleteCount = 0;
      keepCount = count;
      reason = "Unrecognized Collection — Skipped for Manual Review";
    }

    plan.push({
      collection: colName,
      totalCount: count,
      action,
      deleteCount,
      keepCount,
      reason,
    });
  }

  // Display Plan Table
  console.log(
    "Collection".padEnd(25) +
    "Total".padStart(8) +
    "Action".padStart(18) +
    "To Delete".padStart(12) +
    "To Keep".padStart(10) +
    "   Notes"
  );
  console.log("-".repeat(95));

  let totalPlannedDeletions = 0;
  let totalPlannedPreservations = 0;

  for (const item of plan) {
    totalPlannedDeletions += item.deleteCount;
    totalPlannedPreservations += item.keepCount;
    console.log(
      item.collection.padEnd(25) +
      String(item.totalCount).padStart(8) +
      item.action.padStart(18) +
      String(item.deleteCount).padStart(12) +
      String(item.keepCount).padStart(10) +
      "   " + item.reason
    );
  }

  console.log("-".repeat(95));
  console.log(`TOTALS: Planned Deletions: ${totalPlannedDeletions} | Planned Preservations: ${totalPlannedPreservations}\n`);

  // Step 3: Execution (Only if --execute)
  if (!isExecute) {
    console.log("========================================================================");
    console.log("ℹ️  DRY RUN COMPLETE — ZERO DATA WAS MODIFIED.");
    console.log("To perform the real database reset, re-run with:");
    console.log("  node scripts/resetDatabase.js --execute --confirm=RESET_HACKHUB_DATA");
    console.log("========================================================================\n");
    await mongoose.disconnect();
    return;
  }

  console.log("\n--- 3. EXECUTING SAFE RESET IN DEPENDENCY ORDER ---");

  // 1. Delete records in target application collections
  for (const colName of RESET_COLLECTIONS_ORDER) {
    if (existingColNames.has(colName)) {
      const col = db.collection(colName);
      const preCount = await col.countDocuments();
      if (preCount > 0) {
        const result = await col.deleteMany({});
        console.log(`  🗑️  Cleared '${colName}': Deleted ${result.deletedCount} documents`);
      } else {
        console.log(`  ⏩  Skipped '${colName}': Already empty (0 documents)`);
      }
    }
  }

  // 2. Selective deletion in users collection
  console.log("\n  🗑️  Selectively pruning 'users' collection...");
  const userDeleteResult = await usersCol.deleteMany({
    email: { $nin: PRESERVED_USER_EMAILS },
  });
  console.log(`  ✅ Deleted ${userDeleteResult.deletedCount} obsolete student & test accounts from 'users'.`);

  // Step 4: Post-Reset Verification
  console.log("\n--- 4. POST-RESET VERIFICATION ---");

  // Verify organizer intact
  const verifiedOrganizer = await usersCol.findOne({ email: PRIMARY_ORGANIZER_EMAIL });
  if (!verifiedOrganizer) {
    throw new Error("POST-RESET FAILURE: Primary organizer was deleted!");
  }
  if (verifiedOrganizer._id.toString() !== primaryOrganizer._id.toString()) {
    throw new Error("POST-RESET FAILURE: Primary organizer _id changed!");
  }
  if (verifiedOrganizer.password !== primaryOrganizer.password) {
    throw new Error("POST-RESET FAILURE: Primary organizer password hash corrupted!");
  }
  console.log(`  ✅ Verified Primary Organizer '${PRIMARY_ORGANIZER_EMAIL}' intact with exact same _id (${verifiedOrganizer._id}) and password hash.`);

  // Verify financial records intact
  const finalPaymentCount = await paymentsCol.countDocuments();
  if (finalPaymentCount !== initialPaymentCount) {
    throw new Error(`POST-RESET FAILURE: Payments count changed from ${initialPaymentCount} to ${finalPaymentCount}!`);
  }
  console.log(`  ✅ Verified Financial Records: All ${finalPaymentCount} payments preserved intact.`);

  // Verify audit logs intact
  const finalAuditCount = await auditLogsCol.countDocuments();
  if (finalAuditCount !== initialAuditCount) {
    throw new Error(`POST-RESET FAILURE: Audit logs count changed from ${initialAuditCount} to ${finalAuditCount}!`);
  }
  console.log(`  ✅ Verified Audit Records: All ${finalAuditCount} audit logs preserved intact.`);

  // Verify users collection state
  const remainingUsers = await usersCol.find({}, { projection: { email: 1, role: 1, name: 1 } }).toArray();
  console.log(`  ✅ Verified Remaining Users (${remainingUsers.length} total):`);
  remainingUsers.forEach((u) => {
    console.log(`     - [${u.role.toUpperCase()}] ${u.name} <${u.email}> (_id: ${u._id})`);
  });

  // Verify reset collections are now 0
  let uncleanedCount = 0;
  for (const colName of RESET_COLLECTIONS_ORDER) {
    if (existingColNames.has(colName)) {
      const remaining = await db.collection(colName).countDocuments();
      if (remaining > 0) {
        console.error(`  ⚠️ Warning: Collection '${colName}' still has ${remaining} documents!`);
        uncleanedCount += remaining;
      }
    }
  }

  if (uncleanedCount === 0) {
    console.log("  ✅ Verified: All reset collections have 0 remaining records.");
  } else {
    console.error(`  ⚠️ Notice: ${uncleanedCount} records remained across some collections.`);
  }

  console.log("\n========================================================================");
  console.log("✨ HACKHUB DATABASE RESET COMPLETED SUCCESSFULLY!");
  console.log("========================================================================\n");

  await mongoose.disconnect();
}

runReset().catch((err) => {
  console.error("\n❌ FATAL RESET ERROR:", err);
  mongoose.disconnect().finally(() => process.exit(1));
});
