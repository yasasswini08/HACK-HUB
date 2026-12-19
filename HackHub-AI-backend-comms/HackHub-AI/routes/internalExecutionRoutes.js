// =============================================
//   HackHub AI — Internal Execution Webhooks
// =============================================
const crypto = require("crypto");
const express = require("express");
const { isHardenedEnv } = require("../config/env");
const router = express.Router();
const {
  handleInternalProgress,
  handleInternalComplete,
} = require("../controllers/executionController");

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyInternalWorkerSecret(req, res, next) {
  const secret = process.env.EXECUTION_WORKER_SECRET;
  if (!secret) {
    if (!isHardenedEnv() && process.env.ALLOW_UNAUTH_LOCAL_DEV === "true") {
      return next();
    }
    return res.status(503).json({ success: false, error: "Execution worker secret not configured." });
  }
  const token = req.headers["x-execution-secret"];
  if (!token || !timingSafeEqualStr(token, secret)) {
    return res.status(401).json({ success: false, error: "Unauthorized worker callback." });
  }
  next();
}

router.post("/progress", verifyInternalWorkerSecret, handleInternalProgress);
router.post("/complete", verifyInternalWorkerSecret, handleInternalComplete);

module.exports = router;
