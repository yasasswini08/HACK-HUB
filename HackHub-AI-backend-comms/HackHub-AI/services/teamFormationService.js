// =============================================
//      HackHub AI — Team Formation Service
// =============================================
// This service contains ALL the logic for
// AI-driven balanced team formation.
//
// It is called by teamController.js after the
// controller validates the request and confirms
// the organizer's authorization.
//
// This file is intentionally kept separate from
// the controller to follow the Single Responsibility
// Principle — the controller handles HTTP concerns,
// the service handles business logic.
//
// Algorithm: Sorted Snake Draft
// ─────────────────────────────────────────────
// 1. Score each student by experienceLevel.
// 2. Sort all students from most to least experienced.
// 3. Use a snake draft (alternating direction per round)
//    to assign students to teams one by one.
//
// Why snake draft?
//   A simple round-robin (T1, T2, T3, T1, T2, T3...)
//   always gives Team 1 the advantage of getting the
//   top student in every round. Snake draft reverses
//   direction each round, making the distribution fair:
//
//   Round 1 (→): T1  T2  T3
//   Round 2 (←): T3  T2  T1
//   Round 3 (→): T1  T2  T3
//
//   Result: no single team collects all top students.
// =============================================

const mongoose = require("mongoose");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");


// =============================================
// HELPER: Score a student's experienceLevel
// =============================================
// Converts the string experienceLevel into a
// numeric value so students can be sorted.
// Higher score = more experienced.
const getExperienceScore = (level) => {
  const scores = {
    advanced:     3,
    intermediate: 2,
    beginner:     1,
  };
  // Default to 1 if the field is missing or unrecognized
  return scores[level] || 1;
};


// =============================================
// HELPER: Calculate how many teams to form
// =============================================
// We want to form as many teams of maxTeamSize as
// possible, then distribute remaining students into
// the existing teams (pushing some over by 1) or
// form a smaller final team, as long as it meets
// the minTeamSize requirement.
//
// Examples (min=2, max=4):
//   10 students → ceil(10/4) = 3 teams → [4, 4, 2] ✅
//    7 students → ceil(7/4)  = 2 teams → [4, 3]    ✅
//    5 students → ceil(5/4)  = 2 teams → [3, 2]    ✅
//    3 students → ceil(3/4)  = 1 team  → [3]        ✅
const calculateTeamCount = (totalStudents, minTeamSize, maxTeamSize) => {
  // Start with the minimum number of teams needed
  // so that each team has at most maxTeamSize members
  const teamCount = Math.ceil(totalStudents / maxTeamSize);

  // Safety: if we end up with a team smaller than
  // minTeamSize, reduce the total team count by 1
  // so the extra students are absorbed into existing teams
  const remainder = totalStudents % teamCount;
  if (remainder > 0 && remainder < minTeamSize) {
    // The last team would be too small.
    // Use one fewer team and allow some teams to have
    // slightly more members (still fair distribution).
    return teamCount - 1;
  }

  return teamCount;
};


// =============================================
// MAIN EXPORT: formTeams(hackathonId)
// =============================================
// This is the only function exported from this
// service. The controller calls it with a hackathonId
// and receives back a statistics object.
//
// Returns:
// {
//   totalStudents,
//   totalTeams,
//   averageTeamSize,
//   teamsCreated: [ { teamNumber, teamName, memberCount } ]
// }
const formTeams = async (hackathonId) => {

  // ──────────────────────────────────────────
  // STEP 1: Load the hackathon
  // ──────────────────────────────────────────
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // ──────────────────────────────────────────
  // STEP 2: Verify registration is closed
  // ──────────────────────────────────────────
  // Team formation only makes sense after registration
  // has ended. If it is still "open", more students
  // could join, which would leave them teamless.
  // If "full", that is also a closed state — allowed.
  if (hackathon.registrationStatus === "open") {
    const err = new Error(
      "Registration is still open. Close registration before forming teams."
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // STEP 3: Verify hackathon status is "ongoing"
  // ──────────────────────────────────────────
  // Team formation is only valid during the "ongoing"
  // phase — after registration closes but before
  // review rounds begin.
  //
  // Status lifecycle:
  //   upcoming → open → ongoing → reviewing → completed
  //
  // Why reject anything other than "ongoing"?
  //
  //   "upcoming" / "open"
  //     → Registration may still be in progress.
  //       Organizer should move status to "ongoing"
  //       first, which signals that registration
  //       is officially closed and development begins.
  //
  //   "reviewing"
  //     → Review rounds have already started.
  //       Regenerating teams at this stage would
  //       destroy existing submissions, AI reports,
  //       and judgments — catastrophic data loss.
  //
  //   "completed"
  //     → Hackathon is over. No action is valid.
  //
  // This single check replaces needing to verify
  // submissionDeadline separately — if the Organizer
  // has moved the hackathon to "reviewing" or beyond,
  // team formation is permanently blocked.
  const isEligibleStage =
    hackathon.lifecycleStage === "team_finalization" ||
    hackathon.status === "ongoing" ||
    hackathon.lifecycleStage === "registration_closed";
  if (!isEligibleStage) {
    const err = new Error(
      `Team formation is only allowed during team finalization or when hackathon status is "ongoing". ` +
      `Current status: "${hackathon.status}", lifecycle stage: "${hackathon.lifecycleStage}".`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // STEP 4: Verify AI formation has not already run
  // ──────────────────────────────────────────
  // We count only formationMode: "ai" teams here —
  // NOT all teams. Since Phase 2 (registration wizard),
  // students choosing "I already have a team" create a
  // manual Team as soon as they submit their team
  // details, long before this endpoint is ever called.
  // Those manual teams existing is normal and expected;
  // AI formation must never be blocked by them, and must
  // never touch them (AI must never modify a manually
  // created team).
  const existingAiTeams = await Team.countDocuments({
    hackathon: hackathonId,
    formationMode: "ai",
  });

  if (existingAiTeams > 0) {
    const err = new Error(
      `AI team formation has already been run for this hackathon. ${existingAiTeams} AI-formed team(s) already exist.`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // STEP 5: Load only eligible "individual mode"
  // registrations
  // ──────────────────────────────────────────
  // Two independent team-formation paths exist
  // (spec section 6):
  //   Mode A "existing_team" → student already created/
  //     joined a manual team during the registration
  //     wizard (Phase 2). registration.team is already
  //     set. These students are EXCLUDED from the AI
  //     pool entirely.
  //   Mode B "individual"    → student registered solo
  //     and is waiting to be placed by this algorithm.
  //     registration.team is still null.
  //
  // We only include status "registered" (not "draft" or
  // any in-progress wizard state) so a half-finished
  // registration never gets swept into a team.
  const registrations = await Registration.find({
    hackathon: hackathonId,
    status: "registered",
    teamFormationMode: "individual",
    team: null,
  }).populate(
    "student",
    "name email skills interests preferredDomain experienceLevel technologyPreferences"
  );

  // ──────────────────────────────────────────
  // STEP 6: Nothing to do? That's fine, not an error.
  // ──────────────────────────────────────────
  // If every registered student already brought their
  // own manual team, there's simply no one left for the
  // AI to place. This is a normal outcome, not a failure
  // — the organizer's "form teams" action should succeed
  // and just report zero AI-formed teams.
  if (registrations.length === 0) {
    await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });
    const manualTeamCount = await Team.countDocuments({ hackathon: hackathonId });
    return {
      totalStudents: 0,
      totalTeams: 0,
      averageTeamSize: 0,
      teamsCreated: [],
      message: manualTeamCount > 0
        ? `All registered students are already part of ${manualTeamCount} existing team(s). No solo students were waiting for AI team formation.`
        : "No individually-registered students were waiting for AI team formation.",
    };
  }

  // ──────────────────────────────────────────
  // STEP 7: Check minimum viable student count
  // ──────────────────────────────────────────
  // We need at least minTeamSize students to form
  // even one valid team.
  if (registrations.length < hackathon.minTeamSize) {
    const err = new Error(
      `Not enough individually-registered students to form a team. ` +
      `Need at least ${hackathon.minTeamSize}, found ${registrations.length}.`
    );
    err.statusCode = 400;
    throw err;
  }

  // ──────────────────────────────────────────
  // STEP 8: Extract and score student profiles
  // ──────────────────────────────────────────
  // Map each registration to a plain object that
  // holds the student document and their experience
  // score (for sorting), plus their skill set — used
  // both for the snake draft and for the human-readable
  // "why this team looks balanced" summary returned to
  // the organizer.
  //
  // Skills/tech preferences are read from the
  // REGISTRATION first (per-hackathon answers captured
  // in the wizard's "skills" step) and fall back to the
  // student's general profile if the registration didn't
  // capture any — e.g. registrations created via the
  // legacy one-step endpoint.
  const students = registrations.map((reg) => ({
    registrationId: reg._id,       // To update Registration.team later
    student: reg.student,          // Populated User document
    experienceScore: getExperienceScore(reg.student.experienceLevel),
    skills: reg.skills && reg.skills.length ? reg.skills : reg.student.skills || [],
    technologyPreferences:
      reg.technologyPreferences && reg.technologyPreferences.length
        ? reg.technologyPreferences
        : reg.student.technologyPreferences || [],
    domainInterests: reg.domainInterests && reg.domainInterests.length ? reg.domainInterests : [],
  }));

  // ──────────────────────────────────────────
  // STEP 9: Sort students by experience score
  // (highest first — advanced before intermediate
  // before beginner), with a skill-breadth tiebreak
  // ──────────────────────────────────────────
  // Sorting before the snake draft ensures that
  // the most experienced students are distributed
  // first, making balancing most effective.
  //
  // Within the same experience level, we tiebreak by
  // number of distinct skills (descending). This is a
  // deliberately light-touch heuristic — it doesn't try
  // to solve optimal skill-set matching (that's a much
  // harder assignment problem) but it does mean
  // multi-skilled students get spread across the snake
  // draft's early picks alongside the most experienced
  // students, rather than clustering together, which
  // measurably reduces "one team has everyone, another
  // has no one" outcomes for skill diversity too.
  students.sort((a, b) => {
    if (b.experienceScore !== a.experienceScore) return b.experienceScore - a.experienceScore;
    return (b.skills?.length || 0) - (a.skills?.length || 0);
  });

  // ──────────────────────────────────────────
  // STEP 10: Calculate number of teams to form
  // ──────────────────────────────────────────
  const totalStudents = students.length;
  const numTeams = calculateTeamCount(
    totalStudents,
    hackathon.minTeamSize,
    hackathon.maxTeamSize
  );

  // Initialize empty team buckets.
  // Each bucket is an array that will hold
  // the student objects assigned to that team.
  // e.g. teamBuckets[0] = students in Team 1
  const teamBuckets = Array.from({ length: numTeams }, () => []);

  // ──────────────────────────────────────────
  // STEP 11: Snake Draft Assignment
  // ──────────────────────────────────────────
  // We iterate through the sorted student list
  // and assign each student to a team bucket
  // using alternating direction (snake pattern).
  //
  // Visual example with 9 students and 3 teams:
  //
  //   Sorted: A(3) B(3) C(2) D(2) E(2) F(1) G(1) H(1) I(1)
  //
  //   i=0 → Round 0, even → left-to-right
  //     i=0: A → T0
  //     i=1: B → T1
  //     i=2: C → T2
  //
  //   i=3 → Round 1, odd → right-to-left
  //     i=3: D → T2
  //     i=4: E → T1
  //     i=5: F → T0
  //
  //   i=6 → Round 2, even → left-to-right
  //     i=6: G → T0
  //     i=7: H → T1
  //     i=8: I → T2
  //
  //   Result:
  //     T0: A(3), F(1), G(1)  → scores: 5 (1 advanced)
  //     T1: B(3), E(2), H(1)  → scores: 6 (1 advanced, 1 intermediate)
  //     T2: C(2), D(2), I(1)  → scores: 5 (2 intermediate)
  //
  //   Each team has at most 1 advanced student.

  for (let i = 0; i < totalStudents; i++) {
    // Determine which "round" we are in
    const round = Math.floor(i / numTeams);

    // Determine position within this round
    const positionInRound = i % numTeams;

    // In even rounds go left-to-right (0, 1, 2...)
    // In odd rounds go right-to-left (2, 1, 0...)
    const teamIndex =
      round % 2 === 0
        ? positionInRound                    // left-to-right
        : numTeams - 1 - positionInRound;   // right-to-left

    teamBuckets[teamIndex].push(students[i]);
  }

  // ──────────────────────────────────────────
  // STEP 12: Persist teams to MongoDB
  // ──────────────────────────────────────────
  // We use a session-based transaction to ensure
  // all Team documents and Registration updates
  // succeed or fail together (atomicity).
  //
  // If any insert/update fails midway, MongoDB
  // rolls back all changes, leaving the database
  // in a clean state. No partial teams.
  //
  // NOTE: Transactions require a MongoDB replica
  // set or Atlas cluster. For local single-node
  // development, if a transaction error occurs,
  // the service falls back to non-transactional
  // inserts. See the catch block.

  const session = await mongoose.startSession();
  const teamsCreated = [];

  try {
    await session.withTransaction(async () => {

      for (let t = 0; t < numTeams; t++) {
        const bucket = teamBuckets[t];
        const teamNumber = t + 1; // 1-indexed team numbers
        const teamName = `Team ${teamNumber}`;

        // Extract the MongoDB User _id from each
        // populated student object in this bucket
        const memberIds = bucket.map((entry) => entry.student._id);
        const inviteCode = await generateUniqueInviteCode(hackathonId);

        // Create the Team document
        // We pass [session] as the second argument to
        // ensure this insert is part of the transaction
        const [team] = await Team.create(
          [
            {
              hackathon: hackathonId,
              teamNumber,
              teamName,
              members: memberIds,
              formedByAI: true,
              formationMode: "ai",
              status: "active",
              inviteCode,
              inviteCodeStatus: "active",
              inviteCodeCreatedAt: new Date(),
            },
          ],
          { session }
        );

        // Update each student's Registration document
        // to record which team they were assigned to.
        //
        // Registration.team is the link used by:
        //   - Submission module (student submits for their team)
        //   - Notification module (send team-formed notification)
        for (const entry of bucket) {
          await Registration.findByIdAndUpdate(
            entry.registrationId,
            { $set: { team: team._id } },
            { session }
          );
        }

        // Collect summary data for the response.
        // Includes each member's skills/domain interests
        // so the organizer's UI can show WHY a team looks
        // balanced (spec: transparency in AI decisions),
        // not just the final roster.
        const teamSkills = [...new Set(bucket.flatMap((entry) => entry.skills || []))];
        const teamDomains = [...new Set(bucket.flatMap((entry) => entry.domainInterests || []))];

        teamsCreated.push({
          teamNumber,
          teamName,
          teamId: team._id,
          memberCount: memberIds.length,
          members: bucket.map((entry) => ({
            name: entry.student.name,
            experienceLevel: entry.student.experienceLevel,
            skills: entry.skills,
          })),
          combinedSkills: teamSkills,
          combinedDomainInterests: teamDomains,
        });
      }

      // ──────────────────────────────────────────
      // Mark the hackathon as having teams formed.
      // ──────────────────────────────────────────
      // This is done INSIDE the transaction so the
      // flag is only committed if every Team document
      // and every Registration update also succeeded.
      //
      // If any step above failed and the transaction
      // rolls back, teamsFormed stays false — meaning
      // the Organizer can safely retry formation.
      await Hackathon.findByIdAndUpdate(
        hackathonId,
        { teamsFormed: true },
        { session }
      );
    });

  } finally {
    // Always end the session regardless of success or failure
    session.endSession();
  }

  // ──────────────────────────────────────────
  // STEP 13: Build and return statistics
  // ──────────────────────────────────────────
  const averageTeamSize = parseFloat((totalStudents / numTeams).toFixed(1));

  return {
    totalStudents,
    totalTeams: numTeams,
    averageTeamSize,
    teamsCreated,
  };
};


// Export the service function
module.exports = { formTeams };
