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
  handleWebhook,
  createStandardOrder,
  verifyStandardPayment,
} = require("../controllers/paymentController");
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");
const { paymentRateLimit, webhookRateLimit } = require("../middleware/rateLimitMiddleware");

// Public webhook endpoint for Razorpay notifications (raw-body HMAC signature verified inside handler)
router.post("/webhook", webhookRateLimit, handleWebhook);

// Hackathon student registration checkout endpoints (always require authenticated student)
router.post("/create-order", paymentRateLimit, protect, authorize("student"), createOrder);

router.post("/verify-payment", paymentRateLimit, protect, authorize("student"), verifyPayment);
router.post("/verify", paymentRateLimit, protect, authorize("student"), verifyPayment);

router.get("/:hackathonId/status", protect, authorize("student"), getPaymentStatus);

// Organizer routes
router.get("/:hackathonId/all", protect, authorize("organizer", "admin"), getAllPayments);

module.exports = router;
