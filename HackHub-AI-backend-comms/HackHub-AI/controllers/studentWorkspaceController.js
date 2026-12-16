// =============================================
//   HackHub AI — Student Workspace Controller
// =============================================
const studentWorkspaceService = require("../services/studentWorkspaceService");

// @desc    Get aggregated student hackathon workspace data
// @route   GET /api/student-workspace/:hackathonId
// @access  Private — Student (registered in this hackathon)
const getWorkspace = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const studentId = req.user._id;
    const roundNumber = req.query?.roundNumber ? Number(req.query.roundNumber) : null;

    const data = await studentWorkspaceService.getWorkspaceData(hackathonId, studentId, { roundNumber });
    res.status(200).json(data.workspace || data);
  } catch (error) {
    next(error);
  }
};

// @desc    Ask HackHub AI project assistant
// @route   POST /api/student-workspace/:hackathonId/assistant
// @access  Private — Student (registered in this hackathon)
const askAssistant = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const studentId = req.user._id;
    const { question } = req.body;

    const result = await studentWorkspaceService.askAssistant(hackathonId, studentId, question);
    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Add resource to hackathon (Organizer)
// @route   POST /api/student-workspace/:hackathonId/resources
// @access  Private — Organizer (owner)
const addResource = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;
    const organizerId = req.user._id;

    const resources = await studentWorkspaceService.addHackathonResource(hackathonId, organizerId, req.body);
    res.status(201).json({
      success: true,
      message: "Resource added successfully",
      resources,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getWorkspace,
  askAssistant,
  addResource,
};
