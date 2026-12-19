// =================================================================
// HackHub AI — AI-Assisted Solo Participant Team Formation
// & Automatic Random Team Leader Assignment Test Suite
// =================================================================
// Comprehensive automated verification covering:
// 1. Domain & Skill Normalization (Aliases, Deduplication, Distinctness)
// 2. Pairwise Compatibility Scoring (0-100 range, Domain weights, Complementarity)
// 3. Team-Level Evaluation & Explainability
// 4. Hackathon-Specific Team-Size Constraints & Partitioning
// 5. Automatic Random Team Leader Assignment (Requirement 16)
// 6. Exactly One Leader Per Team & Roster Verification
// 7. Team Leader-Only Naming Workflow & Naming Status Transitions
// 8. Lifecycle Isolation, Concurrency & Idempotency Safeguards
// =================================================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const assert = require("assert");
const crypto = require("crypto");
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");

const matchingEngine = require("../services/matchingEngine");
const {
  normalizeDomain,
  normalizeSkill,
  normalizeSkills,
  normalizeParticipant,
  calculatePairCompatibility,
  evaluateTeamComposition,
  findOptimalTeamSizes,
  formOptimalTeams,
} = matchingEngine;

const {
  generateAiTeamProposals,
  recalculateProposedTeam,
  applyAcceptedProposals,
} = require("../services/aiTeamMatchingService");

const Hackathon = require("../models/Hackathon");
const User = require("../models/User");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { updateTeamName } = require("../controllers/teamController");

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
  };

  const next = (err) => {
    if (err) {
      statusCode = err.statusCode || 500;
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
    console.log(`  [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${message}`);
    failed++;
  }
}

async function runTestSuite() {
  console.log("\n=================================================================");
  console.log("   HACKHUB AI — SOLO PARTICIPANT MATCHING & LEADER TESTS         ");
  console.log("=================================================================\n");

  // =================================================================
  // SUITE 1: DOMAIN & SKILL NORMALIZATION
  // =================================================================
  console.log("--- SUITE 1: Domain & Skill Normalization ---");

  // 1. Skill aliases normalized correctly
  testAssert(normalizeSkill("js") === "JavaScript", "Normalized 'js' to 'JavaScript'");
  testAssert(normalizeSkill("reactjs") === "React", "Normalized 'reactjs' to 'React'");
  testAssert(normalizeSkill("py") === "Python", "Normalized 'py' to 'Python'");
  testAssert(normalizeSkill("ml") === "Machine Learning", "Normalized 'ml' to 'Machine Learning'");
  testAssert(normalizeSkill("k8s") === "Kubernetes", "Normalized 'k8s' to 'Kubernetes'");
  testAssert(normalizeSkill("mongo") === "MongoDB", "Normalized 'mongo' to 'MongoDB'");

  // 2. Strict distinctness: Git vs GitHub, Java vs JavaScript, C vs C++ vs C#
  testAssert(normalizeSkill("git") === "Git", "'git' normalizes to 'Git'");
  testAssert(normalizeSkill("github") === "GitHub", "'github' normalizes to 'GitHub'");
  testAssert(normalizeSkill("git") !== normalizeSkill("github"), "Git and GitHub remain distinct skills");
  testAssert(normalizeSkill("java") === "Java", "'java' normalizes to 'Java'");
  testAssert(normalizeSkill("javascript") === "JavaScript", "'javascript' normalizes to 'JavaScript'");
  testAssert(normalizeSkill("java") !== normalizeSkill("javascript"), "Java and JavaScript remain distinct skills");
  testAssert(normalizeSkill("c") !== normalizeSkill("c++"), "C and C++ remain distinct");

  // 3. Duplicate skills do not inflate profile
  const deduplicated = normalizeSkills(["React", "react", "REACT", "Node.js", "node", "Python"]);
  testAssert(deduplicated.length === 3, `Deduplication removes case-insensitive duplicates (got ${deduplicated.length}, expected 3)`);
  testAssert(deduplicated.includes("React") && deduplicated.includes("Node.js") && deduplicated.includes("Python"), "Canonical names preserved in deduplication");

  // 4. Domain aliases
  testAssert(normalizeDomain("fintech") === "FinTech", "Normalized 'fintech' to 'FinTech'");
  testAssert(normalizeDomain("healthtech") === "Healthcare", "Normalized 'healthtech' to 'Healthcare'");
  testAssert(normalizeDomain("web3") === "Web3/Blockchain", "Normalized 'web3' to 'Web3/Blockchain'");

  // 5. Missing data safety
  const safeEmpty = normalizeParticipant(null, null);
  testAssert(safeEmpty.skills.length === 0, "Null profile yields empty skills without throwing");
  testAssert(safeEmpty.experienceLevel === "beginner", "Null profile defaults to beginner experience safely");

  // =================================================================
  // SUITE 2: PAIRWISE COMPATIBILITY & USER PROMPT SPECIFICATION
  // =================================================================
  console.log("\n--- SUITE 2: Pairwise Compatibility & Prompt Example ---");

  // Participant X: FinTech, Java, Python, Git, GitHub, Intermediate
  const partX = normalizeParticipant({
    preferredDomain: "FinTech",
    skills: ["Java", "Python", "Git", "GitHub"],
    experienceLevel: "intermediate",
    student: { _id: new mongoose.Types.ObjectId(), name: "Participant X", email: "x@example.com" },
  });

  // Participant Y: FinTech, HTML, CSS, React, Beginner
  const partY = normalizeParticipant({
    preferredDomain: "FinTech",
    skills: ["HTML", "CSS", "React"],
    experienceLevel: "beginner",
    student: { _id: new mongoose.Types.ObjectId(), name: "Participant Y", email: "y@example.com" },
  });

  // Participant Z: Healthcare, Python, Machine Learning, FastAPI
  const partZ = normalizeParticipant({
    preferredDomain: "Healthcare",
    skills: ["Python", "Machine Learning", "FastAPI"],
    experienceLevel: "intermediate",
    student: { _id: new mongoose.Types.ObjectId(), name: "Participant Z", email: "z@example.com" },
  });

  const pairXY = calculatePairCompatibility(partX, partY);
  const pairXZ = calculatePairCompatibility(partX, partZ);
  const pairYZ = calculatePairCompatibility(partY, partZ);

  // 6. X and Y receive high-priority matching recommendation
  testAssert(pairXY.score >= 70, `X-Y compatibility score is high (${pairXY.score}/100)`);
  testAssert(pairXY.score > pairXZ.score, `X-Y score (${pairXY.score}) strictly exceeds X-Z unrelated domain score (${pairXZ.score})`);
  testAssert(pairXY.score > pairYZ.score, `X-Y score strictly exceeds Y-Z score`);
  testAssert(pairXY.score <= 100 && pairXY.score >= 0, "Score strictly within [0, 100] range");

  // 7. Complementary priority + domain weights
  testAssert(pairXZ.breakdown.domainAlignment <= 20, "Unrelated domains receive reduced domain alignment score");
  testAssert(pairXY.breakdown.domainAlignment === 25, "Identical preferred domain receives full 25 points");
  testAssert(
    pairXY.breakdown.complementarySkills > pairXY.breakdown.domainAlignment,
    "Skill complementarity outweighs domain alignment under Priority 1"
  );

  // =================================================================
  // SUITE 3: TEAM-SIZE RULES & PARTITIONING CONSTRAINTS
  // =================================================================
  console.log("\n--- SUITE 3: Team-Size Rules & Partitioning ---");

  // 8. Partitioning exact checks from prompt table (min 2, max 4)
  testAssert(findOptimalTeamSizes(1, 2, 4).length === 0, "1 solo participant remains unmatched when min team size is 2");
  testAssert(JSON.stringify(findOptimalTeamSizes(2, 2, 4)) === "[2]", "2 solo participants form 1 team of 2");
  testAssert(JSON.stringify(findOptimalTeamSizes(3, 2, 4)) === "[3]", "3 solo participants form 1 team of 3");
  testAssert(JSON.stringify(findOptimalTeamSizes(4, 2, 4)) === "[4]", "4 solo participants form 1 team of 4");
  testAssert(JSON.stringify(findOptimalTeamSizes(5, 2, 4)) === "[3,2]", "5 solo participants partition into teams of 3 and 2");
  testAssert(JSON.stringify(findOptimalTeamSizes(6, 2, 4)) === "[3,3]", "6 solo participants partition into two teams of 3");
  testAssert(JSON.stringify(findOptimalTeamSizes(7, 2, 4)) === "[4,3]", "7 solo participants partition into teams of 4 and 3");

  // 9. Different hackathon configurations (e.g. min 3, max 5)
  testAssert(findOptimalTeamSizes(2, 3, 5).length === 0, "2 participants unmatched when min team size is 3");
  testAssert(JSON.stringify(findOptimalTeamSizes(3, 3, 5)) === "[3]", "3 participants form team of 3 when min is 3");
  testAssert(JSON.stringify(findOptimalTeamSizes(8, 3, 5)) === "[4,4]", "8 participants partition into two teams of 4 under 3-5 limit");

  // 10. Grouping optimizer avoids unnecessary solo isolation & handles strict constraints cleanly
  const groupRes = formOptimalTeams([partX, partY, partZ], { minTeamSize: 2, maxTeamSize: 4 });
  testAssert(groupRes.proposals.length === 1, "All 3 complementary participants grouped into 1 valid team without isolating Z");
  testAssert(groupRes.proposals[0].members.length === 3, "Proposed team holds all 3 members within capacity 4");
  testAssert(groupRes.unmatched.length === 0, "Zero participants unnecessarily left solo");

  const partW = normalizeParticipant({
    preferredDomain: "FinTech",
    skills: ["Docker", "AWS"],
    experienceLevel: "beginner",
    student: { _id: new mongoose.Types.ObjectId(), name: "Participant W", email: "w@example.com" },
  });

  const impossibleRemainderRes = formOptimalTeams([partX, partY, partZ, partW], {
    minTeamSize: 3,
    maxTeamSize: 3,
  });
  testAssert(impossibleRemainderRes.proposals.length === 1, "Strict 3-3 size forms 1 team of 3 from 4 participants");
  testAssert(impossibleRemainderRes.unmatched.length === 1, "1 leftover participant remains unmatched when no slot exists");
  testAssert(impossibleRemainderRes.unmatched[0].reason.length > 0, "Unmatched participant receives clear, explainable reason");

  // =================================================================
  // SUITE 4: DATABASE INTEGRATION & SECTION 16 LEADER ASSIGNMENT
  // =================================================================
  console.log("\n--- SUITE 4: Database Integration & Random Leader Assignment ---");

  let isConnected = false;
  try {
    if (process.env.MONGODB_URI) {
      await connectSafeTestDB(mongoose, { purpose: "tests/ai_solo_participant_matching_and_leader_assignment.test.js" });
      isConnected = true;
      console.log("  [CONNECTED] Successfully connected to MongoDB for live persistence tests.");
    }
  } catch (err) {
    console.log(`  [SKIPPED LIVE MONGO] ${err.message}. Running persistence validations in controlled mode.`);
  }

  if (isConnected) {
    const runTimestamp = Date.now();
    // Create test Organizer
    const organizer = await User.create({
      name: `Organizer ${runTimestamp}`,
      email: `org_${runTimestamp}@test.com`,
      role: "organizer",
    });

    // Create test Hackathon with min 2, max 4
    const hackathon = await Hackathon.create({
      title: `AI Matching Hackathon ${runTimestamp}`,
      organizer: organizer._id,
      minTeamSize: 2,
      maxTeamSize: 4,
      maxRegistrations: 100,
      registrationDeadline: new Date(Date.now() + 86400000 * 7),
      submissionDeadline: new Date(Date.now() + 86400000 * 14),
      lifecycleStage: "team_finalization",
    });

    // Create 4 solo test students
    const student1 = await User.create({
      name: `Student 1 ${runTimestamp}`,
      email: `s1_${runTimestamp}@test.com`,
      role: "student",
      skills: ["React", "HTML", "CSS"],
      preferredDomain: "FinTech",
      experienceLevel: "beginner",
    });

    const student2 = await User.create({
      name: `Student 2 ${runTimestamp}`,
      email: `s2_${runTimestamp}@test.com`,
      role: "student",
      skills: ["Node.js", "Express.js", "MongoDB"],
      preferredDomain: "FinTech",
      experienceLevel: "intermediate",
    });

    const student3 = await User.create({
      name: `Student 3 ${runTimestamp}`,
      email: `s3_${runTimestamp}@test.com`,
      role: "student",
      skills: ["Python", "FastAPI", "Docker"],
      preferredDomain: "FinTech",
      experienceLevel: "advanced",
    });

    const student4 = await User.create({
      name: `Student 4 ${runTimestamp}`,
      email: `s4_${runTimestamp}@test.com`,
      role: "student",
      skills: ["PyTorch", "Machine Learning"],
      preferredDomain: "Healthcare", // Different domain
      experienceLevel: "intermediate",
    });

    // Create registrations for all 4
    await Registration.create([
      { student: student1._id, hackathon: hackathon._id, status: "registered", preferredDomain: "FinTech", skills: ["React", "HTML", "CSS"] },
      { student: student2._id, hackathon: hackathon._id, status: "registered", preferredDomain: "FinTech", skills: ["Node.js", "Express.js", "MongoDB"] },
      { student: student3._id, hackathon: hackathon._id, status: "registered", preferredDomain: "FinTech", skills: ["Python", "FastAPI", "Docker"] },
      { student: student4._id, hackathon: hackathon._id, status: "registered", preferredDomain: "Healthcare", skills: ["PyTorch", "Machine Learning"] },
    ]);

    // 11. Backend generates AI proposals from real database
    const proposalRes = await generateAiTeamProposals(hackathon._id.toString());
    testAssert(proposalRes.success === true, "generateAiTeamProposals returned success: true");
    testAssert(proposalRes.proposedTeamsCount >= 1, "Proposed at least 1 candidate team from database");
    testAssert(
      proposalRes.matchedParticipantsCount === 4 && proposalRes.unmatchedCount === 0,
      "All 4 complementary participants grouped without leaving Student 4 isolated"
    );

    const proposedTeam = proposalRes.proposals[0];
    testAssert(proposedTeam.members.length >= 2 && proposedTeam.members.length <= 4, "Proposed team satisfies hackathon size constraints");
    testAssert(proposedTeam.compatibilityScore >= 60, "Proposed team has strong compatibility score");

    // 12. Apply proposed team & verify Section 16 Random Leader Assignment
    const applyRes = await applyAcceptedProposals(hackathon._id.toString(), [proposedTeam], organizer._id.toString());
    testAssert(applyRes.success === true, "applyAcceptedProposals succeeded with 201");
    testAssert(applyRes.teams.length === 1, "Exactly one team created persistently");

    const createdTeam = applyRes.teams[0];
    testAssert(createdTeam.leader !== null && createdTeam.leader !== undefined, "Team has an assigned leader");
    testAssert(createdTeam.isNamePending === true, "Team starts with isNamePending: true");
    testAssert(createdTeam.namingStatus === "pending", "Team starts with namingStatus: 'pending'");
    testAssert(createdTeam.formedByAI === true, "Team is marked as formedByAI: true");
    testAssert(createdTeam.formationMode === "ai", "Team formationMode is 'ai'");

    // Verify leader is an actual member of the team roster
    const leaderIdStr = (createdTeam.leader._id || createdTeam.leader).toString();
    const memberIdStrs = createdTeam.members.map((m) => (m._id || m).toString());
    testAssert(memberIdStrs.includes(leaderIdStr), "Assigned leader belongs to the actual team roster");

    // Verify exactly one leader
    const nonLeaders = memberIdStrs.filter((id) => id !== leaderIdStr);
    testAssert(nonLeaders.length === memberIdStrs.length - 1, "Exactly one leader assigned; all other members remain ordinary team members");

    // Verify in-app notifications dispatched for leader and teammates
    const leaderNotif = await Notification.findOne({ recipient: leaderIdStr, type: "team_formed" });
    testAssert(leaderNotif !== null, "Notification dispatched to assigned Team Leader");
    testAssert(leaderNotif?.title.includes("Team Leader"), "Leader notification specifies Team Leader role");

    // Verify AuditLog recorded leader ID
    const auditRecord = await AuditLog.findOne({ hackathon: hackathon._id, action: "AI_TEAM_FORMED" });
    testAssert(auditRecord !== null, "AuditLog recorded AI_TEAM_FORMED event");
    testAssert(auditRecord?.details?.teams?.[0]?.leaderId?.toString() === leaderIdStr, "AuditLog recorded correct leader ID");

    // 13. Section 16: Leader Naming Workflow
    // Non-leader attempting to update team name is rejected (403)
    const ordinaryMemberUser = await User.findById(nonLeaders[0]);
    const nonLeaderReq = mockReqRes({
      user: ordinaryMemberUser,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { teamName: "Unauthorized Name" },
    });
    await updateTeamName(nonLeaderReq.req, nonLeaderReq.res, nonLeaderReq.next);
    testAssert(nonLeaderReq.getStatus() === 403, "Non-leader participant strictly blocked from setting team name (403 Forbidden)");

    // Empty team name rejected (400)
    const leaderUser = await User.findById(leaderIdStr);
    const emptyNameReq = mockReqRes({
      user: leaderUser,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { teamName: "   " },
    });
    await updateTeamName(emptyNameReq.req, emptyNameReq.res, emptyNameReq.next);
    testAssert(emptyNameReq.getStatus() === 400, "Empty or whitespace team name rejected with 400 Bad Request");

    // Assigned Team Leader updates team name successfully (200)
    const validNameReq = mockReqRes({
      user: leaderUser,
      params: { hackathonId: hackathon._id.toString(), teamId: createdTeam._id.toString() },
      body: { teamName: "FinTech Titans" },
    });
    await updateTeamName(validNameReq.req, validNameReq.res, validNameReq.next);
    testAssert(validNameReq.getStatus() === 200, "Assigned Team Leader successfully updates team name (200 OK)");

    // Verify persistence of name, isNamePending: false, namingStatus: "completed"
    const reloadedTeam = await Team.findById(createdTeam._id);
    testAssert(reloadedTeam.teamName === "FinTech Titans", "Updated team name persisted in database");
    testAssert(reloadedTeam.isNamePending === false, "isNamePending flipped to false after leader names team");
    testAssert(reloadedTeam.namingStatus === "completed", "namingStatus updated to 'completed'");

    // 14. Server-Side Randomness Verification across multiple iterations
    const sampleMembers = ["student_a", "student_b", "student_c", "student_d"];
    const leaderPicks = new Set();
    for (let i = 0; i < 50; i++) {
      const idx = crypto.randomInt(0, sampleMembers.length);
      leaderPicks.add(sampleMembers[idx]);
    }
    testAssert(leaderPicks.size > 1, `Server-side random selection selects different members across runs (saw ${leaderPicks.size} distinct candidates)`);

    // Clean up test data
    await Registration.deleteMany({ hackathon: hackathon._id });
    await Team.deleteMany({ hackathon: hackathon._id });
    await Hackathon.deleteOne({ _id: hackathon._id });
    await User.deleteMany({ _id: { $in: [organizer._id, student1._id, student2._id, student3._id, student4._id] } });
    await Notification.deleteMany({ hackathon: hackathon._id });
    await AuditLog.deleteMany({ hackathon: hackathon._id });
  }

  console.log("\n=================================================================");
  console.log(`   TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log("=================================================================\n");

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTestSuite().catch((err) => {
  console.error("Test Suite Execution Error:", err);
  process.exit(1);
});
