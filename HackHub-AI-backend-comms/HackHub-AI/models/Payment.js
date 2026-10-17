// =============================================
//      HackHub AI — Payment Model
// =============================================
// Records the registration-fee payment for one
// registration. Since a real payment gateway is not
// assumed to be available, HackHub AI implements an
// HONEST MANUAL VERIFICATION workflow (spec section 9):
// the student sees the fee + QR/UPI details, submits a
// UTR/transaction reference, and the organizer manually
// verifies it before the registration wizard's final
// step is allowed to complete.
//
// This model intentionally does NOT pretend a payment
// succeeded automatically — "verified" only ever comes
// from an explicit organizer action.
//
// Relationships:
//   hackathon    → ref: Hackathon
//   registration → ref: Registration (one payment per
//                  registration, enforced by unique index)
//   team         → ref: Team (denormalized for fast
//                  organizer-side lookups; may be null
//                  before team finalization)
//   verifiedBy   → ref: User (Organizer)
// =============================================

const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    hackathon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hackathon",
      required: [true, "Hackathon is required"],
    },

    registration: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Registration",
      required: [true, "Registration is required"],
    },

    team: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },

    // The student who submitted the payment reference.
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Submitting user is required"],
    },

    // Snapshot of the fee at the time of registration, so
    // a later change to hackathon.registrationFee doesn't
    // retroactively alter historical payment records.
    amount: {
      type: Number,
      required: [true, "Amount is required"],
      min: [0, "Amount cannot be negative"],
    },

    // UTR / transaction / reference ID the student enters
    // after paying via the organizer's QR/UPI details.
    transactionReference: {
      type: String,
      trim: true,
      default: "",
    },

    paymentMethod: {
      type: String,
      enum: ["manual_upi", "razorpay", "free"],
      default: "manual_upi",
    },

    currency: {
      type: String,
      default: "INR",
    },

    gatewayOrderId: {
      type: String,
      default: "",
    },

    gatewayPaymentId: {
      type: String,
      default: "",
    },

    gatewaySignature: {
      type: String,
      default: "",
    },

    // ------------------------------------------
    // status:
    //   "pending", "submitted", "verified", "rejected",
    //   "processing", "paid", "failed", "cancelled", "refunded"
    // ------------------------------------------
    status: {
      type: String,
      enum: [
        "pending",
        "submitted",
        "verified",
        "rejected",
        "processing",
        "paid",
        "failed",
        "cancelled",
        "refunded",
      ],
      default: "pending",
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    // Organizer's note when rejecting, so the student
    // knows what to correct on resubmission.
    rejectionReason: {
      type: String,
      trim: true,
      default: "",
    },

    // Gateway failure description or reason when payment fails
    failureReason: {
      type: String,
      trim: true,
      default: "",
    },
  },

  { timestamps: true }
);

// One payment record per registration.
paymentSchema.index({ registration: 1 }, { unique: true });
paymentSchema.index({ hackathon: 1, status: 1 });

const Payment = mongoose.model("Payment", paymentSchema);

module.exports = Payment;
