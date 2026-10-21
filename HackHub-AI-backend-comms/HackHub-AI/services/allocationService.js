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

const fail = (message, statusCode = 400, code = null) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
};

// Stages where team finalization should be treated as complete
const FINALIZED_LIFECYCLE_STAGES = [
  "team_finalization",
  "hackathon_active",
  "problem_allocation",
  "evaluation",
  "results",
  "completed",
];

// Helper to reconcile team finalization and hackathon.teamsFormed
const reconcileTeamFinalization = async (hackathon) => {
  if (FINALIZED_LIFECYCLE_STAGES.includes(hackathon.lifecycleStage) || hackathon.teamsFormed) {
    const unreconciledFilter = {
      hackathon: hackathon._id,
      status: { $nin: ["eliminated", "disqualified"] },
      $or: [{ status: { $ne: "active" } }, { isFinalized: { $ne: true } }],
    };

    const unreconciledCount = await Team.countDocuments(unreconciledFilter);
    if (unreconciledCount > 0) {
      await Team.updateMany(unreconciledFilter, {
        $set: {
          status: "active",
          isFinalized: true,
          finalizedAt: new Date(),
        },
      });
    }

    if (!hackathon.teamsFormed) {
      hackathon.teamsFormed = true;
      await Hackathon.findByIdAndUpdate(hackathon._id, { teamsFormed: true });
    }
  }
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

  // 1. Auto-reconcile team finalization state if lifecycle stage indicates
  // team finalization has occurred or is in progress
  await reconcileTeamFinalization(hackathon);

  // 2. Fetch all participating teams (excluding eliminated/disqualified)
  const participatingTeams = await Team.find({
    hackathon: hackathonId,
    status: { $nin: ["eliminated", "disqualified"] },
  }).populate("members", "name email skills interests preferredDomain");

  // If no participating teams exist, determine specific blocker
  if (participatingTeams.length === 0) {
    const totalTeams = await Team.countDocuments({ hackathon: hackathonId });
    if (totalTeams === 0) {
      throw fail(
        "No teams have been formed for this hackathon yet. Teams must be formed and finalized before allocating problem statements.",
        400,
        "NO_TEAMS_FOUND"
      );
    }
    const allTeams = await Team.find({ hackathon: hackathonId }, "teamName status isFinalized");
    const statuses = allTeams.map((t) => `${t.teamName || "Team"}: status="${t.status}"`).join(", ");
    throw fail(
      `No active eligible teams found for allocation. Current team statuses: ${statuses}. Form or activate teams first.`,
      400,
      "NO_ELIGIBLE_TEAMS"
    );
  }

  // 3. Check for active problem statements in Problem Statement Bank
  const problems = await ProblemStatement.find({ hackathons: hackathonId, status: "active" });
  if (problems.length === 0) {
    throw fail(
      "No active problem statements are associated with this hackathon. Please activate or add problem statements in the Problem Statement Bank before generating an allocation.",
      400,
      "NO_ACTIVE_PROBLEMS"
    );
  }

  // 4. Partition teams into alreadyAssigned and unassigned
  const alreadyAssigned = participatingTeams.filter((t) => t.assignedProblem != null);
  const unassignedTeams = participatingTeams.filter((t) => !t.assignedProblem);

  // 5. If ALL eligible teams already have problem statements assigned
  if (unassignedTeams.length === 0) {
    let existingAlloc = await ProblemAllocation.findOne({
      hackathon: hackathonId,
      status: { $in: ["confirmed", "preview"] },
    })
      .sort({ updatedAt: -1 })
      .populate("entries.team", "teamName teamNumber members")
      .populate("entries.problem", "title code domain difficulty");

    if (!existingAlloc) {
      // Synthesize a confirmed allocation document so it is persisted
      const entries = alreadyAssigned.map((team) => ({
        team: team._id,
        problem: team.assignedProblem,
        matchReasons: ["Existing problem assignment"],
        conflict: false,
        conflictReason: "",
      }));

      existingAlloc = await ProblemAllocation.create({
        hackathon: hackathonId,
        strategy,
        entries,
        status: "confirmed",
        generatedBy: organizerId,
        confirmedBy: organizerId,
        confirmedAt: new Date(),
      });

      existingAlloc = await ProblemAllocation.findById(existingAlloc._id)
        .populate("entries.team", "teamName teamNumber members")
        .populate("entries.problem", "title code domain difficulty");
    }

    if (hackathon.problemAllocationStatus !== "confirmed") {
      hackathon.problemAllocationStatus = "confirmed";
      await Hackathon.findByIdAndUpdate(hackathonId, { problemAllocationStatus: "confirmed" });
    }

    return {
      allocation: existingAlloc,
      unassignedCount: 0,
      allAssigned: true,
      message: "All eligible teams already have problem statements assigned. No additional assignments are needed.",
    };
  }

  // 6. Calculate remaining capacity per problem taking into account alreadyAssigned teams
  const assignedCounts = new Map();
  for (const t of alreadyAssigned) {
    const pId = t.assignedProblem.toString();
    assignedCounts.set(pId, (assignedCounts.get(pId) || 0) + 1);
  }

  const remainingCapacity = new Map(
    problems.map((p) => {
      const pId = p._id.toString();
      if (p.capacity === null || p.capacity === undefined) {
        return [pId, null];
      }
      const used = assignedCounts.get(pId) || 0;
      return [pId, Math.max(0, p.capacity - used)];
    })
  );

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

  // Preserve existing assignments in preview entries so the complete allocation roster is visible
  for (const t of alreadyAssigned) {
    entries.push({
      team: t._id,
      problem: t.assignedProblem,
      matchReasons: ["Existing assigned problem (preserved)"],
      conflict: false,
      conflictReason: "",
    });
  }

  // 7. Match unassigned teams
  if (strategy === "random") {
    const shuffledProblems = shuffle(problems);
    let pIdx = 0;
    for (const team of shuffle(unassignedTeams)) {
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
      entries.push({
        team: team._id,
        problem: problem._id,
        matchReasons: ["Randomly assigned"],
        conflict: false,
        conflictReason: "",
      });
    }
  } else {
    for (const team of unassignedTeams) {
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

  const validEntries = entries.filter((e) => e.problem !== null);
  const unassignedCount = entries.filter((e) => e.problem === null).length;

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

  return { allocation: populated, unassignedCount, allAssigned: false };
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
    if (entry.problem) {
      await Team.findByIdAndUpdate(entry.team, {
        assignedProblem: entry.problem,
        isFinalized: true,
        status: "active",
      });
    }
  }

  hackathon.problemAllocationStatus = "confirmed";
  hackathon.teamsFormed = true;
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
    .sort({ updatedAt: -1 })
    .populate("entries.team", "teamName teamNumber")
    .populate("entries.problem", "title code domain difficulty");
  if (confirmed) return confirmed;

  const preview = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" })
    .sort({ createdAt: -1 })
    .populate("entries.team", "teamName teamNumber")
    .populate("entries.problem", "title code domain difficulty");
  if (preview) return preview;

  // Synthesize allocation if teams already have assignedProblem
  const assignedTeams = await Team.find({
    hackathon: hackathonId,
    assignedProblem: { $ne: null },
    status: { $nin: ["eliminated", "disqualified"] },
  })
    .populate("assignedProblem", "title code domain difficulty")
    .populate("members", "name email");

  if (assignedTeams.length > 0) {
    return {
      _id: "active-assigned",
      hackathon: hackathonId,
      status: "confirmed",
      strategy: "assigned",
      entries: assignedTeams.map((t) => ({
        _id: t._id,
        team: { _id: t._id, teamName: t.teamName, teamNumber: t.teamNumber },
        problem: t.assignedProblem,
        matchReasons: ["Assigned problem statement"],
        conflict: false,
        conflictReason: "",
      })),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  return null;
};

module.exports = { generatePreview, confirmAllocation, getActiveAllocation };
