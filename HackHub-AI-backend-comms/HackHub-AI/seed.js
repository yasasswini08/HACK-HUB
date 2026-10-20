// =============================================
//      HackHub AI — Demo Account Seed Script
// =============================================
// The backend intentionally has NO public API for
// creating Organizer, Judge, or Admin accounts
// (see authController.js — /api/auth/register
// always forces role = "student").
//
// For a working demo you still need at least one
// Organizer and one Judge account (and optionally
// an Admin). This script creates them directly in
// MongoDB, plus a handful of sample students so
// AI Team Formation has something to work with.
//
// Usage:
//   node seed.js
//
// Safe to re-run: existing accounts (matched by
// email) are left untouched, not duplicated.
// =============================================

require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("./models/User");

const DEMO_PASSWORD = "Password123!";

const demoUsers = [
  { name: "Revanth", email: "revanthgopal@gmail.com", role: "organizer" },
  { name: "Jordan Judge", email: "judge@hackhub.ai", role: "judge" },
  { name: "Syed Asif", email: "syedmunnu1418@gmail.com", role: "admin" },
  // Sample students — enough for AI team formation to form 2-3 teams.
  { name: "Priya Sharma", email: "priya@hackhub.ai", role: "student", skills: ["React", "Node.js"], interests: ["Web Development"], preferredDomain: "Web", experienceLevel: "advanced" },
  { name: "Liam Chen", email: "liam@hackhub.ai", role: "student", skills: ["Python", "TensorFlow"], interests: ["Machine Learning"], preferredDomain: "AI/ML", experienceLevel: "intermediate" },
  { name: "Noah Patel", email: "noah@hackhub.ai", role: "student", skills: ["Figma", "CSS"], interests: ["Design"], preferredDomain: "Web", experienceLevel: "beginner" },
  { name: "Emma Wilson", email: "emma@hackhub.ai", role: "student", skills: ["Solidity", "React"], interests: ["Blockchain"], preferredDomain: "Blockchain", experienceLevel: "advanced" },
  { name: "Oliver Kim", email: "oliver@hackhub.ai", role: "student", skills: ["Java", "Spring"], interests: ["Backend"], preferredDomain: "Web", experienceLevel: "intermediate" },
  { name: "Sophia Garcia", email: "sophia@hackhub.ai", role: "student", skills: ["Swift", "iOS"], interests: ["Mobile"], preferredDomain: "Mobile", experienceLevel: "beginner" },
];

async function seed() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(`Connected: ${mongoose.connection.host}`);

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(DEMO_PASSWORD, salt);

    for (const u of demoUsers) {
      const existing = await User.findOne({ email: u.email });
      if (existing) {
        console.log(`SKIP  ${u.role.padEnd(9)} ${u.email} (already exists)`);
        continue;
      }
      await User.create({ ...u, password: hashedPassword });
      console.log(`CREATE ${u.role.padEnd(9)} ${u.email}`);
    }

    console.log("\nAll demo accounts use the password:", DEMO_PASSWORD);

    // Seed 100 Problem Statement Library Presets
    console.log("\n--- Seeding Problem Statement Library (100 Curated Presets) ---");
    const { seedProblemLibrary } = require("./scripts/seedProblemLibrary");
    await seedProblemLibrary({ quiet: false });

    console.log("Done.");
  } catch (err) {
    console.error("Seed failed:", err.message);
  } finally {
    await mongoose.disconnect();
  }
}

seed();
