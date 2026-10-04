// =============================================
//      HackHub AI — Notification Routes
// =============================================
// Mounted in server.js under: /api/notifications
//
// Full URLs:
//   GET   /api/notifications
//   PATCH /api/notifications/:id/read
//   PATCH /api/notifications/read-all
// =============================================

const express = require("express");
const router = express.Router();

const { list, markRead, markAllRead } = require("../controllers/notificationController");
const { protect } = require("../middleware/authMiddleware");

router.get("/", protect, list);
router.patch("/read-all", protect, markAllRead);
router.patch("/:id/read", protect, markRead);

module.exports = router;
