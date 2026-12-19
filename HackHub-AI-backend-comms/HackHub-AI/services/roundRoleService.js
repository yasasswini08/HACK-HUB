// =============================================
//  HackHub AI — Round-Aware Role & Permission Service
// =============================================
// Authoritative backend authority mapping dynamic configured rounds
// to round-specific human roles, AI evaluation authorities,
// conflict-of-interest checks, and team assignment scoping:
//   - Round 1 (Preliminary / Idea Submission): AI evaluates; humans act as Mentors ONLY.
//   - Intermediate Round(s) (e.g., Round 2): Assigned Judges score via round rubric.
//   - Final Round: Independent Jury Panel evaluates finalists (preferred 3 per team).
// Works for 2-round, 3-round, or N-round configurations without hardcoding.
// =============================================

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const JudgeAssignment = require("../models/JudgeAssignment");

const fail = (message, statusCode = 403) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

/**
 * Resolves the canonical workspace role for a configured round.
 */
function resolveRoundRoleType(round, allRounds = []) {
  if (!round) {
    return {
      workspaceRole: "judge",
      roleLabel: "Judge",
      evaluationAuthority: "judge",
      preferredEvaluatorsPerTeam: 1,
      isRound1MentorOnly: false,
      isFinalJury: false,
    };
  }

  const sorted = [...(allRounds || [])].sort(
    (a, b) => Number(a.roundNumber || 0) - Number(b.roundNumber || 0)
  );
  const maxRoundNum =
    sorted.length > 0
      ? Number(sorted[sorted.length - 1].roundNumber || 1)
      : Number(round.roundNumber || 1);
  const roundNum = Number(round.roundNumber || 1);

  if (roundNum === 1 || round.roundType === "preliminary") {
    return {
      workspaceRole: "mentor",
      roleLabel: "Mentor (Guidance Only)",
      evaluationAuthority: "ai",
      preferredEvaluatorsPerTeam: 0,
      isRound1MentorOnly: true,
      isFinalJury: false,
    };
  }

  const isFinal =
    round.roundType === "final" ||
    (sorted.length >= 2 && roundNum === maxRoundNum);

  if (isFinal) {
    return {
      workspaceRole: "jury",
      roleLabel: "Independent Jury",
      evaluationAuthority: round.evaluatorType === "hybrid" ? "hybrid" : "jury",
      preferredEvaluatorsPerTeam: 3,
      isRound1MentorOnly: false,
      isFinalJury: true,
    };
  }

  return {
    workspaceRole: "judge",
    roleLabel: "Judge / Evaluator",
    evaluationAuthority: round.evaluatorType === "hybrid" ? "hybrid" : "judge",
    preferredEvaluatorsPerTeam: 1,
    isRound1MentorOnly: false,
    isFinalJury: false,
  };
}

/**
 * Checks whether `judgeId` has a Round 1 mentorship conflict with `teamId`
 * (or an explicit conflictOfInterestTeams entry).
 */
async function hasMentorOrCOIConflict(hackathonId, judgeId, teamId) {
  if (!hackathonId || !judgeId || !teamId) return false;
  const uid = String(judgeId);
  const tid = String(teamId);

  const q = JudgeAssignment.findOne({
    hackathon: hackathonId,
    judge: uid,
    $or: [
      { team: tid, roleMode: "mentor" },
      { conflictOfInterestTeams: tid },
    ],
  });
  const conflictDoc = q && typeof q.lean === "function" ? await q.lean() : await q;

  return Boolean(
    conflictDoc &&
      (conflictDoc.roleMode === "mentor" ||
        (Array.isArray(conflictDoc.conflictOfInterestTeams) &&
          conflictDoc.conflictOfInterestTeams.map(String).includes(tid)))
  );
}

/**
 * Verifies whether a user is authorized as Organizer (or Admin) to control AI evaluation.
 * Blocks Mentors/Judges from starting, regenerating, or modifying Round 1 AI scores.
 */
async function assertOrganizerCanControlAI(hackathonId, round, userOrId) {
  const uid = userOrId?._id ? String(userOrId._id) : String(userOrId || "");
  const userRole = userOrId?.role;
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found.", 404);

  const isOrganizerOwner =
    hackathon.organizer && String(hackathon.organizer) === uid;
  const isAdmin = userRole === "admin";

  if (isOrganizerOwner || isAdmin) {
    return { hackathon, isOrganizer: true };
  }

  // Round 1 AI Evaluation is strictly Organizer-only
  const roundNum = Number(round?.roundNumber || 1);
  if (roundNum === 1 || round?.roundType === "preliminary") {
    throw fail(
      "Round 1 AI Evaluation is controlled exclusively by the Organizer. Round 1 mentors and judges cannot initiate or alter AI evaluations.",
      403
    );
  }

  throw fail(
    "Only the hackathon organizer can initiate or manage batch AI evaluation.",
    403
  );
}

/**
 * Authorizes judge/jury scoring for a specific `(hackathon, round, team)`.
 * Enforces:
 *   1. Round 1 strictly disallows human judge/mentor scoring.
 *   2. Caller cannot have Round 1 mentor COI on `teamId`.
 *   3. When round-level JudgeAssignment records exist for `round._id`, caller must
 *      be explicitly assigned to `(round._id, teamId)` with evaluator/judge/jury role.
 *   4. Cross-hackathon isolation via `hackathon.assignedJudges` / assignment lookup.
 */
async function assertUserCanEvaluateRoundAndTeam({
  hackathonId,
  round,
  teamId,
  userOrId,
  allRounds = null,
}) {
  const uid = userOrId?._id ? String(userOrId._id) : String(userOrId || "");
  const role = userOrId?.role;

  if (!round) throw fail("Review round not found.", 404);

  const roundsList =
    allRounds ||
    (await ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }).lean());
  const roundPolicy = resolveRoundRoleType(round, roundsList);

  if (roundPolicy.isRound1MentorOnly) {
    throw fail(
      "Round 1 evaluations are handled exclusively by the AI Evaluation Pipeline. Round 1 mentors provide guidance only and cannot submit scores or rankings.",
      403
    );
  }

  if (role === "admin") {
    return { allowed: true, roundPolicy };
  }

  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found.", 404);

  // Conflict of interest: Round 1 mentors cannot score their mentored teams in Round 2 / Final
  if (teamId) {
    const hasCOI = await hasMentorOrCOIConflict(hackathonId, uid, teamId);
    if (hasCOI) {
      throw fail(
        "Conflict of interest: You mentored this team in Round 1 and cannot score or evaluate them in subsequent rounds.",
        403
      );
    }
  }

  // Check round-scoped team assignments when configured (exclude soft-reassigned records)
  const roundAssignments = await JudgeAssignment.find({
    hackathon: hackathonId,
    round: round._id,
    assignmentStatus: { $ne: "reassigned" },
    roleMode: { $in: ["judge", "jury", "evaluator"] },
  }).lean();

  if (roundAssignments.length > 0) {
    const matchingTeamAssignment = roundAssignments.find(
      (a) =>
        String(a.judge) === uid &&
        (!teamId || String(a.team) === String(teamId))
    );
    if (!matchingTeamAssignment) {
      throw fail(
        `You are not assigned to evaluate this team in Round ${round.roundNumber} (${round.title}).`,
        403
      );
    }
    return {
      allowed: true,
      roundPolicy,
      assignment: matchingTeamAssignment,
    };
  }

  // Fallback to explicit round.assignedJudges, then hackathon.assignedJudges
  const isHackJudge = (hackathon.assignedJudges || []).some(
    (j) => String(j) === uid
  );
  if (!isHackJudge) {
    throw fail("Not authorized. You are not assigned to this hackathon.", 403);
  }
  if (Array.isArray(round.assignedJudges) && round.assignedJudges.length > 0) {
    const isRoundJudge = round.assignedJudges.some((j) => String(j) === uid);
    if (!isRoundJudge) {
      throw fail(
        `You are not assigned to evaluate Round ${round.roundNumber} (${round.title}).`,
        403
      );
    }
  }

  // Ensure user isn't strictly only a mentor with zero evaluation eligibility
  const mentorOnlyAssignments = await JudgeAssignment.find({
    hackathon: hackathonId,
    judge: uid,
    assignmentStatus: { $ne: "reassigned" },
    roleMode: "mentor",
  }).lean();
  const hasAnyEvaluatorRole = await JudgeAssignment.findOne({
    hackathon: hackathonId,
    judge: uid,
    assignmentStatus: { $ne: "reassigned" },
    roleMode: { $in: ["judge", "jury", "evaluator"] },
  }).lean();

  // If this user has mentor assignments AND zero evaluator/judge/jury assignments across the whole hackathon,
  // check if `round.assignedJudges` explicitly named them; otherwise block routine scoring by Round 1-only mentors!
  if (
    mentorOnlyAssignments.length > 0 &&
    !hasAnyEvaluatorRole &&
    (!Array.isArray(round.assignedJudges) || round.assignedJudges.length === 0)
  ) {
    throw fail(
      "Your assignment in this hackathon is Round 1 Mentor only. Mentors cannot enter evaluation scores in Round 2 or Final Round unless explicitly assigned as a Judge/Jury.",
      403
    );
  }

  return { allowed: true, roundPolicy };
}

/**
 * Computes complete round-aware role & permission context for a user in a hackathon.
 * Consumed by Judge/Mentor/Jury Workspace UI and authorization middleware.
 */
async function resolveUserWorkspaceContext(hackathonId, userOrId) {
  const uid = String(userOrId?._id || userOrId || "");
  const globalRole = userOrId?.role || "judge";

  const [hackathon, reviewRounds, assignments] = await Promise.all([
    Hackathon.findById(hackathonId).select("title organizer assignedJudges currentReviewRound numberOfRounds hackathonType").lean(),
    ReviewRound.find({ hackathon: hackathonId }).sort({ roundNumber: 1 }).lean(),
    JudgeAssignment.find({ hackathon: hackathonId, judge: uid, assignmentStatus: { $ne: "reassigned" } }).lean(),
  ]);

  if (!hackathon) throw fail("Hackathon not found.", 404);

  const mentorTeamIds = assignments
    .filter((a) => a.roleMode === "mentor")
    .map((a) => String(a.team));

  const roundsContext = reviewRounds.map((r) => {
    const policy = resolveRoundRoleType(r, reviewRounds);
    const roundAssigns = assignments.filter((a) => String(a.round) === String(r._id));

    let effectiveRole = "none";
    let assignedTeamIds = [];

    if (policy.isRound1MentorOnly) {
      const mentorRows = roundAssigns.filter((a) => a.roleMode === "mentor");
      if (mentorRows.length > 0 || (assignments.length === 0 && (hackathon.assignedJudges || []).some((j) => String(j) === uid))) {
        effectiveRole = "mentor";
        assignedTeamIds = mentorRows.map((a) => String(a.team));
      } else if (mentorRows.length > 0) {
        effectiveRole = "mentor";
        assignedTeamIds = mentorRows.map((a) => String(a.team));
      }
    } else {
      const evalRows = roundAssigns.filter((a) => ["judge", "jury", "evaluator"].includes(a.roleMode));
      const mentorRows = roundAssigns.filter((a) => a.roleMode === "mentor");
      if (evalRows.length > 0) {
        effectiveRole = policy.isFinalJury ? "jury" : "judge";
        assignedTeamIds = evalRows.map((a) => String(a.team));
      } else if (mentorRows.length > 0) {
        // Unblock Round 2+ Mentors so they can access non-scoring mentorship workspace for their assigned round
        effectiveRole = "mentor";
        assignedTeamIds = mentorRows.map((a) => String(a.team));
      } else if (
        (!r.assignedJudges || r.assignedJudges.length === 0 || r.assignedJudges.some((j) => String(j) === uid)) &&
        (hackathon.assignedJudges || []).some((j) => String(j) === uid) &&
        !(mentorTeamIds.length > 0 && assignments.every((a) => a.roleMode === "mentor"))
      ) {
        effectiveRole = policy.workspaceRole;
      }
    }

    return {
      roundId: String(r._id),
      roundNumber: r.roundNumber,
      title: r.title || `Round ${r.roundNumber}`,
      status: r.status,
      lifecycleState: r.lifecycleState || "draft",
      roundPolicy: policy,
      effectiveRole,
      assignedTeamIds,
      conflictTeamIds: policy.isRound1MentorOnly ? [] : mentorTeamIds,
      canMentor: effectiveRole === "mentor",
      canScore: (effectiveRole === "judge" || effectiveRole === "jury") && !policy.isRound1MentorOnly,
      canTriggerAI: globalRole === "organizer" || globalRole === "admin",
    };
  });

  const activeOrFirstRound =
    reviewRounds.find((r) => r.status === "active") || reviewRounds[0] || null;

  return {
    hackathonId: String(hackathon._id),
    userId: uid,
    globalRole,
    totalRounds: reviewRounds.length,
    activeRoundId: activeOrFirstRound ? String(activeOrFirstRound._id) : null,
    activeRoundNumber: activeOrFirstRound ? activeOrFirstRound.roundNumber : 1,
    hasMentorRole: roundsContext.some((rc) => rc.canMentor) || mentorTeamIds.length > 0,
    hasJudgeOrJuryRole: roundsContext.some((rc) => rc.canScore),
    mentorTeamIds,
    rounds: roundsContext,
  };
}

module.exports = {
  resolveRoundRoleType,
  hasMentorOrCOIConflict,
  assertOrganizerCanControlAI,
  assertUserCanEvaluateRoundAndTeam,
  resolveUserWorkspaceContext,
};
