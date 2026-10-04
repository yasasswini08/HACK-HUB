// =============================================
//      HackHub AI — Problem Allocation Service
// =============================================
// Matches finalized teams to problems from the bank
// (spec section 13: "Dynamic Problem Allocation").
//
// Golden rule: NEVER allocate silently. Every run
// produces a "preview" ProblemAllocation document that
// the organizer must explicitly confirm before any
// Team.assignedProblem is actually set.
//
// Strategies:
//   random           → shuffled round-robin, respecting
//                       problem capacity
//   skill_based       → match team's combined member
//                       skills against problem.requiredSkills
//   preference_based  → match team's combined domain
//                       interests against problem.domain
//   ai_powered         → weighted combination of both,
//                       used as the default
// =============================================

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");
const { notifyMany } = require("./notificationService");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// Fisher–Yates shuffle (used by the "random" strategy)
// ---------------------------------------------
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ---------------------------------------------
// Build a team's combined profile from its members'
// User documents. This is the single, consistent source
// of skill/domain data for matching — it works
// identically for AI-formed teams and manually-created
// teams, regardless of whether every member individually
// went through the registration wizard's skills step.
// ---------------------------------------------
const buildTeamProfile = (team) => {
  const skills = new Set();
  const domains = new Set();
  for (const member of team.members) {
    (member.skills || []).forEach((s) => skills.add(s.toLowerCase()));
    if (member.preferredDomain) domains.add(member.preferredDomain.toLowerCase());
    (member.interests || []).forEach((i) => domains.add(i.toLowerCase()));
  }
  return { skills, domains };
};

// ---------------------------------------------
// Score how well a problem fits a team's profile.
// Returns { score, reasons }.
// ---------------------------------------------
const scoreMatch = (teamProfile, problem, mode) => {
  const reasons = [];
  let score = 0;

  const problemSkills = (problem.requiredSkills || []).map((s) => s.toLowerCase());
  const skillOverlap = problemSkills.filter((s) => teamProfile.skills.has(s));

  const problemDomain = (problem.domain || "").toLowerCase();
  const domainMatch = problemDomain && teamProfile.domains.has(problemDomain);

  if (mode !== "preference_based" && skillOverlap.length > 0) {
    score += skillOverlap.length * 2;
    reasons.push(`Skill match: ${skillOverlap.join(", ")}`);
  }
  if (mode !== "skill_based" && domainMatch) {
    score += 3;
    reasons.push(`Domain interest match: ${problem.domain}`);
  }

  return { score, reasons };
};

// ---------------------------------------------
// generatePreview
// ---------------------------------------------
const generatePreview = async (hackathonId, organizerId, strategyOverride) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only allocate problems for hackathons you own.", 403);
  }

  const strategy = strategyOverride || hackathon.problemAllocationStrategy || "ai_powered";
  if (!["random", "skill_based", "preference_based", "ai_powered"].includes(strategy)) {
    throw fail("Invalid allocation strategy", 400);
  }

  // Only teams that are finalized and don't already have
  // a problem assigned are eligible. Teams with status
  // "forming" haven't been through the organizer's team
  // finalization step yet and are deliberately excluded —
  // allocating a problem to an incomplete team would be
  // premature.
  const teams = await Team.find({ hackathon: hackathonId, status: "active", assignedProblem: null }).populate(
    "members",
    "name email skills interests preferredDomain"
  );

  if (teams.length === 0) {
    throw fail("No finalized teams without a problem assignment were found. Form/finalize teams first.", 400);
  }

  const problems = await ProblemStatement.find({ hackathons: hackathonId, status: "active" });
  if (problems.length === 0) {
    throw fail("No active problems are associated with this hackathon. Add problems to the bank first.", 400);
  }

  // Track remaining capacity per problem (null = unlimited).
  const remainingCapacity = new Map(problems.map((p) => [p._id.toString(), p.capacity]));
  const useCapacity = (problemId) => {
    const remaining = remainingCapacity.get(problemId);
    if (remaining === null || remaining === undefined) return true; // unlimited
    if (remaining <= 0) return false;
    remainingCapacity.set(problemId, remaining - 1);
    return true;
  };
  const hasCapacity = (problemId) => {
    const remaining = remainingCapacity.get(problemId);
    return remaining === null || remaining === undefined || remaining > 0;
  };

  const entries = [];

  if (strategy === "random") {
    const shuffledProblems = shuffle(problems);
    let pIdx = 0;
    for (const team of shuffle(teams)) {
      // Find the next problem (cycling) that still has capacity.
      let attempts = 0;
      while (
        attempts < shuffledProblems.length &&
        !hasCapacity(shuffledProblems[pIdx % shuffledProblems.length]._id.toString())
      ) {
        pIdx++;
        attempts++;
      }
      if (attempts >= shuffledProblems.length) {
        entries.push({
          team: team._id,
          problem: null,
          matchReasons: [],
          conflict: true,
          conflictReason: "No problem with remaining capacity",
        });
        continue;
      }
      const problem = shuffledProblems[pIdx % shuffledProblems.length];
      pIdx++;
      useCapacity(problem._id.toString());
      entries.push({ team: team._id, problem: problem._id, matchReasons: ["Randomly assigned"], conflict: false });
    }
  } else {
    // skill_based / preference_based / ai_powered all use
    // the same greedy best-match algorithm, differing only
    // in how scoreMatch() weighs skills vs domain.
    for (const team of teams) {
      const profile = buildTeamProfile(team);
      const ranked = problems
        .filter((p) => hasCapacity(p._id.toString()))
        .map((p) => ({ problem: p, ...scoreMatch(profile, p, strategy) }))
        .sort((a, b) => b.score - a.score);

      if (ranked.length === 0) {
        entries.push({
          team: team._id,
          problem: null,
          matchReasons: [],
          conflict: true,
          conflictReason: "No problem with remaining capacity",
        });
        continue;
      }

      const best = ranked[0];
      useCapacity(best.problem._id.toString());

      const conflict = best.score === 0;
      entries.push({
        team: team._id,
        problem: best.problem._id,
        matchReasons: conflict
          ? ["No skill or domain overlap found — assigned to balance remaining capacity"]
          : best.reasons,
        conflict,
        conflictReason: conflict ? "No skill or domain overlap found for this team" : "",
      });
    }
  }

  // Entries with problem: null (ran out of capacity
  // entirely) are dropped from the persisted allocation —
  // they're surfaced to the organizer via the conflict
  // count in the response instead, since a null problem
  // ref isn't valid against the schema.
  const validEntries = entries.filter((e) => e.problem !== null);
  const unassignedCount = entries.length - validEntries.length;

  const allocation = await ProblemAllocation.create({
    hackathon: hackathonId,
    strategy,
    entries: validEntries,
    status: "preview",
    generatedBy: organizerId,
  });

  hackathon.problemAllocationStatus = "previewed";
  await hackathon.save();

  const populated = await ProblemAllocation.findById(allocation._id)
    .populate("entries.team", "teamName teamNumber members")
    .populate("entries.problem", "title code domain difficulty");

  return { allocation: populated, unassignedCount };
};

// ---------------------------------------------
// confirmAllocation
// ---------------------------------------------
const confirmAllocation = async (hackathonId, organizerId, allocationId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only confirm allocations for hackathons you own.", 403);
  }

  const allocation = await ProblemAllocation.findById(allocationId);
  if (!allocation || allocation.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Allocation not found for this hackathon", 404);
  }
  if (allocation.status !== "preview") {
    throw fail(`Cannot confirm an allocation in "${allocation.status}" status`, 400);
  }

  // Supersede any previously confirmed allocation for this
  // hackathon — only one confirmed allocation is ever active.
  await ProblemAllocation.updateMany(
    { hackathon: hackathonId, status: "confirmed" },
    { $set: { status: "superseded" } }
  );

  allocation.status = "confirmed";
  allocation.confirmedBy = organizerId;
  allocation.confirmedAt = new Date();
  await allocation.save();

  for (const entry of allocation.entries) {
    await Team.findByIdAndUpdate(entry.team, { assignedProblem: entry.problem });
  }

  hackathon.problemAllocationStatus = "confirmed";
  await hackathon.save();

  // Notify every member of every allocated team.
  const teams = await Team.find({ _id: { $in: allocation.entries.map((e) => e.team) } }).populate("members", "_id");
  const problemsById = new Map();
  const populatedProblems = await ProblemStatement.find({ _id: { $in: allocation.entries.map((e) => e.problem) } });
  populatedProblems.forEach((p) => problemsById.set(p._id.toString(), p));

  for (const team of teams) {
    const entry = allocation.entries.find((e) => e.team.toString() === team._id.toString());
    const problem = entry ? problemsById.get(entry.problem.toString()) : null;
    await notifyMany(team.members.map((m) => m._id), {
      hackathon: hackathonId,
      type: "problem_allocation",
      title: "Your team's problem statement is ready",
      body: problem ? `Your team has been assigned: ${problem.title}` : "Your team's problem statement has been assigned.",
    });
  }

  const populated = await ProblemAllocation.findById(allocation._id)
    .populate("entries.team", "teamName teamNumber")
    .populate("entries.problem", "title code domain difficulty");

  return populated;
};

// ---------------------------------------------
// getActiveAllocation — latest preview or the
// confirmed allocation, for the organizer's UI
// ---------------------------------------------
const getActiveAllocation = async (hackathonId) => {
  const confirmed = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "confirmed" })
    .populate("entries.team", "teamName teamNumber")
    .populate("entries.problem", "title code domain difficulty");
  if (confirmed) return confirmed;

  return ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" })
    .sort({ createdAt: -1 })
    .populate("entries.team", "teamName teamNumber")
    .populate("entries.problem", "title code domain difficulty");
};

module.exports = { generatePreview, confirmAllocation, getActiveAllocation };
