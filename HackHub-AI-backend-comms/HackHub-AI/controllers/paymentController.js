// =============================================
//      HackHub AI — Payment Controller
// =============================================
const crypto = require("crypto");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");
const Team = require("../models/Team");
const { notify } = require("../services/notificationService");

// POST /api/payments/create-order
const createOrder = async (req, res) => {
  try {
    const { hackathonId } = req.body;
    const studentId = req.user._id;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    if (hackathon.registrationFee <= 0) {
      return res.status(400).json({ success: false, message: "This hackathon is free to join." });
    }

    let registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
    if (!registration) {
      return res.status(400).json({ success: false, message: "Please start registration before initiating payment." });
    }

    let payment = registration.payment ? await Payment.findById(registration.payment) : null;
    if (!payment) {
      payment = await Payment.create({
        hackathon: hackathonId,
        registration: registration._id,
        team: registration.team || null,
        submittedBy: studentId,
        amount: hackathon.registrationFee,
        currency: "INR",
        paymentMethod: "razorpay",
        status: "pending",
      });
      registration.payment = payment._id;
      await registration.save();
    }

    const keyId = process.env.RAZORPAY_KEY_ID || "rzp_test_hackhub_ai";
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    let orderId = `order_${Date.now()}_${payment._id.toString().slice(-6)}`;

    // If real Razorpay credentials exist, invoke Razorpay API
    if (keySecret && process.env.RAZORPAY_KEY_ID) {
      try {
        const Razorpay = require("razorpay");
        const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const rzpOrder = await instance.orders.create({
          amount: Math.round(hackathon.registrationFee * 100),
          currency: "INR",
          receipt: `rcpt_${payment._id.toString().slice(-8)}`,
        });
        orderId = rzpOrder.id;
      } catch (err) {
        console.warn("Razorpay API call failed, falling back to simulated order ID:", err.message);
      }
    }

    payment.gatewayOrderId = orderId;
    payment.paymentMethod = "razorpay";
    payment.status = "pending";
    await payment.save();

    res.status(200).json({
      success: true,
      orderId,
      amount: hackathon.registrationFee,
      currency: "INR",
      keyId,
      paymentId: payment._id,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to create payment order",
    });
  }
};

// POST /api/payments/verify
const verifyPayment = async (req, res) => {
  try {
    const { hackathonId, paymentId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    const studentId = req.user._id;

    const payment = await Payment.findById(paymentId);
    if (!payment) {
      return res.status(404).json({ success: false, message: "Payment record not found" });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    let isValid = true;

    if (keySecret && razorpaySignature) {
      const generatedSignature = crypto
        .createHmac("sha256", keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest("hex");

      if (generatedSignature !== razorpaySignature) {
        isValid = false;
      }
    }

    if (!isValid) {
      payment.status = "failed";
      await payment.save();
      return res.status(400).json({ success: false, message: "Invalid payment signature" });
    }

    // Success — mark payment as verified
    payment.status = "verified";
    payment.paymentMethod = "razorpay";
    payment.gatewayOrderId = razorpayOrderId || payment.gatewayOrderId;
    payment.gatewayPaymentId = razorpayPaymentId || `pay_${Date.now()}`;
    payment.gatewaySignature = razorpaySignature || "verified_sig";
    payment.transactionReference = razorpayPaymentId || `pay_${Date.now()}`;
    payment.verifiedAt = new Date();
    await payment.save();

    const registration = await Registration.findById(payment.registration);
    if (registration) {
      const wasRegistered = registration.status === "registered";
      registration.currentStep = "confirmation";
      registration.status = "registered";
      await registration.save();

      if (!wasRegistered) {
        await Hackathon.findByIdAndUpdate(hackathonId, { $inc: { registrationCount: 1 } });
      }

      if (registration.team) {
        await Team.findByIdAndUpdate(registration.team, { status: "active" });
      }
    }

    await notify({
      recipient: studentId,
      hackathon: hackathonId,
      type: "payment_verification",
      title: "Payment Verified",
      body: `Your payment of ₹${payment.amount} has been successfully verified via online payment.`,
    });

    res.status(200).json({
      success: true,
      message: "Payment verified successfully",
      payment,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Payment verification failed",
    });
  }
};

// GET /api/payments/:hackathonId/status
const getPaymentStatus = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const studentId = req.user._id;

    const payment = await Payment.findOne({
      hackathon: hackathonId,
      submittedBy: studentId,
    });

    res.status(200).json({
      success: true,
      payment: payment || null,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch payment status",
    });
  }
};

// GET /api/payments/:hackathonId/all
const getAllPayments = async (req, res) => {
  try {
    const { hackathonId } = req.params;
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }

    const payments = await Payment.find({ hackathon: hackathonId })
      .populate("submittedBy", "name email")
      .populate("team", "teamName teamNumber")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: payments.length,
      payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch payments",
    });
  }
};

module.exports = {
  createOrder,
  verifyPayment,
  getPaymentStatus,
  getAllPayments,
};
