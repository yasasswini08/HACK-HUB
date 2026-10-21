// =============================================
//      HackHub AI — Registration Wizard Routes
// =============================================
// Mounted in server.js under: /api/registration-wizard
//
// Full URLs:
//   POST   /api/registration-wizard/:hackathonId/start                        Student
//   GET    /api/registration-wizard/:hackathonId/state                        Student
//   PATCH  /api/registration-wizard/:hackathonId/team-choice                  Student
//   PATCH  /api/registration-wizard/:hackathonId/team-details                 Student
//   PATCH  /api/registration-wizard/:hackathonId/members                      Student
//   PATCH  /api/registration-wizard/:hackathonId/skills                       Student
//   POST   /api/registration-wizard/:hackathonId/payment/initiate             Student
//   POST   /api/registration-wizard/:hackathonId/payment/submit               Student
//   POST   /api/registration-wizard/:hackathonId/finalize                     Student
//   POST   /api/registration-wizard/:hackathonId/resend-confirmation          Student
//   GET    /api/registration-wizard/:hackathonId/payments                     Organizer
//   PATCH  /api/registration-wizard/:hackathonId/payments/:paymentId/verify   Organizer
//
// This is a SEPARATE route file from routes/registrationRoutes.js
// (the legacy one-click register/withdraw/list endpoints)
// rather than folding the wizard into it, so the two
// flows can be reasoned about — and eventually
// deprecated — independently.
// =============================================

const express = require("express");
const router = express.Router();

const {
  start,
  getState,
  teamChoice,
  teamDetails,
  members,
  validateMember,
  validateCode,
  joinByCode,
  skills,
  setStep,
  initiatePayment,
  submitPayment,
  finalize,
  resendConfirmation,
  listPayments,
  verifyPayment,
} = require("../controllers/registrationWizardController");

const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");

// ---------------------------------------------
// Student-facing wizard steps
// ---------------------------------------------
router.post("/:hackathonId/start", protect, authorize("student"), start);
router.get("/:hackathonId/state", protect, authorize("student"), getState);
router.patch("/:hackathonId/team-choice", protect, authorize("student"), teamChoice);
router.patch("/:hackathonId/team-details", protect, authorize("student"), teamDetails);
router.patch("/:hackathonId/members", protect, authorize("student"), members);
router.post("/:hackathonId/validate-member", protect, authorize("student"), validateMember);
router.post("/:hackathonId/validate-code", protect, authorize("student"), validateCode);
router.post("/:hackathonId/join-by-code", protect, authorize("student"), joinByCode);
router.patch("/:hackathonId/skills", protect, authorize("student"), skills);
router.patch("/:hackathonId/step", protect, authorize("student"), setStep);
router.post("/:hackathonId/payment/initiate", protect, authorize("student"), initiatePayment);
router.post("/:hackathonId/payment/submit", protect, authorize("student"), submitPayment);
router.post("/:hackathonId/finalize", protect, authorize("student"), finalize);
router.post("/:hackathonId/resend-confirmation", protect, authorize("student"), resendConfirmation);

// ---------------------------------------------
// Organizer — payment verification
// ---------------------------------------------
router.get("/:hackathonId/payments", protect, authorize("organizer"), listPayments);
router.patch("/:hackathonId/payments/:paymentId/verify", protect, authorize("organizer"), verifyPayment);

module.exports = router;
