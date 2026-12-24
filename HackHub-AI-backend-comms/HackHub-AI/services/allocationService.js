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
const { computeRegistrationStatus } = require("../utils/registrationTiming");

const fail = (message, statusCode = 400, code = null, errorCode = null) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  if (errorCode) err.errorCode = errorCode;
  return err;
};

// Per-hackathon in-process mutex to prevent concurrent/duplicate allocation runs
const activeAllocationLocks = new Map();

async function withHackathonAllocationLock(hackathonId, fn) {
  const key = String(hackathonId);
  const previous = activeAllocationLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.catch(() => {}).then(() => current);
  activeAllocationLocks.set(key, chained);

  try {
    await previous.catch(() => {});
    return await fn();
  } finally {
    release();
    if (activeAllocationLocks.get(key) === chained) {
      activeAllocationLocks.delete(key);
    }
  }
}

const assertProblemAllocationStage = (hackathon) => {
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.lifecycleStage !== "problem_allocation") {
    throw fail(
      `Problem allocation can only be performed during the 'problem_allocation' lifecycle stage. Current stage: '${hackathon.lifecycleStage}'.`,
      400,
      "LIFECYCLE_STAGE_INACTIVE",
      "PROBLEM_ALLOCATION_STAGE_NOT_ACTIVE"
    );
  }
};

const assertTeamFinalizationPrerequisites = (hackathon, participatingTeams = []) => {
  const liveReg = computeRegistrationStatus(hackathon, new Date());
  if (["open", "scheduled"].includes(liveReg) && hackathon.registrationOverride !== "closed_early") {
    throw fail(
      "Registration must be closed before allocating problem statements.",
      400,
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET",
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET"
    );
  }

  const unfinalizedTeams = (participatingTeams || []).filter(
    (t) => !t.isFinalized || t.status === "forming"
  );
  if (unfinalizedTeams.length > 0) {
    throw fail(
      `${unfinalizedTeams.length} eligible team(s) are not yet finalized. Complete Team Formation & Finalisation prerequisites before Problem Allocation.`,
      400,
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET",
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET"
    );
  }

  if (!hackathon.teamsFormed) {
    throw fail(
      "Team Formation & Finalisation prerequisites are not complete. Finalize teams before running Problem Allocation.",
      400,
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET",
      "TEAM_FINALIZATION_PREREQUISITES_NOT_MET"
    );
  }
};

const FINALIZED_LIFECYCLE_STAGES = [
  "hackathon_active",
  "problem_allocation",
  "evaluation",
  "results",
  "completed",
];

// Helper to reconcile team finalization and hackathon.teamsFormed for post-finalization stages
const reconcileTeamFinalization = async (hackathon) => {
  if (FINALIZED_LIFECYCLE_STAGES.includes(hackathon.lifecycleStage)) {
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
  return withHackathonAllocationLock(hackathonId, async () => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only allocate problems for hackathons you own.", 403);
  }

  // Server-side lifecycle enforcement
  assertProblemAllocationStage(hackathon);

  const strategy = strategyOverride || hackathon.problemAllocationStrategy || "ai_powered";
  if (!["random", "skill_based", "preference_based", "ai_powered"].includes(strategy)) {
    throw fail("Invalid allocation strategy", 400);
  }

  // 1. Fetch all participating teams (excluding eliminated/disqualified)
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

  // 2. Strictly enforce Team Formation & Finalisation prerequisites
  assertTeamFinalizationPrerequisites(hackathon, participatingTeams);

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
  // Non-persisting preview: DO NOT create a confirmed allocation or mutate hackathon status!
  if (unassignedTeams.length === 0) {
    let existingAlloc = await ProblemAllocation.findOne({
      hackathon: hackathonId,
      status: "confirmed",
    })
      .sort({ updatedAt: -1 })
      .populate("entries.team", "teamName teamNumber members")
      .populate("entries.problem", "title code domain difficulty");

    if (!existingAlloc) {
      // Synthesize non-persisting allocation view from team records
      const assignedProbIds = alreadyAssigned.map((t) => t.assignedProblem).filter(Boolean);
      const populatedProbs = await ProblemStatement.find({ _id: { $in: assignedProbIds } });
      const probMap = new Map(populatedProbs.map((p) => [p._id.toString(), p]));

      existingAlloc = {
        _id: `confirmed-${hackathonId}`,
        hackathon: hackathonId,
        strategy,
        entries: alreadyAssigned.map((team) => ({
          team: {
            _id: team._id,
            teamName: team.teamName,
            teamNumber: team.teamNumber,
            members: team.members,
          },
          problem: probMap.get(team.assignedProblem.toString()) || team.assignedProblem,
          matchReasons: ["Existing problem assignment"],
          conflict: false,
          conflictReason: "",
        })),
        status: "confirmed",
        generatedBy: organizerId,
        confirmedBy: organizerId,
        confirmedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }

    return {
      allocation: existingAlloc,
      unassignedCount: 0,
      allAssigned: true,
      message: "All eligible teams already have problem statements assigned. No additional assignments are needed.",
      stats: {
        totalEligibleTeams: participatingTeams.length,
        assignedTeamsCount: alreadyAssigned.length,
        unassignedTeamsCount: 0,
        proposedAssignmentsCount: 0,
        activeProblemsCount: problems.length,
      },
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

  // Store at most ONE preview proposal for this hackathon
  // Upsert ensures generating multiple previews does not create duplicate records!
  // Neither confirmed status nor hackathon lifecycle/status is mutated during preview.
  const previewDoc = await ProblemAllocation.findOneAndUpdate(
    { hackathon: hackathonId, status: "preview" },
    {
      $set: {
        strategy,
        entries: validEntries.map((e) => ({
          team: e.team._id || e.team,
          problem: e.problem ? (e.problem._id || e.problem) : null,
          matchReasons: e.matchReasons,
          conflict: e.conflict,
          conflictReason: e.conflictReason,
        })).filter((e) => e.problem != null),
        generatedBy: organizerId,
        confirmedBy: null,
        confirmedAt: null,
        updatedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const populated = await ProblemAllocation.findById(previewDoc._id)
    .populate("entries.team", "teamName teamNumber members")
    .populate("entries.problem", "title code domain difficulty");

  return {
    allocation: populated,
    unassignedCount,
    allAssigned: false,
    message:
      unassignedCount > 0
        ? `${unassignedCount} team(s) could not be matched — all problems are at capacity.`
        : "Preview generated successfully. Review assignments before confirming.",
    stats: {
      totalEligibleTeams: participatingTeams.length,
      assignedTeamsCount: alreadyAssigned.length,
      unassignedTeamsCount: unassignedCount,
      proposedAssignmentsCount: validEntries.length - alreadyAssigned.length,
      activeProblemsCount: problems.length,
    },
    previewToken: `${previewDoc._id}:${previewDoc.updatedAt.getTime()}`,
  };
  });
};

// ---------------------------------------------
// confirmAllocation
// ---------------------------------------------
const confirmAllocation = async (hackathonId, organizerId, allocationId, options = {}) => {
  return withHackathonAllocationLock(hackathonId, async () => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only confirm allocations for hackathons you own.", 403);
  }

  // 1. Strict Server-Side Lifecycle Enforcement
  assertProblemAllocationStage(hackathon);

  // 2. Fetch the preview allocation to confirm
  let allocation = null;
  if (allocationId) {
    allocation = await ProblemAllocation.findById(allocationId);
  }
  if (!allocation) {
    allocation = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" }).sort({ updatedAt: -1 });
  }

  if (!allocation || allocation.hackathon.toString() !== hackathonId.toString()) {
    if (hackathon.problemAllocationStatus === "confirmed") {
      throw fail(
        "Problem allocation has already been completed for this hackathon.",
        400,
        "PROBLEM_ALLOCATION_ALREADY_COMPLETED",
        "PROBLEM_ALLOCATION_ALREADY_COMPLETED"
      );
    }
    throw fail("Allocation proposal not found for this hackathon. Please generate a preview first.", 404, "ALLOCATION_NOT_FOUND");
  }

  if (allocation.status === "confirmed") {
    throw fail(
      "Problem allocation has already been completed for this proposal.",
      400,
      "PROBLEM_ALLOCATION_ALREADY_COMPLETED",
      "PROBLEM_ALLOCATION_ALREADY_COMPLETED"
    );
  }

  if (allocation.status !== "preview") {
    throw fail(`Cannot confirm an allocation in "${allocation.status}" status. Only previews can be confirmed.`, 400, "INVALID_STATUS");
  }

  // 3. Stale preview & Concurrency & Team Finalization Prerequisite protection
  const participatingTeams = await Team.find({
    hackathon: hackathonId,
    status: { $nin: ["eliminated", "disqualified"] },
  });
  assertTeamFinalizationPrerequisites(hackathon, participatingTeams);

  if (
    hackathon.problemAllocationStatus === "confirmed" &&
    participatingTeams.length > 0 &&
    participatingTeams.every((t) => t.assignedProblem != null)
  ) {
    throw fail(
      "Problem allocation is already completed for all eligible teams.",
      400,
      "PROBLEM_ALLOCATION_ALREADY_COMPLETED",
      "PROBLEM_ALLOCATION_ALREADY_COMPLETED"
    );
  }
  const validTeamIds = new Set(participatingTeams.map((t) => t._id.toString()));

  const activeProblems = await ProblemStatement.find({
    hackathons: hackathonId,
    status: "active",
  });
  const validProblemIds = new Set(activeProblems.map((p) => p._id.toString()));

  for (const entry of allocation.entries) {
    if (!validTeamIds.has(entry.team.toString())) {
      throw fail(
        "Allocation preview is stale: one or more teams have changed or are no longer eligible. Please regenerate preview.",
        400,
        "STALE_PREVIEW"
      );
    }
    if (!validProblemIds.has(entry.problem.toString())) {
      throw fail(
        "Allocation preview is stale: one or more problem statements are no longer active in this hackathon. Please regenerate preview.",
        400,
        "STALE_PREVIEW"
      );
    }
  }

  // 4. Revalidate problem capacities
  const problemCapacities = new Map(activeProblems.map((p) => [p._id.toString(), p.capacity]));
  const problemUsage = new Map();
  for (const entry of allocation.entries) {
    const pId = entry.problem.toString();
    const cap = problemCapacities.get(pId);
    const count = (problemUsage.get(pId) || 0) + 1;
    problemUsage.set(pId, count);
    if (cap !== null && cap !== undefined && count > cap) {
      throw fail(
        `Problem capacity exceeded during confirmation for one or more problems. Please regenerate preview.`,
        400,
        "CAPACITY_EXCEEDED"
      );
    }
  }

  // 5. Commit using session/transaction with graceful standalone fallback
  const applyCommit = async (session = null) => {
    const opts = session ? { session } : {};

    // Supersede previously confirmed allocation
    await ProblemAllocation.updateMany(
      { hackathon: hackathonId, status: "confirmed" },
      { $set: { status: "superseded" } },
      opts
    );

    // Apply problem assignments to teams without overriding organizer team finalization lock
    for (const entry of allocation.entries) {
      if (entry.problem) {
        await Team.findByIdAndUpdate(
          entry.team,
          {
            $set: {
              assignedProblem: entry.problem,
            },
          },
          opts
        );
      }
    }

    allocation.status = "confirmed";
    allocation.confirmedBy = organizerId;
    allocation.confirmedAt = new Date();
    await allocation.save(opts);

    hackathon.problemAllocationStatus = "confirmed";
    await hackathon.save(opts);
  };

  const mongoose = require("mongoose");
  let session = null;
  try {
    session = await mongoose.startSession();
    session.startTransaction();
    await applyCommit(session);
    await session.commitTransaction();
  } catch (err) {
    if (session) {
      try { await session.abortTransaction(); } catch (_) {}
    }
    if (err.message && (err.message.includes("replica set") || err.message.includes("Transaction numbers"))) {
      await applyCommit(null);
    } else {
      throw err;
    }
  } finally {
    if (session) session.endSession();
  }

  // 6. Notify every member of every allocated team (only after persistence succeeds)
  try {
    const teams = await Team.find({ _id: { $in: allocation.entries.map((e) => e.team) } }).populate("members", "_id");
    const populatedProblems = await ProblemStatement.find({ _id: { $in: allocation.entries.map((e) => e.problem) } });
    const problemsById = new Map(populatedProblems.map((p) => [p._id.toString(), p]));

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
  } catch (notifyErr) {
    console.warn("[confirmAllocation] Notification error:", notifyErr.message);
  }

  const populated = await ProblemAllocation.findById(allocation._id)
    .populate("entries.team", "teamName teamNumber members")
    .populate("entries.problem", "title code domain difficulty");

  return populated;
  });
};

// ---------------------------------------------
// reassignProblem — manual reassignment by organizer
// ---------------------------------------------
const reassignProblem = async (hackathonId, organizerId, teamId, problemId, reason = "") => {
  return withHackathonAllocationLock(hackathonId, async () => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only manage allocations for hackathons you own.", 403);
  }

  // Strict Server-Side Lifecycle Enforcement
  assertProblemAllocationStage(hackathon);
  assertTeamFinalizationPrerequisites(hackathon, []);

  const team = await Team.findOne({
    _id: teamId,
    hackathon: hackathonId,
    status: { $nin: ["eliminated", "disqualified"] },
  }).populate("members", "_id");
  if (!team) throw fail("Team not found or is not eligible for allocation in this hackathon", 404);
  assertTeamFinalizationPrerequisites(hackathon, [team]);

  const problem = await ProblemStatement.findOne({
    _id: problemId,
    hackathons: hackathonId,
    status: "active",
  });
  if (!problem) throw fail("Problem statement not found or is not active in this hackathon", 404);

  if (problem.capacity !== null && problem.capacity !== undefined) {
    const currentlyAssigned = await Team.countDocuments({
      hackathon: hackathonId,
      assignedProblem: problemId,
      _id: { $ne: teamId },
      status: { $nin: ["eliminated", "disqualified"] },
    });
    if (currentlyAssigned >= problem.capacity) {
      throw fail(
        `Problem '${problem.title}' has reached its maximum capacity of ${problem.capacity} teams.`,
        400,
        "CAPACITY_EXCEEDED"
      );
    }
  }

  team.assignedProblem = problemId;
  await team.save();

  let activeAlloc = await ProblemAllocation.findOne({
    hackathon: hackathonId,
    status: "confirmed",
  }).sort({ updatedAt: -1 });

  const matchReasons = [`Reassigned by organizer: ${reason || "Manual reassignment"}`];
  if (activeAlloc) {
    const entryIdx = activeAlloc.entries.findIndex((e) => e.team.toString() === teamId.toString());
    if (entryIdx >= 0) {
      activeAlloc.entries[entryIdx].problem = problemId;
      activeAlloc.entries[entryIdx].matchReasons = matchReasons;
      activeAlloc.entries[entryIdx].conflict = false;
      activeAlloc.entries[entryIdx].conflictReason = "";
    } else {
      activeAlloc.entries.push({
        team: teamId,
        problem: problemId,
        matchReasons,
        conflict: false,
        conflictReason: "",
      });
    }
    activeAlloc.updatedAt = new Date();
    await activeAlloc.save();
  }

  // Invalidate any unconfirmed preview proposals
  await ProblemAllocation.deleteMany({ hackathon: hackathonId, status: "preview" });

  if (team.members && team.members.length > 0) {
    try {
      await notifyMany(team.members.map((m) => m._id), {
        hackathon: hackathonId,
        type: "problem_allocation",
        title: "Problem statement updated",
        body: `Your team's assigned problem statement has been updated to: ${problem.title}`,
      });
    } catch (nErr) {
      console.warn("[reassignProblem] Notification error:", nErr.message);
    }
  }

  const updatedAlloc = await getActiveAllocation(hackathonId);
  return { success: true, team, problem, allocation: updatedAlloc };
  });
};

// ---------------------------------------------
// getActiveAllocation — latest confirmed allocation
// or read-only preview if specifically requested
// ---------------------------------------------
const getActiveAllocation = async (hackathonId, includePreview = false) => {
  const confirmed = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "confirmed" })
    .sort({ updatedAt: -1 })
    .populate("entries.team", "teamName teamNumber members")
    .populate("entries.problem", "title code domain difficulty");
  if (confirmed) return confirmed;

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
        team: { _id: t._id, teamName: t.teamName, teamNumber: t.teamNumber, members: t.members },
        problem: t.assignedProblem,
        matchReasons: ["Assigned problem statement"],
        conflict: false,
        conflictReason: "",
      })),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  if (includePreview) {
    const preview = await ProblemAllocation.findOne({ hackathon: hackathonId, status: "preview" })
      .sort({ createdAt: -1 })
      .populate("entries.team", "teamName teamNumber members")
      .populate("entries.problem", "title code domain difficulty");
    if (preview) return preview;
  }

  return null;
};

module.exports = { generatePreview, confirmAllocation, getActiveAllocation, reassignProblem };
