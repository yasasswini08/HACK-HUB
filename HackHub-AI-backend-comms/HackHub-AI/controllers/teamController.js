// =============================================
//      HackHub AI — Team Controller
// =============================================
// This is a THIN controller. Its only jobs are:
//   1. Validate the incoming HTTP request
//   2. Verify the caller's authorization
//   3. Delegate work to the service layer
//   4. Return the HTTP response
//
// ALL team formation logic lives in:
//   services/teamFormationService.js
//
// Functions:
//   1. formTeams         → Organizer triggers AI team formation
//   2. getHackathonTeams → Organizer or assigned Judge views all teams
//   3. getMyTeam         → Student views their own team
// =============================================

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Registration = require("../models/Registration");

// The service contains all business logic.
// The controller simply calls it and relays the result.
const { formTeams: runFormTeams } = require("../services/teamFormationService");


// =============================================
// @desc    Trigger AI team formation
// @route   POST /api/teams/form/:hackathonId
// @access  Private — Organizer only (must own the hackathon)
// =============================================
const formTeams = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // Step 1: Verify hackathon exists
    // ------------------------------------------
    const hackathon = await Hackathon.findById(hackathonId);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // Step 2: Ownership check
    // ------------------------------------------
    // Only the Organizer who created this hackathon
    // can trigger team formation for it.
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. You can only trigger team formation for hackathons you own.",
      });
    }

    // ------------------------------------------
    // Step 3: Fast teamsFormed guard
    // ------------------------------------------
    // The Hackathon document carries a teamsFormed
    // boolean flag (set by the service on success).
    // Checking it here is an O(1) field read — far
    // cheaper than Team.countDocuments() which scans
    // the teams collection.
    //
    // The service also has its own countDocuments
    // check as a deep safety net, but this early
    // return gives the organizer an instant, clear
    // message without touching the teams collection.
    if (hackathon.teamsFormed) {
      return res.status(400).json({
        success: false,
        message:
          "Teams have already been formed for this hackathon. Formation cannot be triggered again.",
      });
    }


    // All remaining validation and the full
    // formation algorithm run inside the service.
    // If anything fails, the service throws an
    // error with a statusCode property attached,
    // which we catch below and forward to the client.
    const result = await runFormTeams(hackathonId);

    // ------------------------------------------
    // Step 4: Return the result
    // ------------------------------------------
    res.status(201).json({
      success: true,
      message:
        result.message ||
        `Team formation complete. ${result.totalTeams} team(s) created from ${result.totalStudents} student(s).`,
      totalStudents: result.totalStudents,
      totalTeams: result.totalTeams,
      averageTeamSize: result.averageTeamSize,
      teamsCreated: result.teamsCreated,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get all teams for a hackathon
// @route   GET /api/teams/:hackathonId
// @access  Private — Organizer (owner) or assigned Judge
// =============================================
const getHackathonTeams = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // Step 1: Verify hackathon exists
    // ------------------------------------------
    const hackathon = await Hackathon.findById(hackathonId);

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found",
      });
    }

    // ------------------------------------------
    // Step 2: Role-based access check
    // ------------------------------------------
    // Two roles can view teams, but with different
    // verification requirements:
    //
    //   Organizer → must OWN the hackathon
    //               (hackathon.organizer === req.user._id)
    //
    //   Judge     → must be ASSIGNED to the hackathon
    //               (req.user._id in hackathon.assignedJudges)
    //
    // If neither condition is met, return 403.
    const isOrganizer =
      req.user.role === "organizer" &&
      hackathon.organizer.toString() === req.user._id.toString();

    // .some() checks if req.user._id exists anywhere
    // in the assignedJudges array.
    // We use .toString() for the same ObjectId
    // comparison reason as ownership checks.
    const isAssignedJudge =
      req.user.role === "judge" &&
      hackathon.assignedJudges.some(
        (judgeId) => judgeId.toString() === req.user._id.toString()
      );

    if (!isOrganizer && !isAssignedJudge) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the hackathon's Organizer or an assigned Judge can view teams.",
      });
    }

    // ------------------------------------------
    // Step 3: Fetch and return all teams
    // ------------------------------------------
    // Populate members with the fields the frontend
    // and AI formation service display or use.
    const teamFilter = { hackathon: hackathonId };
    if (isAssignedJudge) {
      teamFilter.status = { $ne: "eliminated" };
    }

    const teams = await Team.find(teamFilter)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .sort({ teamNumber: 1 }); // Return in team number order

    res.status(200).json({
      success: true,
      count: teams.length,
      teams,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Get the logged-in student's team
// @route   GET /api/teams/my/:hackathonId
// @access  Private — Student only
// =============================================
const getMyTeam = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    // ------------------------------------------
    // Step 1: Find the student's registration
    // for this hackathon
    // ------------------------------------------
    // The team reference is stored on the Registration
    // document (set by teamFormationService).
    // We find the student's active registration
    // and check if a team has been assigned yet.
    const registration = await Registration.findOne({
      student: req.user._id,
      hackathon: hackathonId,
      status: "registered",
    }).populate("team"); // Expand the team ObjectId → Team document

    // ------------------------------------------
    // Step 2: Verify the student is registered
    // ------------------------------------------
    if (!registration) {
      return res.status(404).json({
        success: false,
        message: "You are not registered for this hackathon",
      });
    }

    // ------------------------------------------
    // Step 3: Check if teams have been formed yet
    // ------------------------------------------
    // If the Organizer has not triggered team
    // formation yet, registration.team will be null.
    if (!registration.team) {
      return res.status(200).json({
        success: true,
        message: "Teams have not been formed yet. Please check back later.",
        team: null,
      });
    }

    // ------------------------------------------
    // Step 4: Populate and return the team
    // ------------------------------------------
    // Fetch the full team document with all members
    // populated so the student can see their teammates.
    const team = await Team.findById(registration.team._id).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );

    res.status(200).json({
      success: true,
      team,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Finalize an individual team
// @route   PATCH /api/teams/:hackathonId/:teamId/finalize
// @access  Private — Organizer (owner)
// =============================================
const finalizeTeam = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized. Only the organizer can finalize teams.",
      });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );

    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    if (team.status === "active") {
      return res.status(200).json({
        success: true,
        message: `Team "${team.teamName}" is already finalized.`,
        team,
      });
    }

    team.status = "active";
    await team.save();

    await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });

    res.status(200).json({
      success: true,
      message: `Team "${team.teamName}" has been successfully finalized.`,
      team,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Bulk finalize teams for a hackathon
// @route   POST /api/teams/:hackathonId/finalize
// @access  Private — Organizer (owner)
// =============================================
const finalizeTeams = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { teamIds } = req.body || {};

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized. Only the organizer can finalize teams.",
      });
    }

    const query = { hackathon: hackathonId };
    if (Array.isArray(teamIds) && teamIds.length > 0) {
      query._id = { $in: teamIds };
    }

    const result = await Team.updateMany(
      { ...query, status: "forming" },
      { $set: { status: "active" } }
    );

    await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });

    const teams = await Team.find({ hackathon: hackathonId })
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .sort({ teamNumber: 1 });

    res.status(200).json({
      success: true,
      message: `Finalized ${result.modifiedCount} team(s).`,
      modifiedCount: result.modifiedCount,
      teams,
    });
  } catch (error) {
    next(error);
  }
};


// Export all controller functions
module.exports = {
  formTeams,
  getHackathonTeams,
  getMyTeam,
  finalizeTeam,
  finalizeTeams,
};

