const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const jwt = require("jsonwebtoken");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_BASE = "http://localhost:5000/api";

const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ProblemStatement = require("../models/ProblemStatement");

function makeToken(user) {
  return jwt.sign(
    { id: user._id, role: user.role, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: "2h" }
  );
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const organizer = await User.findOne({ email: "organizer@test.com" });
  const student = await User.findOne({ email: "student1@test.com" });

  const orgToken = makeToken(organizer);

  const res = await fetch(`${API_BASE}/hackathons`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${orgToken}`,
    },
    body: JSON.stringify({
      title: "HackHub Global AI Hackathon 2026",
      tagline: "Build Autonomous AI Systems for Real World Challenges",
      description: "The premier full-stack AI hackathon of 2026.",
      hackathonType: "full_stack",
      deliveryMode: "offline",
      evaluationStrategy: "hybrid",
      maxRegistrations: 100,
      registrationStartAt: new Date(Date.now() - 3600000).toISOString(),
      registrationDeadline: new Date(Date.now() + 86400000 * 7).toISOString(),
    }),
  });

  const data = await res.json();
  const hackathonId = data.hackathon._id;
  console.log("Created Hackathon:", hackathonId);

  // Create problem statement
  await ProblemStatement.create({
    hackathon: hackathonId,
    createdBy: organizer._id,
    title: "Autonomous Multi-Agent Workflow Orchestrator",
    description: "Design and implement a scalable multi-agent platform capable of self-healing task execution.",
    requirements: ["React/TypeScript UI", "Node.js/Python backend", "Real-time SSE updates"],
    criteria: "Architecture clarity, model efficiency, and UI/UX design.",
  });

  // Create team
  const team = await Team.create({
    teamName: "Team Alpha",
    teamNumber: 1,
    hackathon: hackathonId,
    createdBy: student._id,
    members: [{ _id: student._id, name: student.name, email: student.email, role: "leader" }],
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

  const rounds = await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 });
  console.log("Rounds created:", rounds.length);

  // Activate Round 1
  const round1 = rounds[0];
  round1.status = "active";
  round1.submissionStatus = "open";
  round1.startDate = "2026-10-18";
  round1.startTime = "09:00";
  round1.endDate = "2026-10-20";
  round1.endTime = "18:00";
  round1.durationHours = 56;
  round1.timezone = "Asia/Kolkata";
  round1.deadline = new Date(Date.now() + 48 * 3600 * 1000); // 48h from now
  await round1.save();

  console.log("Demo Hackathon Setup Complete!");
  console.log("Hackathon ID:", hackathonId);
  console.log("Student Base URL: http://localhost:5173/student/hackathons/" + hackathonId + "/base");
  console.log("Organizer Round Management URL: http://localhost:5173/organizer/hackathons/" + hackathonId);

  await mongoose.disconnect();
}

run().catch(console.error);
