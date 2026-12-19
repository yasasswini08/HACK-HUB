// =============================================
//   HackHub AI — QA Test Environment Seeder
// =============================================
// Creates a complete, realistic test environment:
//   - 1 Organizer: organizer@test.com / Password@123
//   - 2 Judges: judge1@test.com, judge2@test.com / Password@123
//   - 6 Students: student1..6@test.com / Password@123
//   - 3 Teams: Team Alpha, Team Beta, Team Gamma
//   - 1 Hackathon: "QA TEST HACKATHON - FULL LIFECYCLE"
//   - 3 Problem Statements
//   - 1 Active Review Round with evaluation criteria
// =============================================

require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const mongoose = require("mongoose");
const { connectSafeTestDB } = require("../utils/testDbGuard");
const bcrypt = require("bcryptjs");

// Models
const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const ReviewRound = require("../models/ReviewRound");
const Submission = require("../models/Submission");
const OriginalityReport = require("../models/OriginalityReport");
const AIReport = require("../models/AIReport");
const Judgment = require("../models/Judgment");

const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hackhub_ai";
const DEFAULT_PASSWORD = "Password@123";

async function seed() {
  console.log("🔌 Connecting to MongoDB:", MONGODB_URI);
  await connectSafeTestDB(mongoose, { purpose: "scripts/seed_qa_hackathon.js" });
  console.log(" Connected to MongoDB");

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(DEFAULT_PASSWORD, salt);

  const testEmails = [
    "organizer@test.com",
    "judge1@test.com",
    "judge2@test.com",
    "student1@test.com",
    "student2@test.com",
    "student3@test.com",
    "student4@test.com",
    "student5@test.com",
    "student6@test.com",
  ];

  console.log("🧹 Cleaning up old test data...");
  const oldUsers = await User.find({ email: { $in: testEmails } });
  const oldUserIds = oldUsers.map(u => u._id);

  const oldHackathons = await Hackathon.find({
    $or: [{ title: "QA TEST HACKATHON - FULL LIFECYCLE" }, { organizer: { $in: oldUserIds } }]
  });
  const oldHackathonIds = oldHackathons.map(h => h._id);

  await Submission.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await OriginalityReport.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await AIReport.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await Judgment.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await Team.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await Registration.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await ProblemStatement.deleteMany({ hackathons: { $in: oldHackathonIds } });
  await ReviewRound.deleteMany({ hackathon: { $in: oldHackathonIds } });
  await Hackathon.deleteMany({ _id: { $in: oldHackathonIds } });
  await User.deleteMany({ email: { $in: testEmails } });

  console.log("✨ Creating users...");
  const organizer = await User.create({
    name: "QA Lead Organizer",
    email: "organizer@test.com",
    password: hashedPassword,
    role: "organizer",
    accountStatus: "active"
  });

  const judge1 = await User.create({
    name: "Dr. Alice Turing (Judge)",
    email: "judge1@test.com",
    password: hashedPassword,
    role: "judge",
    accountStatus: "active"
  });

  const judge2 = await User.create({
    name: "Prof. Bob Hopper (Judge)",
    email: "judge2@test.com",
    password: hashedPassword,
    role: "judge",
    accountStatus: "active"
  });

  const students = [];
  const studentMeta = [
    { name: "Student 1 (Alpha Lead)", skills: ["React", "TypeScript", "Node.js"], interests: ["AI", "HealthTech"] },
    { name: "Student 2 (Alpha Dev)", skills: ["Python", "FastAPI", "PyTorch"], interests: ["Machine Learning", "Cloud"] },
    { name: "Student 3 (Beta Lead)", skills: ["Next.js", "TailwindCSS", "PostgreSQL"], interests: ["EdTech", "Web3"] },
    { name: "Student 4 (Beta Dev)", skills: ["Golang", "Docker", "Kubernetes"], interests: ["Infrastructure", "APIs"] },
    { name: "Student 5 (Gamma Lead)", skills: ["Solidity", "Hardhat", "React"], interests: ["Crypto", "DeFi"] },
    { name: "Student 6 (Gamma Dev)", skills: ["Rust", "Python", "Data Analysis"], interests: ["FinTech", "Security"] },
  ];

  for (let i = 0; i < 6; i++) {
    const s = await User.create({
      name: studentMeta[i].name,
      email: `student${i + 1}@test.com`,
      password: hashedPassword,
      role: "student",
      accountStatus: "active",
      skills: studentMeta[i].skills,
      interests: studentMeta[i].interests
    });
    students.push(s);
  }

  console.log("✨ Creating Hackathon: 'QA TEST HACKATHON - FULL LIFECYCLE'...");
  const now = new Date();
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const fiveDaysLater = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
  const tenDaysLater = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

  const hackathon = await Hackathon.create({
    title: "QA TEST HACKATHON - FULL LIFECYCLE",
    description: "End-to-end full lifecycle verification hackathon for HackHub AI platform QA.",
    organizer: organizer._id,
    assignedJudges: [judge1._id, judge2._id],
    minTeamSize: 2,
    maxTeamSize: 4,
    maxRegistrations: 50,
    registrationCount: 6,
    registrationStartAt: twoDaysAgo,
    registrationDeadline: fiveDaysLater,
    registrationStatus: "open",
    hackathonStart: twoDaysAgo,
    hackathonEnd: tenDaysLater,
    status: "ongoing",
    lifecycleStage: "evaluation",
    submissionStatus: "open",
    teamsFormed: true,
    numberOfRounds: 1,
    problemAllocationStrategy: "skill_based",
    problemEvaluationStrategy: "hybrid",
    rules: [
      "Original code developed during the hackathon period only.",
      "Clear commit provenance required on GitHub.",
      "AI and Human Judges will evaluate each submission."
    ]
  });

  console.log("✨ Creating Problem Statements...");
  const ps1 = await ProblemStatement.create({
    code: "PS-001",
    title: "AI Healthcare Early Diagnostic Assistant",
    description: "Build an accessible AI-driven tool that analyses multi-modal patient indicators for early risk detection.",
    domain: "HealthTech",
    difficulty: "hard",
    requiredSkills: ["Python", "FastAPI", "React", "PyTorch"],
    createdBy: organizer._id,
    hackathons: [hackathon._id]
  });

  const ps2 = await ProblemStatement.create({
    code: "PS-002",
    title: "NextGen Adaptive Learning System",
    description: "Develop a personalized learning engine that generates real-time pedagogical feedback and micro-assessments.",
    domain: "EdTech",
    difficulty: "medium",
    requiredSkills: ["Next.js", "Node.js", "PostgreSQL"],
    createdBy: organizer._id,
    hackathons: [hackathon._id]
  });

  const ps3 = await ProblemStatement.create({
    code: "PS-003",
    title: "Real-time DeFi Anomaly & Fraud Detection Engine",
    description: "Construct an on-chain analytics dashboard alerting suspicious smart contract transaction flows.",
    domain: "FinTech",
    difficulty: "hard",
    requiredSkills: ["Solidity", "Rust", "Python"],
    createdBy: organizer._id,
    hackathons: [hackathon._id]
  });

  console.log("✨ Creating Teams & Registrations...");
  // Team Alpha
  const teamAlpha = await Team.create({
    hackathon: hackathon._id,
    teamNumber: 1,
    teamName: "Team Alpha",
    members: [students[0]._id, students[1]._id],
    formedByAI: false,
    formationMode: "manual",
    createdBy: students[0]._id,
    assignedProblem: ps1._id,
    status: "active"
  });

  // Team Beta
  const teamBeta = await Team.create({
    hackathon: hackathon._id,
    teamNumber: 2,
    teamName: "Team Beta",
    members: [students[2]._id, students[3]._id],
    formedByAI: false,
    formationMode: "manual",
    createdBy: students[2]._id,
    assignedProblem: ps2._id,
    status: "active"
  });

  // Team Gamma
  const teamGamma = await Team.create({
    hackathon: hackathon._id,
    teamNumber: 3,
    teamName: "Team Gamma",
    members: [students[4]._id, students[5]._id],
    formedByAI: false,
    formationMode: "manual",
    createdBy: students[4]._id,
    assignedProblem: ps3._id,
    status: "active"
  });

  const teamList = [
    { team: teamAlpha, studs: [students[0], students[1]] },
    { team: teamBeta, studs: [students[2], students[3]] },
    { team: teamGamma, studs: [students[4], students[5]] },
  ];

  for (const { team, studs } of teamList) {
    for (const stud of studs) {
      await Registration.create({
        student: stud._id,
        hackathon: hackathon._id,
        team: team._id,
        status: "registered",
        teamFormationChoice: "existing_team",
        teamName: team.teamName,
        skills: stud.skills,
        interests: stud.interests,
        submittedAt: now
      });
    }
  }

  console.log("✨ Creating Review Round 1...");
  const reviewRound = await ReviewRound.create({
    hackathon: hackathon._id,
    roundNumber: 1,
    reviewOrder: 1,
    title: "Round 1 - Technical & AI Screening",
    roundType: "code",
    submissionType: "github",
    status: "active",
    submissionStatus: "open",
    createdBy: judge1._id,
    aiWeightPercent: 40,
    humanWeightPercent: 60,
    evaluationCriteria: [
      {
        key: "code_quality",
        name: "Code Quality & Architecture",
        description: "Evaluates clean code, design patterns, separation of concerns, and documentation.",
        aiPrompt: "Evaluate the repository architecture, code cleanliness, test coverage, and documentation.",
        maxScore: 40,
        passingScore: 20,
        mandatory: true
      },
      {
        key: "innovation",
        name: "Innovation & Originality",
        description: "Assesses novelty of approach, problem-solution fit, and uniqueness.",
        aiPrompt: "Evaluate the originality and novelty of the solution compared to existing market solutions.",
        maxScore: 30,
        passingScore: 10,
        mandatory: false
      },
      {
        key: "feasibility",
        name: "Implementation & Feasibility",
        description: "Measures working prototype viability, scalability, and deployment readiness.",
        aiPrompt: "Evaluate whether the code is functional, deployable, and practically viable.",
        maxScore: 30,
        passingScore: 15,
        mandatory: true
      }
    ]
  });

  hackathon.currentReviewRound = reviewRound._id;
  hackathon.reviewRoundsCreated = 1;
  await hackathon.save();

  console.log("\n==========================================");
  console.log("🎉 QA TEST ENVIRONMENT SEEDED SUCCESSFULLY!");
  console.log("==========================================");
  console.log("Hackathon ID:", hackathon._id.toString());
  console.log("Review Round ID:", reviewRound._id.toString());
  console.log("Organizer:", organizer.email, "(Password: Password@123)");
  console.log("Judge 1:", judge1.email, "(Password: Password@123)");
  console.log("Judge 2:", judge2.email, "(Password: Password@123)");
  console.log("Team Alpha (Students 1 & 2):", teamAlpha._id.toString());
  console.log("Team Beta (Students 3 & 4):", teamBeta._id.toString());
  console.log("Team Gamma (Students 5 & 6):", teamGamma._id.toString());
  console.log("==========================================\n");

  await mongoose.disconnect();
}

seed().catch(err => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
