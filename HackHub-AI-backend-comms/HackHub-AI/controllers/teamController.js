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
    // and leader populated so the student can see their teammates.
    const team = await Team.findById(registration.team._id)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    const leaderId = team ? team.getLeaderId() : null;
    const isLeader = Boolean(leaderId && leaderId.toString() === req.user._id.toString());

    res.status(200).json({
      success: true,
      team,
      isLeader,
      leaderId,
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

    if (team.status === "active" || team.isFinalized) {
      team.isFinalized = true;
      if (!team.finalizedAt) team.finalizedAt = new Date();
      await team.save();
      return res.status(200).json({
        success: true,
        message: `Team "${team.teamName}" is already finalized.`,
        team,
      });
    }

    team.status = "active";
    team.isFinalized = true;
    team.finalizedAt = new Date();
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
      { $set: { status: "active", isFinalized: true, finalizedAt: new Date() } }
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


// =============================================
// @desc    Change / transfer team leader
// @route   PATCH /api/teams/:hackathonId/:teamId/leader
// @access  Private — Current Team Leader, Organizer (owner), or Admin
// =============================================
const changeTeamLeader = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { newLeaderId } = req.body;

    if (!newLeaderId) {
      return res.status(400).json({
        success: false,
        message: "New leader ID is required.",
      });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );

    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    // Determine current leader ID
    const currentLeaderId = team.getLeaderId();
    const isCurrentLeader = currentLeaderId && currentLeaderId === req.user._id.toString();
    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    // Authorization guard: Only current Team Leader, Organizer, or Admin
    if (!isCurrentLeader && !isOrganizer) {
      return res.status(403).json({
        success: false,
        message:
          "Not authorized. Only the current Team Leader or the hackathon organizer can change team leadership.",
      });
    }

    // Verify new leader is actually an active member of this team
    const isMember = (team.members || []).some(
      (m) => (m._id ? m._id.toString() : m.toString()) === newLeaderId.toString()
    );

    if (!isMember) {
      return res.status(400).json({
        success: false,
        message: "The new leader must be an active member of this team.",
      });
    }

    // If new leader is already the current leader, no-op
    if (currentLeaderId === newLeaderId.toString()) {
      return res.status(200).json({
        success: true,
        message: "User is already the team leader.",
        team,
      });
    }

    const User = require("../models/User");
    const [oldLeaderUser, newLeaderUser] = await Promise.all([
      currentLeaderId ? User.findById(currentLeaderId).select("name email") : null,
      User.findById(newLeaderId).select("name email"),
    ]);

    // Apply authoritative leader change
    team.leader = newLeaderId;
    team.createdBy = newLeaderId; // Backwards compatibility
    await team.save();

    // Notify new leader, former leader, and teammates
    try {
      const { notify } = require("../services/notificationService");
      // Notify new leader
      await notify({
        recipient: newLeaderId,
        hackathon: hackathonId,
        type: "leader_transferred",
        title: "You are now Team Leader!",
        body: `You have been designated as the Team Leader for "${team.teamName}". You are now authorized to manage and submit round deliverables.`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
      });

      // Notify former leader if different
      if (currentLeaderId && currentLeaderId !== newLeaderId.toString()) {
        await notify({
          recipient: currentLeaderId,
          hackathon: hackathonId,
          type: "leader_transferred",
          title: "Team Leadership Transferred",
          body: `Team leadership for "${team.teamName}" has been transferred to ${newLeaderUser?.name || "a teammate"}. Your view is now read-only.`,
          actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
        });
      }

      // Notify other teammates
      for (const m of team.members) {
        const mId = m._id ? m._id.toString() : m.toString();
        if (mId !== newLeaderId.toString() && mId !== currentLeaderId) {
          await notify({
            recipient: mId,
            hackathon: hackathonId,
            type: "leader_transferred",
            title: "Team Leader Updated",
            body: `${newLeaderUser?.name || "A teammate"} is now the Team Leader for "${team.teamName}".`,
            actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
          });
        }
      }
    } catch (nErr) {
      console.warn("[teamController] Leader transfer notify note:", nErr.message);
    }

    const updatedTeam = await Team.findById(teamId)
      .populate("leader", "name email skills")
      .populate("members", "name email skills interests preferredDomain experienceLevel");

    res.status(200).json({
      success: true,
      message: `Team leadership successfully transferred to ${newLeaderUser?.name || "new leader"}.`,
      team: updatedTeam,
      leader: newLeaderUser,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Add a team member before finalization
// @route   POST /api/teams/:hackathonId/:teamId/members
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const addTeamMember = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { email } = req.body;

    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: "Member email is required." });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    // Role check: Only Team Leader, Organizer, or Admin
    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isLeader && !isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Only the Team Leader can manage team membership.",
      });
    }

    // Lock check: Must NOT be finalized
    if (team.isFinalized || team.status === "active" || hackathon.teamsFormed) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Finalized teams cannot modify their member roster.",
      });
    }

    // Max team size check
    if (team.members.length >= hackathon.maxTeamSize) {
      return res.status(400).json({
        success: false,
        message: `Team has reached the maximum allowed size of ${hackathon.maxTeamSize} members.`,
      });
    }

    // Find student by email
    const User = require("../models/User");
    const candidate = await User.findOne({ email: email.trim().toLowerCase(), role: "student" });
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: `No student account found with email "${email}". They must register for HackHub first.`,
      });
    }

    // Check if already in this team
    const alreadyInTeam = team.members.some(
      (m) => (m._id ? m._id.toString() : m.toString()) === candidate._id.toString()
    );
    if (alreadyInTeam) {
      return res.status(400).json({
        success: false,
        message: `${candidate.name} is already a member of this team.`,
      });
    }

    // Conflict check: Candidate must not be in another team for this hackathon
    const conflictTeam = await Team.findOne({
      hackathon: hackathonId,
      _id: { $ne: team._id },
      members: candidate._id,
    });
    if (conflictTeam) {
      return res.status(400).json({
        success: false,
        message: `${candidate.name} is already registered with another team ("${conflictTeam.teamName}") for this hackathon.`,
      });
    }

    // Add member
    team.members.push(candidate._id);
    team.membershipHistory.push({
      action: "add",
      actor: req.user._id,
      affectedMember: candidate._id,
      timestamp: new Date(),
    });
    await team.save();

    // Link/update candidate's registration if exists or create draft
    let candidateReg = await Registration.findOne({ student: candidate._id, hackathon: hackathonId });
    if (candidateReg) {
      candidateReg.team = team._id;
      candidateReg.teamFormationMode = "existing_team";
      if (team.isPaid && team.payment) {
        candidateReg.payment = team.payment;
        candidateReg.currentStep = "confirmation";
      }
      await candidateReg.save();
    } else {
      await Registration.create({
        student: candidate._id,
        hackathon: hackathonId,
        status: "draft",
        team: team._id,
        teamFormationMode: "existing_team",
        currentStep: team.isPaid || hackathon.registrationFee <= 0 ? "confirmation" : "payment",
        payment: team.isPaid && team.payment ? team.payment : null,
      });
    }

    // Notify new member
    try {
      const { notify } = require("../services/notificationService");
      await notify({
        recipient: candidate._id,
        hackathon: hackathonId,
        type: "team_invitation",
        title: "Added to Team",
        body: `You were added to team "${team.teamName}" for ${hackathon.title}.`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
      });
    } catch (_) {}

    const updatedTeam = await Team.findById(teamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    res.status(200).json({
      success: true,
      message: `${candidate.name} has been added to the team.`,
      team: updatedTeam,
      addedMember: candidate,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Remove a team member before finalization
// @route   DELETE /api/teams/:hackathonId/:teamId/members/:memberId
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const removeTeamMember = async (req, res, next) => {
  try {
    const { hackathonId, teamId, memberId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    // Role check: Only Team Leader, Organizer, or Admin
    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isLeader && !isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Only the Team Leader can manage team membership.",
      });
    }

    // Lock check: Must NOT be finalized
    if (team.isFinalized || team.status === "active" || hackathon.teamsFormed) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Finalized teams cannot modify their member roster.",
      });
    }

    // Cannot remove leader without transferring leadership first
    if (leaderId && leaderId.toString() === memberId.toString()) {
      return res.status(400).json({
        success: false,
        message: "Cannot remove the Team Leader. Please transfer team leadership before removing this member.",
      });
    }

    // Verify member exists in team
    const memberIndex = team.members.findIndex(
      (m) => (m._id ? m._id.toString() : m.toString()) === memberId.toString()
    );
    if (memberIndex === -1) {
      return res.status(404).json({
        success: false,
        message: "Member not found in this team.",
      });
    }

    team.members.splice(memberIndex, 1);
    team.membershipHistory.push({
      action: "remove",
      actor: req.user._id,
      affectedMember: memberId,
      timestamp: new Date(),
    });
    await team.save();

    // Unlink member's registration
    await Registration.findOneAndUpdate(
      { student: memberId, hackathon: hackathonId },
      { $set: { team: null } }
    );

    // Notify removed member
    try {
      const { notify } = require("../services/notificationService");
      await notify({
        recipient: memberId,
        hackathon: hackathonId,
        type: "team_update",
        title: "Removed from Team",
        body: `You were removed from team "${team.teamName}".`,
      });
    } catch (_) {}

    const updatedTeam = await Team.findById(teamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    res.status(200).json({
      success: true,
      message: `Member removed from the team.`,
      team: updatedTeam,
      removedMemberId: memberId,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Replace a team member before finalization
// @route   PUT /api/teams/:hackathonId/:teamId/members/replace
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const replaceTeamMember = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { oldMemberId, newMemberEmail } = req.body;

    if (!oldMemberId || !newMemberEmail || !newMemberEmail.trim()) {
      return res.status(400).json({
        success: false,
        message: "Both oldMemberId and newMemberEmail are required.",
      });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    // Role check: Only Team Leader, Organizer, or Admin
    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isLeader && !isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Only the Team Leader can manage team membership.",
      });
    }

    // Lock check: Must NOT be finalized
    if (team.isFinalized || team.status === "active" || hackathon.teamsFormed) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Finalized teams cannot modify their member roster.",
      });
    }

    // Cannot replace leader directly
    if (leaderId && leaderId.toString() === oldMemberId.toString()) {
      return res.status(400).json({
        success: false,
        message: "Cannot replace the Team Leader directly. Please transfer leadership first.",
      });
    }

    // Check old member is in team
    const oldIndex = team.members.findIndex(
      (m) => (m._id ? m._id.toString() : m.toString()) === oldMemberId.toString()
    );
    if (oldIndex === -1) {
      return res.status(404).json({
        success: false,
        message: "Existing member to replace was not found in this team.",
      });
    }

    // Find new student
    const User = require("../models/User");
    const newStudent = await User.findOne({
      email: newMemberEmail.trim().toLowerCase(),
      role: "student",
    });
    if (!newStudent) {
      return res.status(404).json({
        success: false,
        message: `No student account found with email "${newMemberEmail}". They must register for HackHub first.`,
      });
    }

    // Conflict checks
    const alreadyInTeam = team.members.some(
      (m) => (m._id ? m._id.toString() : m.toString()) === newStudent._id.toString()
    );
    if (alreadyInTeam) {
      return res.status(400).json({
        success: false,
        message: `${newStudent.name} is already a member of this team.`,
      });
    }

    const conflictTeam = await Team.findOne({
      hackathon: hackathonId,
      _id: { $ne: team._id },
      members: newStudent._id,
    });
    if (conflictTeam) {
      return res.status(400).json({
        success: false,
        message: `${newStudent.name} is already registered with another team ("${conflictTeam.teamName}") for this hackathon.`,
      });
    }

    // Replace
    team.members[oldIndex] = newStudent._id;
    team.membershipHistory.push({
      action: "replace",
      actor: req.user._id,
      affectedMember: newStudent._id,
      previousMember: oldMemberId,
      timestamp: new Date(),
    });
    await team.save();

    // Update registrations
    await Registration.findOneAndUpdate(
      { student: oldMemberId, hackathon: hackathonId },
      { $set: { team: null } }
    );
    let newReg = await Registration.findOne({ student: newStudent._id, hackathon: hackathonId });
    if (newReg) {
      newReg.team = team._id;
      newReg.teamFormationMode = "existing_team";
      if (team.isPaid && team.payment) {
        newReg.payment = team.payment;
        newReg.currentStep = "confirmation";
      }
      await newReg.save();
    } else {
      await Registration.create({
        student: newStudent._id,
        hackathon: hackathonId,
        status: "draft",
        team: team._id,
        teamFormationMode: "existing_team",
        currentStep: team.isPaid || hackathon.registrationFee <= 0 ? "confirmation" : "payment",
        payment: team.isPaid && team.payment ? team.payment : null,
      });
    }

    // Notify
    try {
      const { notify } = require("../services/notificationService");
      await notify({
        recipient: oldMemberId,
        hackathon: hackathonId,
        type: "team_update",
        title: "Team Roster Updated",
        body: `You were replaced in team "${team.teamName}".`,
      });
      await notify({
        recipient: newStudent._id,
        hackathon: hackathonId,
        type: "team_invitation",
        title: "Added to Team",
        body: `You were added to team "${team.teamName}" for ${hackathon.title}.`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
      });
    } catch (_) {}

    const updatedTeam = await Team.findById(teamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    res.status(200).json({
      success: true,
      message: `${newStudent.name} has replaced the member in the team.`,
      team: updatedTeam,
      newMember: newStudent,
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
  changeTeamLeader,
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
};

