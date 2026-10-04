// =============================================
//      HackHub AI — GitHub Controller
// =============================================
const githubService = require("../services/githubService");

// GET /api/github/analyze?url=<githubUrl>
const analyzeRepository = async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) {
      return res.status(400).json({
        success: false,
        message: "GitHub URL is required. Pass it as ?url=<githubUrl>",
      });
    }

    const analysis = await githubService.analyzeRepository(url);
    res.json({ success: true, analysis });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Failed to analyze repository",
    });
  }
};

module.exports = { analyzeRepository };
