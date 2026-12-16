// =============================================
//   HackHub AI — Internal Execution Webhooks
// =============================================
const express = require("express");
const router = express.Router();
const {
  handleInternalProgress,
  handleInternalComplete,
} = require("../controllers/executionController");

function verifyInternalWorkerSecret(req, res, next) {
  const secret = process.env.EXECUTION_WORKER_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      return res.status(503).json({ success: false, error: "Execution worker secret not configured in production." });
    }
    return next();
  }
  const token = req.headers["x-execution-secret"];
  if (!token || token !== secret) {
    return res.status(401).json({ success: false, error: "Unauthorized worker callback." });
  }
  next();
}

router.post("/progress", verifyInternalWorkerSecret, handleInternalProgress);
router.post("/complete", verifyInternalWorkerSecret, handleInternalComplete);

module.exports = router;
