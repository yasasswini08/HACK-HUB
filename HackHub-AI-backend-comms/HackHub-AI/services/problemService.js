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

const escapeRegex = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Duplicate detection within the same hackathon pool
    const existing = await ProblemStatement.findOne({
      hackathons: hackathonId,
      title: { $regex: new RegExp(`^${escapeRegex(title.trim())}$`, "i") },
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

  // Invalidate any active preview allocations because problem data has changed
  if (problem.hackathons && problem.hackathons.length > 0) {
    await ProblemAllocation.deleteMany({ hackathon: { $in: problem.hackathons }, status: "preview" }).catch(() => {});
  }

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

  // Invalidate previews that may have referenced this problem
  if (problem.hackathons && problem.hackathons.length > 0) {
    await ProblemAllocation.deleteMany({ hackathon: { $in: problem.hackathons }, status: "preview" }).catch(() => {});
  }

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
  await ProblemAllocation.deleteMany({ hackathon: hackathonId, status: "preview" }).catch(() => {});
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

// ---------------------------------------------
// listLibrary — Browse platform-wide Problem Statement Library
// ---------------------------------------------
const listLibrary = async ({
  search = "",
  domain = "",
  difficulty = "",
  tag = "",
  page = 1,
  limit = 12,
  sort = "-createdAt",
} = {}) => {
  const query = {
    $or: [{ isGlobal: true }, { isPreset: true }],
    publicationStatus: "published",
    status: "active",
  };

  const escRegex = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (domain && domain !== "All" && domain !== "all") {
    query.domain = { $regex: new RegExp(`^${escRegex(domain.trim())}$`, "i") };
  }

  if (difficulty && difficulty !== "All" && difficulty !== "all") {
    query.difficulty = difficulty.toLowerCase().trim();
  }

  const andClauses = [];
  if (tag) {
    const tagRe = new RegExp(escRegex(tag.trim()), "i");
    andClauses.push({
      $or: [
        { tags: { $in: [tagRe] } },
        { requiredSkills: { $in: [tagRe] } },
      ],
    });
  }

  if (search && search.trim()) {
    const term = escRegex(search.trim());
    const regex = new RegExp(term, "i");
    andClauses.push({
      $or: [
        { title: regex },
        { summary: regex },
        { description: regex },
        { domain: regex },
        { tags: { $in: [regex] } },
        { requiredSkills: { $in: [regex] } },
        { code: regex },
      ],
    });
  }
  if (andClauses.length > 0) {
    query.$and = andClauses;
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 12));
  const skip = (pageNum - 1) * limitNum;

  // Build sort options
  let sortOption = { createdAt: -1 };
  if (sort === "title_asc") sortOption = { title: 1 };
  else if (sort === "title_desc") sortOption = { title: -1 };
  else if (sort === "difficulty_asc") sortOption = { difficulty: 1 };
  else if (sort === "code") sortOption = { code: 1 };

  const [problems, total, distinctDomains] = await Promise.all([
    ProblemStatement.find(query)
      .populate("createdBy", "name email role")
      .sort(sortOption)
      .skip(skip)
      .limit(limitNum),
    ProblemStatement.countDocuments(query),
    ProblemStatement.distinct("domain", {
      $or: [{ isGlobal: true }, { isPreset: true }],
      publicationStatus: "published",
      status: "active",
    }),
  ]);

  const totalPages = Math.ceil(total / limitNum) || 1;

  return {
    problems,
    total,
    page: pageNum,
    totalPages,
    limit: limitNum,
    domains: distinctDomains.filter(Boolean).sort(),
  };
};

// ---------------------------------------------
// getLibraryProblemById — Detailed Problem Preview
// ---------------------------------------------
const getLibraryProblemById = async (problemId, actorUser = null) => {
  const problem = await ProblemStatement.findById(problemId).populate("createdBy", "name email role");
  if (!problem) throw fail("Problem statement not found in library", 404);
  if (actorUser && actorUser.role !== "admin") {
    const uid = String(actorUser._id || actorUser.id || "");
    const isPublicLibrary = Boolean((problem.isGlobal || problem.isPreset) && problem.publicationStatus === "published");
    const isCreator = problem.createdBy && String(problem.createdBy._id || problem.createdBy) === uid;
    if (!isPublicLibrary && !isCreator) {
      throw fail("Not authorized to view this private problem statement", 403);
    }
  }
  return problem;
};

// ---------------------------------------------
// checkDuplicate — Detects likely title duplicates
// ---------------------------------------------
const checkDuplicate = async (params) => {
  const { title, hackathonId = null, currentProblemId = null } =
    typeof params === "string" ? { title: params } : (params || {});

  if (!title || !title.trim()) {
    return {
      exists: false,
      isDuplicate: false,
      exactMatch: false,
      matchType: "none",
      matches: [],
      similarMatches: [],
    };
  }

  const esc = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const normalized = title.trim();
  const exactRegex = new RegExp(`^${esc(normalized)}$`, "i");

  // Check in specific hackathon if provided
  let hackathonMatch = null;
  if (hackathonId) {
    const q = {
      hackathons: hackathonId,
      title: exactRegex,
    };
    if (currentProblemId) q._id = { $ne: currentProblemId };
    hackathonMatch = await ProblemStatement.findOne(q).select("title code domain difficulty");
  }

  // Check globally in library
  const libQuery = {
    $or: [{ isGlobal: true }, { isPreset: true }],
    title: exactRegex,
  };
  if (currentProblemId) libQuery._id = { $ne: currentProblemId };
  const libraryMatch = await ProblemStatement.findOne(libQuery).select("title code domain difficulty");

  // Keyword similarity check
  const words = normalized.split(/\s+/).filter((w) => w.length > 3);
  let similarMatches = [];
  if (words.length > 0) {
    const keywordRegexes = words.map((w) => new RegExp(esc(w), "i"));
    const simQuery = {
      _id: { $ne: currentProblemId },
      $and: [
        { $or: [{ isGlobal: true }, { isPreset: true }, ...(hackathonId ? [{ hackathons: hackathonId }] : [])] },
        { $or: [{ title: { $in: keywordRegexes } }, { tags: { $in: keywordRegexes } }] },
      ],
    };
    similarMatches = await ProblemStatement.find(simQuery)
      .select("title code domain difficulty isPreset")
      .limit(3);
  }

  const exists = Boolean(hackathonMatch || libraryMatch);
  return {
    exists,
    isDuplicate: exists,
    exactMatch: Boolean(hackathonMatch || libraryMatch),
    matchType: hackathonMatch ? "hackathon" : libraryMatch ? "exact" : similarMatches.length > 0 ? "similar" : "none",
    hackathonMatch,
    libraryMatch,
    similarMatches,
  };
};

// ---------------------------------------------
// addLibraryProblemToHackathon — Creates immutable
// snapshot copy for a hackathon
// ---------------------------------------------
const addLibraryProblemToHackathon = async (arg1, arg2, arg3) => {
  // Support both (user, problemId, hackathonId) and (problemId, hackathonId, user)
  let user;
  let problemId;
  let hackathonId;

  if (arg1 && typeof arg1 === "object" && (arg1._id || arg1.role)) {
    user = arg1;
    problemId = arg2;
    hackathonId = arg3;
  } else {
    problemId = arg1;
    hackathonId = arg2;
    user = arg3 || { _id: null, role: "organizer" };
  }

  if (user && user._id) {
    await assertCanManage(hackathonId, user);
  }

  const libraryProblem = await ProblemStatement.findById(problemId);
  if (!libraryProblem) throw fail("Library problem not found", 404);

  // Check if already in this hackathon
  const existingInHackathon = await ProblemStatement.findOne({
    hackathons: hackathonId,
    $or: [
      { sourceLibraryProblem: libraryProblem._id },
      { presetKey: libraryProblem.presetKey ? libraryProblem.presetKey : "__none__" },
      { title: { $regex: new RegExp(`^${libraryProblem.title.trim()}$`, "i") } },
    ],
  });

  if (existingInHackathon) {
    return {
      success: true,
      alreadyExists: true,
      message: `"${libraryProblem.title}" is already in this hackathon's problem bank.`,
      problem: existingInHackathon,
    };
  }

  // Auto-generate hackathon-specific code
  const currentCount = await ProblemStatement.countDocuments({ hackathons: hackathonId });
  const code = `PS-${String(currentCount + 1).padStart(3, "0")}`;

  // Freeze immutable snapshot of the original library problem
  const snapshot = {
    originalProblemId: libraryProblem._id,
    presetKey: libraryProblem.presetKey || null,
    originalCode: libraryProblem.code,
    title: libraryProblem.title,
    summary: libraryProblem.summary,
    description: libraryProblem.description,
    domain: libraryProblem.domain,
    difficulty: libraryProblem.difficulty,
    requiredSkills: libraryProblem.requiredSkills,
    tags: libraryProblem.tags,
    targetAudience: libraryProblem.targetAudience,
    motivation: libraryProblem.motivation,
    objectives: libraryProblem.objectives,
    functionalRequirements: libraryProblem.functionalRequirements,
    constraints: libraryProblem.constraints,
    expectedOutcome: libraryProblem.expectedOutcome,
    acceptanceCriteria: libraryProblem.acceptanceCriteria,
    evaluationCriteria: libraryProblem.evaluationCriteria,
    recommendedTechnologies: libraryProblem.recommendedTechnologies,
    estimatedScope: libraryProblem.estimatedScope,
    source: libraryProblem.source || "HackHub Curated Library",
    clonedAt: new Date(),
    clonedBy: user?._id || null,
  };

  const hackathonProblem = await ProblemStatement.create({
    code,
    title: libraryProblem.title,
    summary: libraryProblem.summary || "",
    description: libraryProblem.description,
    domain: libraryProblem.domain || "",
    category: libraryProblem.category || libraryProblem.domain || "",
    difficulty: libraryProblem.difficulty || "medium",
    requiredSkills: libraryProblem.requiredSkills || [],
    tags: libraryProblem.tags || [],
    targetAudience: libraryProblem.targetAudience || "",
    motivation: libraryProblem.motivation || "",
    objectives: libraryProblem.objectives || [],
    functionalRequirements: libraryProblem.functionalRequirements || [],
    constraints: libraryProblem.constraints || "",
    expectedOutcome: libraryProblem.expectedOutcome || "",
    acceptanceCriteria: libraryProblem.acceptanceCriteria || [],
    evaluationCriteria: libraryProblem.evaluationCriteria || [],
    recommendedTechnologies: libraryProblem.recommendedTechnologies || [],
    estimatedScope: libraryProblem.estimatedScope || "24-48 hours",
    source: libraryProblem.source || "HackHub Curated Library",
    isPreset: false,
    isGlobal: false,
    sourceLibraryProblem: libraryProblem._id,
    snapshot,
    hackathons: [hackathonId],
    createdBy: user?._id || null,
    status: "active",
    publicationStatus: "published",
    approvalStatus: "approved",
    auditLog: [
      {
        action: "created",
        performedBy: user?._id || null,
        performedByRole: user?.role || "organizer",
        timestamp: new Date(),
        details: `Selected from Platform Problem Library (${libraryProblem.code || libraryProblem._id}) into hackathon ${hackathonId}`,
      },
    ],
  });

  return {
    success: true,
    alreadyExists: false,
    message: `Problem "${libraryProblem.title}" added to hackathon successfully.`,
    problem: hackathonProblem,
  };
};

// ---------------------------------------------
// createCustomProblemWithReview — Custom creation with
// optional library submission & duplicate checks
// ---------------------------------------------
const createCustomProblemWithReview = async (user, payload) => {
  const {
    title,
    summary,
    description,
    domain,
    category,
    difficulty,
    requiredSkills,
    tags,
    targetAudience,
    motivation,
    objectives,
    functionalRequirements,
    constraints,
    expectedOutcome,
    acceptanceCriteria,
    evaluationCriteria,
    recommendedTechnologies,
    estimatedScope,
    capacity,
    hackathonId,
    submitForLibrary = false,
  } = payload;

  if (!title || !title.trim() || !description || !description.trim()) {
    throw fail("Title and description are required", 400);
  }

  // Duplicate title check
  const duplicateCheck = await checkDuplicate({ title: title.trim(), hackathonId });
  if (duplicateCheck.exactMatch && hackathonId && duplicateCheck.hackathonMatch) {
    throw fail(`A problem statement titled "${title.trim()}" already exists in this hackathon.`, 409);
  }

  if (hackathonId) {
    await assertCanManage(hackathonId, user);
  }

  const count = await ProblemStatement.countDocuments(hackathonId ? { hackathons: hackathonId } : {});
  const code = payload.code || `PS-${String(count + 1).padStart(3, "0")}`;

  const isGlobal = Boolean(submitForLibrary);
  const publicationStatus = submitForLibrary ? "in_review" : "published";
  const approvalStatus = submitForLibrary ? "pending" : "approved";

  const problem = await ProblemStatement.create({
    code,
    title: title.trim(),
    summary: summary ? summary.trim() : title.trim().slice(0, 120),
    description: description.trim(),
    domain: domain ? domain.trim() : "Open Innovation",
    category: category ? category.trim() : domain || "Open Innovation",
    difficulty: difficulty || "medium",
    requiredSkills: Array.isArray(requiredSkills) ? requiredSkills : [],
    tags: Array.isArray(tags) ? tags : [],
    targetAudience: targetAudience || "",
    motivation: motivation || "",
    objectives: Array.isArray(objectives) ? objectives : [],
    functionalRequirements: Array.isArray(functionalRequirements) ? functionalRequirements : [],
    constraints: constraints || "",
    expectedOutcome: expectedOutcome || "",
    acceptanceCriteria: Array.isArray(acceptanceCriteria) ? acceptanceCriteria : [],
    evaluationCriteria: Array.isArray(evaluationCriteria) ? evaluationCriteria : [],
    recommendedTechnologies: Array.isArray(recommendedTechnologies) ? recommendedTechnologies : [],
    estimatedScope: estimatedScope || "24-48 hours",
    source: submitForLibrary ? "User Contribution" : "Custom Hackathon Problem",
    isPreset: false,
    isGlobal,
    publicationStatus,
    approvalStatus,
    capacity: capacity !== undefined ? capacity : null,
    createdBy: user._id,
    hackathons: hackathonId ? [hackathonId] : [],
    auditLog: [
      {
        action: "created",
        performedBy: user._id,
        performedByRole: user.role,
        timestamp: new Date(),
        details: `Custom problem created by ${user.role}${submitForLibrary ? " (submitted for library review)" : ""}`,
      },
    ],
  });

  return {
    problem,
    duplicateWarning: duplicateCheck.similarMatches.length > 0 ? duplicateCheck.similarMatches : null,
  };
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
  listLibrary,
  getLibraryProblemById,
  checkDuplicate,
  addLibraryProblemToHackathon,
  createCustomProblemWithReview,
};
