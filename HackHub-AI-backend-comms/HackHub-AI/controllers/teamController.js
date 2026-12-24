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
const User = require("../models/User");
const ProblemStatement = require("../models/ProblemStatement");
const AuditLog = require("../models/AuditLog");
const { sendMemberRemovedEmail, sendTeamInvitationEmail } = require("../services/emailService");
const { notify } = require("../services/notificationService");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const {
  joinByInviteCode,
  validateTeammate,
  validateInviteCode,
  isTeamFinalizedLock,
} = require("../services/registrationWizardService");
const {
  resolveMatchingPool,
  generateAiTeamProposals,
  recalculateProposedTeam,
  applyAcceptedProposals,
} = require("../services/aiTeamMatchingService");
const { getFrontendUrl } = require("../utils/frontendUrl");

// The service contains legacy team formation logic.
const { formTeams: runFormTeams, assertTeamFormationStageActive } = require("../services/teamFormationService");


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

    // Delegate to the idempotent, unified team formation service.
    // Re-running is safe: it never creates duplicate teams or memberships
    // and accounts for any newly-eligible unassigned solo registrations.
    const result = await runFormTeams(hackathonId, {
      actorId: req.user._id,
      includeSingleMemberCreatedTeams: Boolean(req.body?.includeSingleMemberCreatedTeams),
    });

    // ------------------------------------------
    // Step 4: Return the result
    // ------------------------------------------
    res.status(result.alreadyFormed ? 200 : 201).json({
      success: true,
      message:
        result.message ||
        `Team formation complete. ${result.totalTeams} team(s) created from ${result.totalStudents} student(s).`,
      alreadyFormed: Boolean(result.alreadyFormed),
      totalStudents: result.totalStudents,
      totalTeams: result.totalTeams,
      existingTeamsCount: result.existingTeamsCount,
      totalTeamsOverall: result.totalTeamsOverall,
      totalParticipants: result.totalParticipants,
      averageTeamSize: result.averageTeamSize,
      pendingParticipants: result.pendingParticipants || [],
      unmatchedCount: result.unmatchedCount || 0,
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
    // Also check direct membership fallback if registration.team wasn't linked yet.
    let teamId = registration.team ? (registration.team._id || registration.team) : null;
    if (!teamId) {
      const fallbackTeam = await Team.findOne({
        hackathon: hackathonId,
        $or: [{ members: req.user._id }, { leader: req.user._id }, { createdBy: req.user._id }],
      });
      if (fallbackTeam) {
        teamId = fallbackTeam._id;
        registration.team = fallbackTeam._id;
        await registration.save().catch(() => {});
      }
    }

    if (!teamId) {
      return res.status(200).json({
        success: true,
        message: "Teams have not been formed yet. Please check back later.",
        team: null,
      });
    }

    // ------------------------------------------
    // Step 4: Populate and return the team
    // ------------------------------------------
    // Fetch the full team document with all members,
    // leader, and assignedProblem populated so the student can see their teammates and problem statement.
    let team = await Team.findById(teamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills")
      .populate("assignedProblem", "title code description domain requiredSkills difficulty constraints expectedOutcome");

    // Safe backward-compatible recovery for existing teams without codes
    if (team && (!team.inviteCode || !/^\d{6}$/.test(String(team.inviteCode).trim()))) {
      const hackathon = await Hackathon.findById(hackathonId).select("maxTeamSize");
      const isRosterEligible = !team.isFinalized && team.status !== "finalized" && (!team.members || team.members.length < (hackathon?.maxTeamSize || 4));
      const newCode = await generateUniqueInviteCode(hackathonId);
      const updated = await Team.findOneAndUpdate(
        {
          _id: team._id,
          $or: [
            { inviteCode: null },
            { inviteCode: { $exists: false } },
            { inviteCode: "" },
            { inviteCode: { $not: /^\d{6}$/ } },
          ],
        },
        {
          $set: {
            inviteCode: newCode,
            inviteCodeStatus: isRosterEligible ? "active" : "revoked",
            inviteCodeCreatedAt: new Date(),
          },
        },
        { new: true }
      )
        .populate("members", "name email skills interests preferredDomain experienceLevel")
        .populate("leader", "name email skills")
        .populate("assignedProblem", "title code description domain requiredSkills difficulty constraints expectedOutcome");

      if (updated) {
        team = updated;
      }
    }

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

    assertTeamFormationStageActive(hackathon);

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
      "members",
      "name email skills interests preferredDomain experienceLevel"
    );

    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    if (team.isFinalized === true) {
      if (!team.finalizedAt) {
        team.finalizedAt = new Date();
        await team.save();
      }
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

    const remainingUnfinalized = await Team.countDocuments({
      hackathon: hackathonId,
      isFinalized: { $ne: true },
      status: { $nin: ["eliminated", "disqualified"] },
    });
    if (remainingUnfinalized === 0) {
      await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });
    }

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

    assertTeamFormationStageActive(hackathon);

    const query = { hackathon: hackathonId };
    if (Array.isArray(teamIds) && teamIds.length > 0) {
      query._id = { $in: teamIds };
    }

    const result = await Team.updateMany(
      { ...query, isFinalized: { $ne: true }, status: { $nin: ["eliminated", "disqualified"] } },
      { $set: { status: "active", isFinalized: true, finalizedAt: new Date() } }
    );

    const remainingUnfinalized = await Team.countDocuments({
      hackathon: hackathonId,
      isFinalized: { $ne: true },
      status: { $nin: ["eliminated", "disqualified"] },
    });
    if (remainingUnfinalized === 0) {
      await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: true });
    }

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

    // Lock check: Once finalized, ordinary leader cannot change leadership
    if (!isOrganizer && isTeamFinalizedLock(team, hackathon)) {
      return res.status(400).json({
        success: false,
        message: "Team leadership changes are locked. Finalized teams cannot modify team leadership.",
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
// @desc    Add a team member before finalization (Requirement 1 & 2)
// @route   POST /api/teams/:hackathonId/:teamId/members
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const addTeamMember = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const email = req.body.email || req.body.recipientEmail;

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
    if (isTeamFinalizedLock(team, hackathon)) {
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

    const normalizedEmail = email.trim().toLowerCase();

    // Prevent team leader adding themselves
    if (req.user.email && req.user.email.toLowerCase() === normalizedEmail) {
      return res.status(400).json({
        success: false,
        message: "You cannot add yourself as a teammate (you are already the team leader).",
      });
    }

    // Find student by email (Requirement 1)
    const candidate = await User.findOne({ email: normalizedEmail, role: "student" });
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
      });
    }

    if (candidate._id.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: "You cannot add yourself as a teammate (you are already the team leader).",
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
      reason: req.body?.reason || "Added by team leader",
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

    // Record in AuditLog
    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_MEMBER_ADDED",
        details: {
          teamId: team._id,
          teamName: team.teamName,
          addedMemberId: candidate._id,
          addedMemberEmail: candidate.email,
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    // Notify new member
    try {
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
// @desc    Remove a team member before finalization (Requirement 2 & 5)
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
    if (isTeamFinalizedLock(team, hackathon)) {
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

    const removedMemberDoc = team.members[memberIndex];
    const userDoc = await User.findById(memberId);
    const participantName = userDoc?.name || removedMemberDoc?.name || "Participant";
    const participantEmail = userDoc?.email || removedMemberDoc?.email;

    team.members.splice(memberIndex, 1);
    team.membershipHistory.push({
      action: "remove",
      actor: req.user._id,
      affectedMember: memberId,
      timestamp: new Date(),
      reason: req.body?.reason || "Removed by team leader",
    });
    await team.save();

    // Unlink member's registration without deleting account or registration history
    await Registration.findOneAndUpdate(
      { student: memberId, hackathon: hackathonId },
      { $set: { team: null } }
    );

    // Send removal email notification (Requirement 5)
    let emailResult = { status: "skipped" };
    if (participantEmail) {
      try {
        emailResult = await sendMemberRemovedEmail({
          toEmail: participantEmail,
          participantName,
          teamName: team.teamName,
          hackathonName: hackathon.title,
        });
      } catch (err) {
        console.error(`[teamController] Email dispatch failed: ${err.message}`);
        emailResult = { status: "failed", error: err.message };
      }
    }

    // Audit Log (Requirement 5 Auditability)
    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_MEMBER_REMOVED",
        details: {
          hackathonId,
          teamId: team._id,
          removedParticipantId: memberId,
          actorId: req.user._id,
          timestamp: new Date(),
          reason: req.body?.reason || "Removed by team leader",
          notificationStatus: emailResult?.status === "sent" ? "delivered" : emailResult?.status || "failed",
          recipientEmail: participantEmail,
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    // In-app notification
    try {
      await notify({
        recipient: memberId,
        hackathon: hackathonId,
        type: "team_update",
        title: "Removed from Team",
        body: `You were removed from team "${team.teamName}" for ${hackathon.title}.`,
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
      notificationStatus: emailResult?.status === "sent" ? "delivered" : "failed",
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Replace a team member before finalization (Requirement 2 & 4C)
// @route   PUT /api/teams/:hackathonId/:teamId/members/replace
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const replaceTeamMember = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { oldMemberId, newMemberEmail, reason } = req.body;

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

    // Role check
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

    // Lock check & Organizer Override (Requirement 4C)
    const isLocked = isTeamFinalizedLock(team, hackathon);
    if (isLocked) {
      if (!isOrganizer) {
        return res.status(400).json({
          success: false,
          message: "Team membership is locked. Finalized teams cannot modify their member roster.",
        });
      }
      // Organizer emergency override requires an explicit reason
      if (!reason || !reason.trim()) {
        return res.status(400).json({
          success: false,
          message: "An authorized reason is required for an organizer emergency override after finalization.",
        });
      }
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

    // Find new student (Requirement 1)
    const normalizedNewEmail = newMemberEmail.trim().toLowerCase();
    const newStudent = await User.findOne({
      email: normalizedNewEmail,
      role: "student",
    });
    if (!newStudent) {
      return res.status(404).json({
        success: false,
        message: "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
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
      reason: reason || "Replaced by team leader",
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

    // Send email notification to replaced member (Requirement 5)
    const oldUserDoc = await User.findById(oldMemberId);
    if (oldUserDoc?.email) {
      try {
        await sendMemberRemovedEmail({
          toEmail: oldUserDoc.email,
          participantName: oldUserDoc.name,
          teamName: team.teamName,
          hackathonName: hackathon.title,
        });
      } catch (_) {}
    }

    // Audit log
    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: isLocked && isOrganizer ? "ORGANIZER_OVERRIDE" : "TEAM_MEMBER_REPLACED",
        details: {
          type: isLocked && isOrganizer ? "REPLACE_MEMBER_POST_FINALIZATION" : "REPLACE_MEMBER",
          teamId: team._id,
          teamName: team.teamName,
          oldMemberId,
          newMemberId: newStudent._id,
          reason: reason || "Teammate replaced",
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    // In-app notifications
    try {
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

// =============================================
// @desc    Invite a teammate through email (Dual Invitation System)
// @route   POST /api/teams/:hackathonId/:teamId/invite
//          POST /api/teams/:hackathonId/invite
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const inviteTeammateByEmail = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    let { teamId } = req.params;
    const email = req.body.email || req.body.recipientEmail;

    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: "Teammate email is required." });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({ success: false, message: "Please provide a valid email address." });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    // Resolve team
    let team = null;
    if (teamId) {
      team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate(
        "members",
        "name email skills interests preferredDomain experienceLevel"
      );
    } else {
      team = await Team.findOne({
        hackathon: hackathonId,
        $or: [{ leader: req.user._id }, { createdBy: req.user._id }, { members: req.user._id }],
      }).populate("members", "name email skills interests preferredDomain experienceLevel");
      if (team) {
        teamId = team._id.toString();
      }
    }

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
        message: "Only the Team Leader can invite teammates.",
      });
    }

    // Lock check: Must NOT be finalized
    if (isTeamFinalizedLock(team, hackathon)) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Finalized teams cannot invite new members.",
      });
    }

    // Max team size check
    const currentMemberCount = Array.isArray(team.members) ? team.members.length : 0;
    if (currentMemberCount >= hackathon.maxTeamSize) {
      return res.status(400).json({
        success: false,
        message: `Team has reached the maximum allowed size of ${hackathon.maxTeamSize} members.`,
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Prevent team leader adding/inviting themselves
    if (req.user.email && req.user.email.toLowerCase() === normalizedEmail) {
      return res.status(400).json({
        success: false,
        message: "You cannot invite yourself (you are already the team leader).",
      });
    }

    // Find student by email: User must be registered on HackHub
    const candidate = await User.findOne({ email: normalizedEmail, role: "student" });
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "This email is not registered on HackHub. Ask your teammate to create an account before inviting them.",
      });
    }

    if (candidate._id.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: "You cannot invite yourself (you are already the team leader).",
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

    // Check for existing active/pending invitation to prevent duplicate invitations
    const existingInvite = (team.invitations || []).find(
      (inv) =>
        inv.status === "pending" &&
        (inv.recipientEmail === normalizedEmail ||
          (inv.recipient && inv.recipient.toString() === candidate._id.toString()))
    );
    if (existingInvite) {
      return res.status(400).json({
        success: false,
        message: `An active invitation has already been sent to ${candidate.email}.`,
      });
    }

    // Ensure team has a valid active 6-digit invite code
    if (!team.inviteCode || team.inviteCodeStatus !== "active") {
      team.inviteCode = await generateUniqueInviteCode(hackathonId);
      team.inviteCodeStatus = "active";
      team.inviteCodeCreatedAt = new Date();
    }

    // Send the invitation email using existing email service
    const joinUrl = `${getFrontendUrl()}/student/hackathons/${hackathonId}/register`;

    const emailResult = await sendTeamInvitationEmail({
      toEmail: candidate.email,
      participantName: candidate.name,
      teamLeaderName: req.user.name,
      teamName: team.teamName,
      hackathonName: hackathon.title,
      teamInviteCode: team.inviteCode,
      joinUrl,
    });

    if (
      emailResult &&
      emailResult.status === "failed" &&
      emailResult.provider !== "none" &&
      emailResult.provider !== "unconfigured"
    ) {
      return res.status(500).json({
        success: false,
        message: "Failed to send invitation email via provider. Please try again later.",
        error: emailResult.error || "Email delivery failed",
      });
    }

    // Record invitation in team.invitations
    if (!team.invitations) {
      team.invitations = [];
    }
    const invitationDoc = {
      recipientEmail: normalizedEmail,
      recipient: candidate._id,
      recipientName: candidate.name,
      status: "pending",
      inviteCode: team.inviteCode,
      invitedBy: req.user._id,
      sentAt: new Date(),
      emailStatus: emailResult?.status || "sent",
      emailMessageId: emailResult?.messageId || null,
    };
    team.invitations.push(invitationDoc);
    await team.save();

    // In-app notification
    try {
      await notify({
        recipient: candidate._id,
        hackathon: hackathonId,
        type: "team_invitation",
        title: `Team Invitation: ${team.teamName}`,
        body: `${req.user.name} has invited you to join "${team.teamName}" for ${hackathon.title}. Your 6-digit invite code is: ${team.inviteCode}`,
        actionUrl: `/student/hackathons/${hackathonId}/register`,
      });
    } catch (_) {}

    // Record in AuditLog
    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_INVITATION_SENT",
        details: {
          teamId: team._id,
          teamName: team.teamName,
          recipientId: candidate._id,
          recipientEmail: candidate.email,
          inviteCode: team.inviteCode,
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    const updatedTeam = await Team.findById(team._id)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    res.status(200).json({
      success: true,
      message: `Invitation Sent Successfully. An invitation containing the team code has been sent to ${candidate.email}.`,
      inviteCode: team.inviteCode,
      invitation: invitationDoc,
      team: updatedTeam,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Update team name before finalization
// @route   PATCH /api/teams/:hackathonId/:teamId/name
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const updateTeamName = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const { teamName } = req.body;

    if (!teamName || !teamName.trim()) {
      return res.status(400).json({ success: false, message: "Team name cannot be empty." });
    }

    const trimmedName = teamName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      return res.status(400).json({ success: false, message: "Team name must be between 2 and 50 characters." });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found" });
    }

    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isLeader && !isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Only the Team Leader or Organizer can edit the team name.",
      });
    }

    const isLockedByFinalization = Boolean(team.isFinalized);
    const isStageLocked = ["problem_allocation", "hackathon_active", "evaluation", "results", "completed"].includes(
      hackathon.lifecycleStage
    );

    if (isLockedByFinalization || isStageLocked) {
      return res.status(400).json({
        success: false,
        message: "Team details are locked. Finalized teams cannot change their name.",
      });
    }

    // Name uniqueness check within hackathon
    const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const duplicate = await Team.findOne({
      hackathon: hackathonId,
      _id: { $ne: team._id },
      teamName: { $regex: new RegExp(`^${escapeRegex(trimmedName)}$`, "i") },
    });
    if (duplicate) {
      return res.status(400).json({
        success: false,
        message: `A team named "${trimmedName}" already exists in this hackathon. Please choose a different name.`,
      });
    }

    const previousName = team.teamName;
    team.teamName = trimmedName;
    team.isNamePending = false;
    team.namingStatus = "completed";
    await team.save();

    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_NAME_UPDATED",
        details: {
          teamId: team._id,
          previousName,
          newName: trimmedName,
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    const updatedTeam = await Team.findById(team._id)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    res.status(200).json({
      success: true,
      message: "Team name updated successfully.",
      team: updatedTeam,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Validate a teammate account (Requirement 1)
// @route   POST /api/teams/:hackathonId/validate-member
// @access  Private — Authenticated students / organizers
// =============================================
const validateMemberAccount = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const email = req.body.email || req.body.recipientEmail;
    const result = await validateTeammate(hackathonId, req.user._id, email);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Validate 6-digit invite code (Requirement 6)
// @route   POST /api/teams/:hackathonId/validate-code
// @access  Private — Student only
// =============================================
const validateCode = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { inviteCode, targetEmail, recipientEmail } = req.body;
    const result = await validateInviteCode(
      hackathonId,
      req.user._id,
      inviteCode,
      targetEmail || recipientEmail
    );
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Join team using 6-digit invite code (Requirement 6)
// @route   POST /api/teams/:hackathonId/join-by-code
// @access  Private — Student only
// =============================================
const joinTeamByCode = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { inviteCode, targetEmail, recipientEmail } = req.body;
    const result = await joinByInviteCode(
      hackathonId,
      req.user._id,
      inviteCode,
      targetEmail || recipientEmail
    );
    res.status(200).json({
      success: true,
      message: `Successfully joined team "${result.team.teamName}"!`,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Regenerate 6-digit invite code (Requirement 6C)
// @route   POST /api/teams/:hackathonId/:teamId/invite-code/regenerate
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const regenerateInviteCode = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
    if (!team) return res.status(404).json({ success: false, message: "Team not found" });

    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === "admin";
    let isHackathonOrganizer = false;
    if (req.user.role === "organizer") {
      const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
      isHackathonOrganizer = Boolean(hackathon && String(hackathon.organizer) === String(req.user._id));
    }

    if (!isLeader && !isHackathonOrganizer && !isAdmin) {
      return res.status(403).json({ success: false, message: "Only the Team Leader or Hackathon Organizer can regenerate the team code." });
    }

    if (team.isFinalized) {
      return res.status(400).json({ success: false, message: "Cannot regenerate code for a finalized team." });
    }

    const newCode = await generateUniqueInviteCode(hackathonId);
    team.inviteCode = newCode;
    team.inviteCodeStatus = "active";
    team.inviteCodeCreatedAt = new Date();
    await team.save();

    res.status(200).json({
      success: true,
      message: "New 6-digit invite code generated.",
      inviteCode: newCode,
      team,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Revoke invite code (Requirement 6C)
// @route   POST /api/teams/:hackathonId/:teamId/invite-code/revoke
// @access  Private — Team Leader, Organizer, or Admin
// =============================================
const revokeInviteCode = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
    if (!team) return res.status(404).json({ success: false, message: "Team not found" });

    const leaderId = team.getLeaderId();
    const isLeader = leaderId && leaderId.toString() === req.user._id.toString();
    const isAdmin = req.user.role === "admin";
    let isHackathonOrganizer = false;
    if (req.user.role === "organizer") {
      const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
      isHackathonOrganizer = Boolean(hackathon && String(hackathon.organizer) === String(req.user._id));
    }

    if (!isLeader && !isHackathonOrganizer && !isAdmin) {
      return res.status(403).json({ success: false, message: "Only the Team Leader or Hackathon Organizer can revoke the team code." });
    }

    if (team.isFinalized) {
      return res.status(400).json({ success: false, message: "Cannot revoke code for a finalized team." });
    }

    team.inviteCodeStatus = "revoked";
    await team.save();

    res.status(200).json({
      success: true,
      message: "Invite code revoked successfully.",
      team,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Get Hackathon Team Finalization Status (Requirement 4A)
// @route   GET /api/teams/:hackathonId/finalization-status
// @access  Private — Organizer, Assigned Judge, or Admin
// =============================================
const getFinalizationStatus = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    const uid = String(req.user?._id || "");
    const isAdmin = req.user?.role === "admin";
    const isOwner = String(hackathon.organizer) === uid;
    const isAssignedJudge =
      req.user?.role === "judge" &&
      (hackathon.assignedJudges || []).some((j) => String(j?._id || j) === uid);
    if (!isAdmin && !isOwner && !isAssignedJudge) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view finalization status for this hackathon.",
      });
    }

    const includeSingleMemberCreatedTeams = req.query?.includeSingleMemberCreatedTeams === "true";
    const [teams, poolData] = await Promise.all([
      Team.find({ hackathon: hackathonId })
        .populate("members", "name email skills technologyPreferences domainInterests preferredDomain experienceLevel")
        .populate("leader", "name email skills")
        .sort({ teamNumber: 1 }),
      resolveMatchingPool(hackathonId, { includeSingleMemberCreatedTeams }),
    ]);

    const totalTeams = teams.length;
    const finalizedCount = teams.filter((t) => t.isFinalized === true).length;
    const formingCount = teams.filter((t) => t.isFinalized !== true).length;

    let finalizationState = "not_started";
    if (totalTeams > 0 && finalizedCount === totalTeams) {
      finalizationState = "finalized";
    } else if (formingCount > 0 || finalizedCount > 0 || hackathon.lifecycleStage === "team_finalization") {
      finalizationState = "in_progress";
    }

    const eligibleSoloParticipants = (poolData.eligibleCandidates || []).map((c) => ({
      _id: c.userId,
      studentId: c.userId,
      name: c.name,
      email: c.email,
      preferredDomain: c.preferredDomain,
      skills: c.skills,
      experienceLevel: c.experienceLevel,
      role: c.primaryRole,
      sourceType: c.sourceType,
      currentTeamId: c.currentTeamId,
      currentTeamName: c.currentTeamName,
      teamFormationMode: c.teamFormationMode,
    }));

    const unassignedOnly = eligibleSoloParticipants.filter((c) => c.sourceType === "unassigned");

    res.status(200).json({
      success: true,
      hackathon: {
        _id: hackathon._id,
        title: hackathon.title,
        lifecycleStage: hackathon.lifecycleStage,
        minTeamSize: hackathon.minTeamSize,
        maxTeamSize: hackathon.maxTeamSize,
        teamsFormed: hackathon.teamsFormed,
      },
      finalizationState,
      totalTeams,
      finalizedCount,
      formingCount,
      totalParticipants: poolData.registeredCount,
      multiMemberTeamsCount: poolData.multiMemberTeamsCount,
      soloTeamsCount: poolData.soloTeamsCount,
      unassignedCount: unassignedOnly.length,
      eligibleSoloCount: eligibleSoloParticipants.length,
      eligibleBreakdown: poolData.eligibleBreakdown,
      optionalSingleMemberCustomTeams: poolData.optionalSingleMemberCustomTeams,
      teams,
      unassignedParticipants: unassignedOnly,
      eligibleSoloParticipants,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Generate AI Team Formation Proposals (Requirement 4B)
// @route   POST /api/teams/:hackathonId/ai-proposals/generate
// @access  Private — Organizer only (must own hackathon)
// =============================================
const generateAiProposals = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { excludedMemberIds, includeSingleMemberCreatedTeams } = req.body || {};
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized. Only the organizer can generate team proposals." });
    }

    assertTeamFormationStageActive(hackathon);

    const result = await generateAiTeamProposals(hackathonId, {
      excludedMemberIds,
      includeSingleMemberCreatedTeams: Boolean(includeSingleMemberCreatedTeams),
      actorId: req.user._id,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Live Recalculate AI Proposed Team Composition & Score
// @route   POST /api/teams/:hackathonId/ai-proposals/recalculate
// @access  Private — Organizer only
// =============================================
const recalculateAiProposal = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { memberIds, teamName } = req.body;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized. Only the organizer can recalculate proposals." });
    }

    assertTeamFormationStageActive(hackathon);

    const result = await recalculateProposedTeam(hackathonId, memberIds, teamName);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Apply Accepted AI Team Proposals (Requirement 4B)
// @route   POST /api/teams/:hackathonId/ai-proposals/apply
// @access  Private — Organizer only
// =============================================
const applyAiProposals = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { acceptedProposals, includeSingleMemberCreatedTeams } = req.body;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized. Only the organizer can apply team proposals." });
    }

    assertTeamFormationStageActive(hackathon);

    const result = await applyAcceptedProposals(hackathonId, acceptedProposals, req.user._id, {
      includeSingleMemberCreatedTeams: Boolean(includeSingleMemberCreatedTeams),
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Finalize Complete Team Roster (Requirement 4)
// @route   POST /api/teams/:hackathonId/finalize-roster
// @access  Private — Organizer only
// =============================================
const finalizeRoster = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized. Only the organizer can finalize the roster." });
    }

    assertTeamFormationStageActive(hackathon);

    const minTeamSize = Number(hackathon.minTeamSize) >= 1 ? Number(hackathon.minTeamSize) : 2;
    const maxTeamSize = Math.max(minTeamSize, Number(hackathon.maxTeamSize) || 4);
    const teams = await Team.find({
      hackathon: hackathonId,
      status: { $nin: ["eliminated", "disqualified"] },
    });

    if (teams.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No eligible teams exist to finalize for this hackathon.",
      });
    }

    // Repeated finalization check (safe idempotent response)
    const pendingTeams = teams.filter((t) => !t.isFinalized);
    if (pendingTeams.length === 0) {
      const populated = await Team.find({
        hackathon: hackathonId,
        status: { $nin: ["eliminated", "disqualified"] },
      })
        .populate("members", "name email skills")
        .populate("leader", "name email")
        .sort({ teamNumber: 1 });
      return res.status(200).json({
        success: true,
        message: "All teams are already finalized and locked.",
        finalizedCount: 0,
        alreadyFinalized: true,
        teams: populated,
      });
    }

    // Validate every applicable team against configured minTeamSize and maxTeamSize
    const invalidTeams = [];
    for (const t of teams) {
      const count = (t.members || []).length;
      if (count < minTeamSize) {
        invalidTeams.push({
          _id: t._id.toString(),
          teamName: t.teamName,
          teamNumber: t.teamNumber,
          memberCount: count,
          minRequired: minTeamSize,
          maxAllowed: maxTeamSize,
          reason: `Team has ${count} member(s), minimum required is ${minTeamSize}`,
        });
      } else if (count > maxTeamSize) {
        invalidTeams.push({
          _id: t._id.toString(),
          teamName: t.teamName,
          teamNumber: t.teamNumber,
          memberCount: count,
          minRequired: minTeamSize,
          maxAllowed: maxTeamSize,
          reason: `Team has ${count} member(s), maximum allowed is ${maxTeamSize}`,
        });
      }
    }

    if (invalidTeams.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot finalize roster: ${invalidTeams.length} team(s) do not meet configured size constraints (${minTeamSize}-${maxTeamSize} members).`,
        invalidTeams,
      });
    }

    // All-or-nothing execution with runInTransaction
    const { runInTransaction } = require("../utils/transactionHelper");
    let modifiedCount = 0;

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};

      const updateRes = await Team.updateMany(
        {
          hackathon: hackathonId,
          status: { $nin: ["eliminated", "disqualified"] },
        },
        { $set: { isFinalized: true, status: "active", finalizedAt: new Date() } },
        opts
      );
      modifiedCount = updateRes.modifiedCount;

      hackathon.teamsFormed = true;
      await hackathon.save(opts);

      // Audit Log
      try {
        await AuditLog.create(
          [
            {
              hackathon: hackathonId,
              actor: req.user._id,
              action: "TEAM_FINALIZED",
              details: {
                finalizedCount: modifiedCount,
                totalTeams: teams.length,
              },
              timestamp: new Date(),
            },
          ],
          opts
        );
      } catch (auditErr) {
        console.warn("[finalizeRoster] Audit log note:", auditErr.message);
      }
    });

    const updatedTeams = await Team.find({ hackathon: hackathonId })
      .populate("members", "name email skills")
      .populate("leader", "name email")
      .sort({ teamNumber: 1 });

    res.status(200).json({
      success: true,
      message: `Team roster finalized successfully. ${modifiedCount} team(s) locked.`,
      finalizedCount: modifiedCount,
      teams: updatedTeams,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Reassign team member before finalization (Organizer action)
// @route   POST /api/teams/:hackathonId/reassign-member
// @access  Private — Organizer or Admin
// =============================================
const reassignTeamMember = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const { sourceTeamId, destinationTeamId, participantId, reason } = req.body;

    if (!sourceTeamId || !destinationTeamId || !participantId) {
      return res.status(400).json({
        success: false,
        message: "sourceTeamId, destinationTeamId, and participantId are required.",
      });
    }

    if (sourceTeamId.toString() === destinationTeamId.toString()) {
      return res.status(400).json({
        success: false,
        message: "Source and destination teams must be different.",
      });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Not authorized. Only the hackathon organizer can reassign participants.",
      });
    }

    // Terminal hackathon stages lock all team modifications
    if (["results", "completed"].includes(hackathon.lifecycleStage)) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Completed hackathons cannot reassign members.",
      });
    }

    assertTeamFormationStageActive(hackathon);

    const sourceTeam = await Team.findOne({ _id: sourceTeamId, hackathon: hackathonId });
    if (!sourceTeam) {
      return res.status(404).json({ success: false, message: "Source team not found in this hackathon." });
    }

    const destinationTeam = await Team.findOne({ _id: destinationTeamId, hackathon: hackathonId });
    if (!destinationTeam) {
      return res.status(404).json({ success: false, message: "Destination team not found in this hackathon." });
    }

    if (sourceTeam.isFinalized || destinationTeam.isFinalized) {
      return res.status(400).json({
        success: false,
        message: "Team membership is locked. Finalized teams cannot reassign members.",
      });
    }

    // Verify participant is in sourceTeam
    const isMemberOfSource = (sourceTeam.members || []).some(
      (m) => m.toString() === participantId.toString()
    );
    if (!isMemberOfSource) {
      return res.status(400).json({
        success: false,
        message: "Participant is not an active member of the source team.",
      });
    }

    // Verify destinationTeam capacity
    const maxTeamSize = hackathon.maxTeamSize || 4;
    if ((destinationTeam.members || []).length >= maxTeamSize) {
      return res.status(400).json({
        success: false,
        message: `Destination team "${destinationTeam.teamName}" has reached the maximum allowed size of ${maxTeamSize} members.`,
      });
    }

    // Verify participant is not already in destinationTeam
    const isAlreadyInDest = (destinationTeam.members || []).some(
      (m) => m.toString() === participantId.toString()
    );
    if (isAlreadyInDest) {
      return res.status(400).json({
        success: false,
        message: "Participant is already a member of the destination team.",
      });
    }

    const { runInTransaction } = require("../utils/transactionHelper");

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};

      // 1. Remove from source team
      sourceTeam.members = sourceTeam.members.filter(
        (m) => m.toString() !== participantId.toString()
      );

      // Handle source team leadership
      const sourceLeaderId = sourceTeam.getLeaderId ? sourceTeam.getLeaderId() : sourceTeam.leader;
      if (sourceLeaderId && sourceLeaderId.toString() === participantId.toString()) {
        if (sourceTeam.members.length > 0) {
          sourceTeam.leader = sourceTeam.members[0];
        } else {
          sourceTeam.leader = null;
        }
      }

      await sourceTeam.save(opts);

      // 2. Add to destination team
      destinationTeam.members.push(participantId);
      if (!destinationTeam.leader && destinationTeam.members.length > 0) {
        destinationTeam.leader = destinationTeam.members[0];
      }
      await destinationTeam.save(opts);

      // 3. Update Registration record
      await Registration.findOneAndUpdate(
        { hackathon: hackathonId, student: participantId },
        { team: destinationTeam._id, teamFormationMode: "existing_team" },
        opts
      );

      // 4. Audit Log
      try {
        await AuditLog.create(
          [
            {
              hackathon: hackathonId,
              actor: req.user._id,
              action: "TEAM_MEMBER_REASSIGNED",
              details: {
                participantId,
                sourceTeamId: sourceTeam._id,
                sourceTeamName: sourceTeam.teamName,
                destinationTeamId: destinationTeam._id,
                destinationTeamName: destinationTeam.teamName,
                reason: reason || "Organizer reassignment prior to finalization",
              },
              timestamp: new Date(),
            },
          ],
          opts
        );
      } catch (aErr) {
        console.warn("[reassignTeamMember] Audit log note:", aErr.message);
      }
    });

    // In-app notification to moved participant
    try {
      await notify({
        recipient: participantId,
        hackathon: hackathonId,
        type: "team_update",
        title: "Team Reassigned",
        body: `You were moved from team "${sourceTeam.teamName}" to "${destinationTeam.teamName}".`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
      });
    } catch (_) {}

    const updatedSource = await Team.findById(sourceTeamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    const updatedDest = await Team.findById(destinationTeamId)
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills");

    const allTeams = await Team.find({ hackathon: hackathonId })
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills")
      .sort({ teamNumber: 1 });

    res.status(200).json({
      success: true,
      message: `Participant successfully moved from "${sourceTeam.teamName}" to "${destinationTeam.teamName}".`,
      sourceTeam: updatedSource,
      destinationTeam: updatedDest,
      teams: allTeams,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Delete or disband empty team (0 members) prior to finalization
// @route   DELETE /api/teams/:hackathonId/:teamId/empty
// @access  Private — Organizer or Admin
// =============================================
const deleteEmptyTeam = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const isOrganizer =
      (req.user.role === "organizer" && hackathon.organizer.toString() === req.user._id.toString()) ||
      req.user.role === "admin";

    if (!isOrganizer) {
      return res.status(403).json({
        success: false,
        message: "Not authorized. Only the hackathon organizer can delete teams.",
      });
    }

    if (["results", "completed"].includes(hackathon.lifecycleStage)) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete team after hackathon completion.",
      });
    }

    assertTeamFormationStageActive(hackathon);

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
    if (!team) {
      return res.status(404).json({ success: false, message: "Team not found." });
    }

    if (team.isFinalized === true) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete a finalized team.",
      });
    }

    if ((team.members || []).length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete team "${team.teamName}" because it still has ${team.members.length} active member(s). Reassign or remove members first.`,
      });
    }

    await Team.deleteOne({ _id: teamId });

    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_DELETED",
        details: {
          teamId,
          teamName: team.teamName,
          teamNumber: team.teamNumber,
          reason: "Empty team removed by organizer prior to finalization",
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    const allTeams = await Team.find({ hackathon: hackathonId })
      .populate("members", "name email skills interests preferredDomain experienceLevel")
      .populate("leader", "name email skills")
      .sort({ teamNumber: 1 });

    res.status(200).json({
      success: true,
      message: `Empty team "${team.teamName}" was removed successfully.`,
      teamId,
      teams: allTeams,
    });
  } catch (error) {
    next(error);
  }
};

// =============================================
// @desc    Reopen / Unfinalize an individual team
// @route   PATCH /api/teams/:hackathonId/:teamId/unfinalize
// @access  Private — Organizer only
// =============================================
const unfinalizeTeam = async (req, res, next) => {
  try {
    const { hackathonId, teamId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return res.status(404).json({ success: false, message: "Hackathon not found" });

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized. Only the organizer can reopen finalized teams.",
      });
    }

    if (["results", "completed"].includes(hackathon.lifecycleStage)) {
      return res.status(400).json({
        success: false,
        message: "Cannot reopen teams after results have been published or hackathon completed.",
      });
    }

    assertTeamFormationStageActive(hackathon);

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId });
    if (!team) return res.status(404).json({ success: false, message: "Team not found" });

    if (!team.isFinalized) {
      return res.status(200).json({
        success: true,
        message: `Team "${team.teamName}" is already unfinalized and accepting eligible updates.`,
        team,
      });
    }

    team.isFinalized = false;
    team.finalizedAt = null;
    if (team.status === "active") {
      team.status = "forming";
    }
    await team.save();

    if (hackathon.teamsFormed) {
      await Hackathon.findByIdAndUpdate(hackathonId, { teamsFormed: false });
    }

    try {
      await AuditLog.create({
        hackathon: hackathonId,
        actor: req.user._id,
        action: "TEAM_UNFINALIZED",
        details: {
          teamId: team._id,
          teamName: team.teamName,
        },
        timestamp: new Date(),
      });
    } catch (_) {}

    res.status(200).json({
      success: true,
      message: `Team "${team.teamName}" has been reopened for membership updates.`,
      team,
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
  unfinalizeTeam,
  changeTeamLeader,
  addTeamMember,
  removeTeamMember,
  replaceTeamMember,
  validateMemberAccount,
  validateCode,
  inviteTeammateByEmail,
  updateTeamName,
  joinTeamByCode,
  regenerateInviteCode,
  revokeInviteCode,
  getFinalizationStatus,
  generateAiProposals,
  recalculateAiProposal,
  applyAiProposals,
  finalizeRoster,
  reassignTeamMember,
  deleteEmptyTeam,
};

