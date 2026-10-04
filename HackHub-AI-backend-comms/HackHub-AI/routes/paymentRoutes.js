// =============================================
//      HackHub AI — Payment Routes
// =============================================
const express = require("express");
const router = express.Router();
const {
  createOrder,
  verifyPayment,
  getPaymentStatus,
  getAllPayments,
} = require("../controllers/paymentController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// Student routes
router.post("/create-order", protect, authorize("student"), createOrder);
router.post("/verify", protect, authorize("student"), verifyPayment);
router.get("/:hackathonId/status", protect, authorize("student"), getPaymentStatus);

// Organizer routes
router.get("/:hackathonId/all", protect, authorize("organizer", "admin"), getAllPayments);

module.exports = router;
