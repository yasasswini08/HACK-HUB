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

// Public webhook endpoint for Razorpay notifications
router.post("/webhook", handleWebhook);

// Razorpay Standard Web Checkout endpoints
router.post("/create-order", (req, res, next) => {
  if (req.body.amount !== undefined) {
    return createStandardOrder(req, res, next);
  }
  // Otherwise, hackathon student registration checkout
  return protect(req, res, () => authorize("student")(req, res, () => createOrder(req, res, next)));
});

router.post("/verify-payment", verifyStandardPayment);
router.post("/verify", verifyStandardPayment);

router.get("/:hackathonId/status", protect, authorize("student"), getPaymentStatus);

// Organizer routes
router.get("/:hackathonId/all", protect, authorize("organizer", "admin"), getAllPayments);

module.exports = router;
