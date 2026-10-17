// =============================================
//      HackHub AI — Problem Bank Service
// =============================================
// CRUD for the Problem Statement Bank (spec section
// 12: "Dynamic Problem Statement Management"). Replaces
// the old single Hackathon.problemStatement free-text
// field — problems are now independent, reusable
// entities that get associated with one or more
// hackathons and later matched to teams by
// allocationService.js.
// =============================================

const ProblemStatement = require("../models/ProblemStatement");
const ProblemAllocation = require("../models/ProblemAllocation");
const Hackathon = require("../models/Hackathon");

const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// Shared authorization: only the organizer who owns
// the hackathon (or a judge explicitly assigned to it,
// per config/permissions.js "problem:create") may
// manage problems associated with it.
// ---------------------------------------------
const assertCanManage = async (hackathonId, user) => {
  if (!hackathonId) return; // creating a problem with no hackathon yet is allowed
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const isOwner = user.role === "organizer" && hackathon.organizer.toString() === user._id.toString();
  const isAssignedJudge =
    user.role === "judge" && hackathon.assignedJudges.some((j) => j.toString() === user._id.toString());

  if (!isOwner && !isAssignedJudge) {
    throw fail("Not authorized for this hackathon's problem bank", 403);
  }
  return hackathon;
};

// ---------------------------------------------
// createProblem — supports Organizers and assigned Judges
// ---------------------------------------------
const createProblem = async (user, payload) => {
  const {
    title,
    description,
    domain,
    difficulty,
    requiredSkills,
    constraints,
    expectedOutcome,
    capacity,
    hackathonId,
    attachments,
  } = payload;

  if (!title || !description) throw fail("Title and description are required", 400);

  if (hackathonId) {
    await assertCanManage(hackathonId, user);

    // Duplicate detection within the same hackathon pool
    const existing = await ProblemStatement.findOne({
      hackathons: hackathonId,
      title: { $regex: new RegExp(`^${title.trim()}$`, "i") },
    });
    if (existing) {
      throw fail(`A problem statement titled "${title.trim()}" already exists in this hackathon.`, 409);
    }
  }

  const count = await ProblemStatement.countDocuments();
  const code = payload.code || `PS-${String(count + 1).padStart(3, "0")}`;

  const problem = await ProblemStatement.create({
    code,
    title: title.trim(),
    description: description.trim(),
    domain: domain || "",
    difficulty: difficulty || "medium",
    requiredSkills: Array.isArray(requiredSkills) ? requiredSkills : [],
    constraints: constraints || "",
    expectedOutcome: expectedOutcome || "",
    attachments: Array.isArray(attachments) ? attachments : [],
    capacity: capacity !== undefined ? capacity : null,
    createdBy: user._id,
    hackathons: hackathonId ? [hackathonId] : [],
    auditLog: [
      {
        action: "created",
        performedBy: user._id,
        performedByRole: user.role,
        timestamp: new Date(),
        details: `Problem created by ${user.role} (${user.email || user.name || user._id})`,
      },
    ],
  });

  return problem;
};

// ---------------------------------------------
// updateProblem
// ---------------------------------------------
const updateProblem = async (user, problemId, updates) => {
  const problem = await ProblemStatement.findById(problemId);
  if (!problem) throw fail("Problem not found", 404);

  // A problem may span multiple hackathons; the editor
  // must be authorized for at least one of them (or be
  // the original creator, for problems not yet attached
  // to any hackathon).
  if (problem.hackathons.length > 0) {
    let authorized = false;
    for (const hId of problem.hackathons) {
      try {
        await assertCanManage(hId.toString(), user);
        authorized = true;
        break;
      } catch {
        // try the next hackathon this problem belongs to
      }
    }
    if (!authorized) throw fail("Not authorized to edit this problem", 403);
  } else if (problem.createdBy.toString() !== user._id.toString()) {
    throw fail("Not authorized to edit this problem", 403);
  }

  const editable = [
    "title",
    "description",
    "domain",
    "difficulty",
    "requiredSkills",
    "constraints",
    "expectedOutcome",
    "capacity",
    "attachments",
  ];
  const changedFields = [];
  for (const field of editable) {
    if (updates[field] !== undefined) {
      problem[field] = updates[field];
      changedFields.push(field);
    }
  }

  problem.modifiedBy = user._id;
  problem.auditLog.push({
    action: "updated",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    details: `Updated fields: ${changedFields.join(", ") || "none"}`,
  });

  await problem.save();
  return problem;
};

// ---------------------------------------------
// setProblemStatus — enable/disable without deleting
// (preserves history for any team already allocated)
// ---------------------------------------------
const setProblemStatus = async (user, problemId, status) => {
  if (!["active", "disabled"].includes(status)) throw fail("status must be 'active' or 'disabled'", 400);
  const problem = await updateProblem(user, problemId, {});
  problem.status = status;
  problem.auditLog.push({
    action: "status_changed",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    details: `Status changed to ${status}`,
  });
  await problem.save();
  return problem;
};

// ---------------------------------------------
// associateWithHackathon — add this problem to a
// hackathon's available pool
// ---------------------------------------------
const associateWithHackathon = async (user, problemId, hackathonId) => {
  await assertCanManage(hackathonId, user);
  const problem = await ProblemStatement.findById(problemId);
  if (!problem) throw fail("Problem not found", 404);

  if (!problem.hackathons.map((h) => h.toString()).includes(hackathonId)) {
    problem.hackathons.push(hackathonId);
    problem.auditLog.push({
      action: "associated",
      performedBy: user._id,
      performedByRole: user.role,
      timestamp: new Date(),
      details: `Associated with hackathon ${hackathonId}`,
    });
    await problem.save();
  }
  return problem;
};

// ---------------------------------------------
// removeFromHackathon
// ---------------------------------------------
const removeFromHackathon = async (user, problemId, hackathonId) => {
  await assertCanManage(hackathonId, user);
  const problem = await ProblemStatement.findById(problemId);
  if (!problem) throw fail("Problem not found", 404);

  problem.hackathons = problem.hackathons.filter((h) => h.toString() !== hackathonId);
  problem.auditLog.push({
    action: "disassociated",
    performedBy: user._id,
    performedByRole: user.role,
    timestamp: new Date(),
    details: `Disassociated from hackathon ${hackathonId}`,
  });
  await problem.save();
  return problem;
};

// ---------------------------------------------
// deleteProblem — safe deletion with allocation check
// ---------------------------------------------
const deleteProblem = async (user, problemId) => {
  const problem = await ProblemStatement.findById(problemId);
  if (!problem) throw fail("Problem not found", 404);

  // Authorization check
  if (problem.hackathons.length > 0) {
    let authorized = false;
    for (const hId of problem.hackathons) {
      try {
        await assertCanManage(hId.toString(), user);
        authorized = true;
        break;
      } catch {}
    }
    if (!authorized) throw fail("Not authorized to delete this problem", 403);
  } else if (problem.createdBy.toString() !== user._id.toString()) {
    throw fail("Not authorized to delete this problem", 403);
  }

  // Safety check: is it allocated in any confirmed allocation?
  const allocated = await ProblemAllocation.findOne({
    status: "confirmed",
    "entries.problem": problemId,
  });

  if (allocated) {
    throw fail(
      "Cannot delete problem statement: It is currently allocated to active teams in an active hackathon. Please disable the problem statement instead to preserve evaluation and audit integrity.",
      400
    );
  }

  await ProblemStatement.findByIdAndDelete(problemId);
  return { success: true, message: "Problem statement deleted successfully", id: problemId };
};

// ---------------------------------------------
// listForHackathon — the pool of problems a hackathon
// can currently draw from
// ---------------------------------------------
const listForHackathon = async (hackathonId, { includeDisabled = false } = {}) => {
  const query = { hackathons: hackathonId };
  if (!includeDisabled) query.status = "active";
  return ProblemStatement.find(query).populate("createdBy", "name email role").sort({ createdAt: -1 });
};

// ---------------------------------------------
// listAll — user's personal problem bank (across all
// their hackathons, for reuse)
// ---------------------------------------------
const listAll = async (user) => {
  return ProblemStatement.find({ createdBy: user._id }).populate("createdBy", "name email role").sort({ createdAt: -1 });
};

module.exports = {
  createProblem,
  updateProblem,
  setProblemStatus,
  associateWithHackathon,
  removeFromHackathon,
  deleteProblem,
  listForHackathon,
  listAll,
  assertCanManage,
};
