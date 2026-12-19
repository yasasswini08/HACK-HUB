// =============================================
//      HackHub AI — Problem Bank Controller
// =============================================
// THIN controller for the Problem Statement Bank.
// All logic lives in services/problemService.js.
// =============================================

const problemService = require("../services/problemService");

// @desc  Create a problem statement
// @route POST /api/problems
// @access Private — Organizer, or Judge with problem:create permission
const create = async (req, res, next) => {
  try {
    const problem = await problemService.createProblem(req.user, req.body);
    res.status(201).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  Update a problem statement
// @route PATCH /api/problems/:id
// @access Private — Organizer/authorized Judge
const update = async (req, res, next) => {
  try {
    const problem = await problemService.updateProblem(req.user, req.params.id, req.body);
    res.status(200).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  Enable or disable a problem statement
// @route PATCH /api/problems/:id/status
// @access Private — Organizer/authorized Judge
const setStatus = async (req, res, next) => {
  try {
    const problem = await problemService.setProblemStatus(req.user, req.params.id, req.body.status);
    res.status(200).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  Associate a problem with a hackathon
// @route POST /api/problems/:id/hackathons/:hackathonId
// @access Private — Organizer/authorized Judge
const associate = async (req, res, next) => {
  try {
    const problem = await problemService.associateWithHackathon(req.user, req.params.id, req.params.hackathonId);
    res.status(200).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  Remove a problem from a hackathon's pool
// @route DELETE /api/problems/:id/hackathons/:hackathonId
// @access Private — Organizer/authorized Judge
const disassociate = async (req, res, next) => {
  try {
    const problem = await problemService.removeFromHackathon(req.user, req.params.id, req.params.hackathonId);
    res.status(200).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  List problems available to a hackathon
// @route GET /api/problems/hackathon/:hackathonId
// @access Private — Organizer/assigned Judge
const listForHackathon = async (req, res, next) => {
  try {
    await problemService.assertCanManage(req.params.hackathonId, req.user);
    const problems = await problemService.listForHackathon(req.params.hackathonId, {
      includeDisabled: req.query.includeDisabled === "true",
    });
    res.status(200).json({ success: true, count: problems.length, problems });
  } catch (error) {
    next(error);
  }
};

// @desc  List the organizer's full personal problem bank
// @route GET /api/problems/mine
// @access Private — Organizer
const listMine = async (req, res, next) => {
  try {
    const problems = await problemService.listAll(req.user);
    res.status(200).json({ success: true, count: problems.length, problems });
  } catch (error) {
    next(error);
  }
};

// @desc  Delete a problem statement
// @route DELETE /api/problems/:id
// @access Private — Organizer/authorized Judge
const remove = async (req, res, next) => {
  try {
    const result = await problemService.deleteProblem(req.user, req.params.id);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

// @desc  Browse platform-wide curated Problem Statement Library
// @route GET /api/problems/library
// @access Private — Student, Organizer, Judge, Admin
const listLibrary = async (req, res, next) => {
  try {
    const result = await problemService.listLibrary(req.query);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Get full details for a library problem statement
// @route GET /api/problems/library/:id
// @access Private — Student, Organizer, Judge, Admin
const getLibraryProblem = async (req, res, next) => {
  try {
    const problem = await problemService.getLibraryProblemById(req.params.id, req.user);
    res.status(200).json({ success: true, problem });
  } catch (error) {
    next(error);
  }
};

// @desc  Add a library problem to a hackathon as an immutable snapshot
// @route POST /api/problems/library/:id/add-to-hackathon/:hackathonId
// @access Private — Organizer or assigned Judge
const addLibraryToHackathon = async (req, res, next) => {
  try {
    const result = await problemService.addLibraryProblemToHackathon(
      req.user,
      req.params.id,
      req.params.hackathonId
    );
    res.status(result.alreadyExists ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
};

// @desc  Create a custom problem (optionally submitted for library inclusion)
// @route POST /api/problems/custom
// @access Private — Organizer or Judge with problem:create
const createCustom = async (req, res, next) => {
  try {
    const result = await problemService.createCustomProblemWithReview(req.user, req.body);
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Check for potential title duplicate
// @route GET /api/problems/check-duplicate
// @access Private
const checkDuplicateTitle = async (req, res, next) => {
  try {
    const result = await problemService.checkDuplicate({
      title: req.query.title,
      hackathonId: req.query.hackathonId,
      currentProblemId: req.query.currentProblemId,
    });
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  create,
  update,
  setStatus,
  associate,
  disassociate,
  remove,
  listForHackathon,
  listMine,
  listLibrary,
  getLibraryProblem,
  addLibraryToHackathon,
  createCustom,
  checkDuplicateTitle,
};
