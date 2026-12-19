// =============================================
//      HackHub AI — Advancement Controller
// =============================================
// Allows organizers to advance or eliminate teams
// after AI screening and originality review.
//
// CRITICAL: AI does NOT automatically eliminate teams.
// The organizer retains final advancement authority.
// =============================================

const Team = require("../models/Team");
const Hackathon = require("../models/Hackathon");
const Notification = require("../models/Notification");
const notificationService = require("../services/notificationService");

// POST /api/advancement/:hackathonId/advance
// Body: { teamIds: string[] }
const advanceTeams = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const { teamIds } = req.body;

    if (!Array.isArray(teamIds) || teamIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "teamIds array is required",
      });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    // Verify organizer owns this hackathon (or admin)
    const uid = String(req.user._id || req.user.id || "");
    if (hackathon.organizer.toString() !== uid && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    // Update selected teams to remain "active" (they advance)
    const advancedResult = await Team.updateMany(
      { _id: { $in: teamIds }, hackathon: hackathonId, status: "active" },
      { $set: { status: "active" } }
    );

    // Eliminate all OTHER active teams not in the list
    const eliminatedResult = await Team.updateMany(
      { _id: { $nin: teamIds }, hackathon: hackathonId, status: "active" },
      { $set: { status: "eliminated" } }
    );

    // Send notifications to advanced teams
    const advancedTeams = await Team.find({
      _id: { $in: teamIds },
      hackathon: hackathonId,
    }).populate("members", "_id name");

    for (const team of advancedTeams) {
      for (const member of team.members) {
        try {
          await Notification.create({
            recipient: member._id,
            hackathon: hackathonId,
            type: "advancement",
            title: "🎉 Congratulations! Your team has advanced!",
            body: `Your team "${team.teamName}" has successfully passed the screening stage and has been selected for the next round of "${hackathon.title}".`,
          });
        } catch {
          // Don't fail the whole operation for notification errors
        }
      }
    }

    // Send notifications to eliminated teams
    const eliminatedTeams = await Team.find({
      _id: { $nin: teamIds },
      hackathon: hackathonId,
      status: "eliminated",
    }).populate("members", "_id name");

    for (const team of eliminatedTeams) {
      for (const member of team.members) {
        try {
          await Notification.create({
            recipient: member._id,
            hackathon: hackathonId,
            type: "advancement",
            title: "Thank you for participating",
            body: `Your team "${team.teamName}" was not selected for the next round of "${hackathon.title}". Thank you for your effort and participation.`,
          });
        } catch {
          // Don't fail for notification errors
        }
      }
    }

    res.json({
      success: true,
      message: `${advancedTeams.length} team(s) advanced, ${eliminatedResult.modifiedCount} team(s) eliminated`,
      advanced: advancedTeams.length,
      eliminated: eliminatedResult.modifiedCount,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to advance teams",
    });
  }
};

// GET /api/advancement/:hackathonId/status
// Returns advancement status for all teams
const getAdvancementStatus = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    const uid = String(req.user._id || req.user.id || "");
    const isOwner = hackathon.organizer && String(hackathon.organizer) === uid;
    const isAssignedJudge = (hackathon.assignedJudges || []).some((j) => String(j) === uid);
    if (req.user.role !== "admin" && !isOwner && !(req.user.role === "judge" && isAssignedJudge)) {
      return res.status(403).json({ success: false, message: "Not authorized to access advancement status for this hackathon." });
    }

    const teams = await Team.find({ hackathon: hackathonId })
      .populate("members", "name email experienceLevel")
      .sort({ teamNumber: 1 });

    const summary = {
      total: teams.length,
      active: teams.filter((t) => t.status === "active").length,
      eliminated: teams.filter((t) => t.status === "eliminated").length,
      winners: teams.filter((t) => t.status === "winner").length,
      forming: teams.filter((t) => t.status === "forming").length,
    };

    res.json({
      success: true,
      summary,
      teams: teams.map((t) => ({
        _id: t._id,
        teamName: t.teamName,
        teamNumber: t.teamNumber,
        status: t.status,
        memberCount: t.members.length,
        members: t.members,
      })),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

module.exports = { advanceTeams, getAdvancementStatus };
