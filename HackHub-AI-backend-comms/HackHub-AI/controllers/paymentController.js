// =============================================
//      HackHub AI — Payment Controller
// =============================================
const crypto = require("crypto");
const Razorpay = require("razorpay");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Payment = require("../models/Payment");
const Team = require("../models/Team");
const { notify } = require("../services/notificationService");
const { isHardenedEnv } = require("../config/env");

// ---------------------------------------------
// Helper: Structured Logger
// ---------------------------------------------
const logPaymentEvent = (level, operation, correlationId, details = {}) => {
  const sanitized = { ...details };
  delete sanitized.keySecret;
  delete sanitized.key_secret;
  delete sanitized.password;
  delete sanitized.token;
  delete sanitized.authorization;

  const logMethod = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  logMethod(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service: "HackHub-AI-Payments",
      operation,
      correlationId: correlationId || `corr_${Date.now()}`,
      ...sanitized,
    })
  );
};

// ---------------------------------------------
// Helper: Razorpay Config Validation
// ---------------------------------------------
const getRazorpayInstance = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    const err = new Error("Razorpay credentials are not configured on the server. Please check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.");
    err.statusCode = 500;
    throw err;
  }

  return {
    instance: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
    isTestMode: keyId.startsWith("rzp_test_"),
  };
};

// =============================================
// POST /api/payments/create-order
// Student Hackathon Registration Order Creation
// =============================================
const createOrder = async (req, res) => {
  const correlationId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    const { hackathonId } = req.body;
    const studentId = req.user._id;

    if (!hackathonId) {
      return res.status(400).json({ success: false, message: "Hackathon ID is required" });
    }

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({ success: false, message: "Hackathon not found" });
    }

    if (!hackathon.registrationFee || hackathon.registrationFee <= 0) {
      return res.status(400).json({ success: false, message: "This hackathon is free to join." });
    }

    const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
    if (!registration) {
      return res.status(400).json({ success: false, message: "Please start registration before initiating payment." });
    }
    if (registration.status === "registered") {
      return res.status(400).json({ success: false, message: "Registration is already completed for this hackathon." });
    }
    if (registration.status === "withdrawn" || registration.status === "rejected") {
      return res.status(400).json({
        success: false,
        message: `Cannot initiate payment for a ${registration.status} registration.`,
      });
    }
    if (
      Number(hackathon.maxRegistrations || 0) > 0 &&
      Number(hackathon.registrationCount || 0) >= Number(hackathon.maxRegistrations)
    ) {
      return res.status(400).json({
        success: false,
        message: "Hackathon registration capacity has been reached.",
      });
    }

    // Check if team has already paid (One Payment Per Team)
    if (registration.team) {
      const team = await Team.findById(registration.team);
      if (team && (team.isPaid || team.payment)) {
        const teamPayment = team.payment ? await Payment.findById(team.payment) : null;
        if (team.isPaid || (teamPayment && teamPayment.status === "verified")) {
          if (!registration.payment && team.payment) {
            registration.payment = team.payment;
            registration.currentStep = "confirmation";
            await registration.save();
          }
          return res.status(200).json({
            success: true,
            alreadyPaid: true,
            message: "Registration fee for this team has already been paid by the Team Leader. You do not need to pay again.",
            paymentId: team.payment,
          });
        }
      }
    }

    let payment = registration.payment ? await Payment.findById(registration.payment) : null;
    if (payment && payment.status === "verified") {
      return res.status(400).json({ success: false, message: "Payment has already been verified for this registration." });
    }

    if (payment && Number(payment.amount) !== Number(hackathon.registrationFee)) {
      payment.amount = hackathon.registrationFee;
      await payment.save();
    }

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

    // Amount conversion: ₹ to paise
    const amountPaise = Math.round(hackathon.registrationFee * 100);
    if (amountPaise < 100) {
      return res.status(400).json({ success: false, message: "Registration fee must be at least ₹1.00 (100 paise)." });
    }

    // Validate credentials and initialize Razorpay SDK
    const { instance, keyId, isTestMode } = getRazorpayInstance();

    // Receipt ID: Max 40 characters, unique and traceable
    const receipt = `rcpt_${payment._id.toString().slice(-10)}_${Date.now().toString().slice(-8)}`.slice(0, 40);

    logPaymentEvent("info", "create_registration_order_start", correlationId, {
      studentId: studentId.toString(),
      hackathonId: hackathonId.toString(),
      paymentId: payment._id.toString(),
      amountPaise,
      receipt,
      isTestMode,
    });

    let rzpOrder;
    try {
      rzpOrder = await instance.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          hackathonId: hackathonId.toString(),
          studentId: studentId.toString(),
          registrationId: registration._id.toString(),
          paymentId: payment._id.toString(),
        },
      });
    } catch (apiErr) {
      logPaymentEvent("error", "razorpay_order_create_api_failure", correlationId, {
        errorMessage: apiErr.message,
        statusCode: apiErr.statusCode,
        errorDetail: apiErr.error || null,
      });

      payment.status = "failed";
      const gatewayDesc = apiErr.error?.description || apiErr.message || "Failed to create order on payment gateway";
      const failureMsg = gatewayDesc === "Authentication failed"
        ? "Razorpay API credentials authentication failed. Please verify the active Key ID and Key Secret in server configuration."
        : gatewayDesc;
      payment.failureReason = failureMsg;
      await payment.save();

      // Crucial: Upstream gateway auth failure MUST return 502 Bad Gateway, NEVER 401.
      // Returning 401 would falsely cause client-side interceptors to treat the student session as expired!
      const gatewayStatus = (apiErr.statusCode && apiErr.statusCode >= 400 && apiErr.statusCode !== 401) ? apiErr.statusCode : 502;

      return res.status(gatewayStatus).json({
        success: false,
        message: `Payment gateway error: ${failureMsg}`,
        correlationId,
      });
    }

    // Persist real order ID to MongoDB
    payment.gatewayOrderId = rzpOrder.id;
    payment.paymentMethod = "razorpay";
    payment.status = "pending";
    payment.failureReason = "";
    await payment.save();

    logPaymentEvent("info", "create_registration_order_success", correlationId, {
      orderId: rzpOrder.id,
      amountPaise: rzpOrder.amount,
      receipt: rzpOrder.receipt,
    });

    res.status(200).json({
      success: true,
      orderId: rzpOrder.id,
      order_id: rzpOrder.id,
      amount: rzpOrder.amount, // in paise
      amountPaise: rzpOrder.amount,
      amountRupees: hackathon.registrationFee,
      currency: rzpOrder.currency || "INR",
      receipt: rzpOrder.receipt,
      keyId,
      key_id: keyId,
      paymentId: payment._id,
      correlationId,
    });
  } catch (error) {
    logPaymentEvent("error", "create_registration_order_unhandled", correlationId, {
      errorMessage: error.message,
    });
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to create payment order",
      correlationId,
    });
  }
};

// =============================================
// POST /api/create-order (Standard Web Checkout)
// =============================================
const createStandardOrder = async (req, res) => {
  const correlationId = `req_std_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: "Authentication required to create a payment order." });
    }
    if (req.body.hackathonId) {
      return res.status(400).json({
        success: false,
        message: "Use /api/payments/create-order for hackathon registration payments.",
      });
    }
    if (process.env.ALLOW_STANDALONE_PAYMENT_DEMO !== "true") {
      return res.status(400).json({
        success: false,
        message: "Direct amount-based order creation is disabled. Use /api/payments/create-order with a valid registration.",
      });
    }
    const { amount, currency = "INR", receipt, notes = {} } = req.body;

    const amountNum = Number(amount);
    if (!amount || isNaN(amountNum) || amountNum < 100) {
      return res.status(400).json({
        success: false,
        message: "Invalid amount. Minimum amount is 100 paise (₹1.00).",
      });
    }

    const { instance, keyId, isTestMode } = getRazorpayInstance();
    const receiptId = (receipt || `rcpt_std_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 40);

    logPaymentEvent("info", "create_standard_order_start", correlationId, {
      amountNum,
      currency,
      receipt: receiptId,
      isTestMode,
    });

    let rzpOrder;
    try {
      rzpOrder = await instance.orders.create({
        amount: Math.round(amountNum),
        currency: (currency || "INR").toUpperCase(),
        receipt: receiptId,
        notes: notes || {},
      });
    } catch (apiErr) {
      logPaymentEvent("error", "razorpay_standard_order_api_failure", correlationId, {
        errorMessage: apiErr.message,
        statusCode: apiErr.statusCode,
        errorDetail: apiErr.error || null,
      });

      const gatewayDesc = apiErr.error?.description || apiErr.message || "Failed to create order on payment gateway";
      const failureMsg = gatewayDesc === "Authentication failed"
        ? "Razorpay API credentials authentication failed. Please verify the active Key ID and Key Secret in server configuration."
        : gatewayDesc;
      const gatewayStatus = (apiErr.statusCode && apiErr.statusCode >= 400 && apiErr.statusCode !== 401) ? apiErr.statusCode : 502;

      return res.status(gatewayStatus).json({
        success: false,
        message: `Payment gateway error: ${failureMsg}`,
        correlationId,
      });
    }

    let paymentDocId = null;
    try {
      const paymentDoc = await Payment.create({
        submittedBy: req.user._id,
        amount: Math.round(amountNum) / 100,
        currency: (currency || "INR").toUpperCase(),
        gatewayOrderId: rzpOrder.id,
        paymentMethod: "razorpay",
        status: "pending",
        transactionReference: rzpOrder.id,
      });
      paymentDocId = paymentDoc._id;
    } catch (_) {}

    logPaymentEvent("info", "create_standard_order_success", correlationId, {
      orderId: rzpOrder.id,
      amount: rzpOrder.amount,
      receipt: rzpOrder.receipt,
    });

    return res.status(200).json({
      success: true,
      order_id: rzpOrder.id,
      orderId: rzpOrder.id,
      amount: rzpOrder.amount,
      amountPaise: rzpOrder.amount,
      amountRupees: Math.round(rzpOrder.amount) / 100,
      currency: rzpOrder.currency,
      receipt: rzpOrder.receipt,
      key_id: keyId,
      keyId,
      paymentId: paymentDocId,
      correlationId,
    });
  } catch (error) {
    logPaymentEvent("error", "create_standard_order_unhandled", correlationId, {
      errorMessage: error.message,
    });
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to create Razorpay order",
      correlationId,
    });
  }
};

// =============================================
// POST /api/payments/verify or /api/verify-payment
// Server-side HMAC-SHA256 Signature Verification
// =============================================
const verifyPayment = async (req, res) => {
  const correlationId = `req_ver_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required to verify payment.",
      });
    }

    const orderId =
      req.body.order_id || req.body.razorpay_order_id || req.body.razorpayOrderId;
    const paymentId =
      req.body.payment_id || req.body.razorpay_payment_id || req.body.razorpayPaymentId;
    const signature =
      req.body.signature || req.body.razorpay_signature || req.body.razorpaySignature;
    const mongoPaymentId = req.body.paymentId;
    const hackathonId = req.body.hackathonId;

    if (!orderId || !paymentId || !signature) {
      logPaymentEvent("warn", "verify_missing_fields", correlationId, {
        hasOrderId: !!orderId,
        hasPaymentId: !!paymentId,
        hasSignature: !!signature,
      });
      return res.status(400).json({
        success: false,
        message: "Missing required fields: order_id, payment_id, and signature are required.",
      });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      logPaymentEvent("error", "verify_secret_missing", correlationId);
      return res.status(500).json({
        success: false,
        message: "Razorpay Key Secret is not configured on the server.",
      });
    }

    // Cryptographic HMAC-SHA256 signature generation:
    // Format: order_id + "|" + payment_id
    const generatedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    // Timing-safe buffer comparison to prevent side-channel timing attacks
    const generatedBuf = Buffer.from(generatedSignature, "utf8");
    const signatureBuf = Buffer.from(signature, "utf8");
    const isSignatureValid =
      generatedBuf.length === signatureBuf.length &&
      crypto.timingSafeEqual(generatedBuf, signatureBuf);

    if (!isSignatureValid) {
      logPaymentEvent("warn", "verify_signature_mismatch", correlationId, {
        orderId,
        paymentId,
      });

      // Only mark a payment failed if BOTH gatewayOrderId and authenticated owner match
      try {
        await Payment.findOneAndUpdate(
          { gatewayOrderId: orderId, submittedBy: req.user._id, status: { $ne: "verified" } },
          { status: "failed", failureReason: "Invalid HMAC-SHA256 signature" }
        );
      } catch (_) {}

      return res.status(400).json({
        success: false,
        message: "Invalid payment signature. Verification failed.",
      });
    }

    // Find the server-created payment record STRICTLY by gatewayOrderId (never allow paymentId override)
    let payment = await Payment.findOne({ gatewayOrderId: orderId });
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment order record not found for the supplied order_id.",
      });
    }

    if (mongoPaymentId && String(payment._id) !== String(mongoPaymentId)) {
      logPaymentEvent("warn", "verify_payment_id_order_mismatch", correlationId, {
        orderId,
        suppliedPaymentId: String(mongoPaymentId),
        expectedPaymentId: String(payment._id),
      });
      return res.status(403).json({
        success: false,
        message: "Forbidden: supplied paymentId does not match the gateway order.",
      });
    }

    // Ownership authorization check
    const actorIdStr = String(req.user._id);
    let isOwner = payment.submittedBy && String(payment.submittedBy) === actorIdStr;
    if (!isOwner && payment.team) {
      const linkedTeam = await Team.findById(payment.team).select("leader members").lean();
      if (linkedTeam) {
        isOwner =
          String(linkedTeam.leader) === actorIdStr ||
          (linkedTeam.members || []).some((m) => String(m?._id || m?.user || m) === actorIdStr);
      }
    }
    if (!isOwner && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Forbidden: you do not own this payment order.",
      });
    }

    // Verify hackathon match if supplied
    if (hackathonId && (!payment.hackathon || payment.hackathon.toString() !== hackathonId.toString())) {
      logPaymentEvent("error", "verify_hackathon_mismatch", correlationId, {
        expectedHackathon: payment.hackathon ? payment.hackathon.toString() : null,
        receivedHackathon: hackathonId,
      });
      return res.status(400).json({
        success: false,
        message: "Payment belongs to a different hackathon.",
      });
    }

    // Verify recorded order amount matches authoritative hackathon fee (prevents ₹1 order swap)
    if (payment.hackathon) {
      const hackDoc = await Hackathon.findById(payment.hackathon).select("registrationFee").lean();
      if (!hackDoc) {
        return res.status(404).json({ success: false, message: "Associated hackathon not found." });
      }
      const expectedPaise = Math.round(Number(hackDoc.registrationFee || 0) * 100);
      const paymentPaise = Math.round(Number(payment.amount || 0) * 100);
      if (expectedPaise <= 0 || paymentPaise !== expectedPaise) {
        return res.status(400).json({
          success: false,
          message: "Payment amount does not match the hackathon registration fee.",
        });
      }
    }

    // Optional / production live gateway check for orderId, amount, and currency match
    const keyId = process.env.RAZORPAY_KEY_ID || "";
    const shouldVerifyWithGateway =
      process.env.RAZORPAY_VERIFY_WITH_GATEWAY === "true" ||
      (isHardenedEnv() && keyId && !keyId.includes("placeholder"));
    if (shouldVerifyWithGateway) {
      const { instance } = getRazorpayInstance();
      const gwPayment = await instance.payments.fetch(paymentId);
      if (!gwPayment || gwPayment.order_id !== orderId) {
        return res.status(400).json({
          success: false,
          message: "Gateway payment order_id does not match the verified order.",
        });
      }
      const expectedPaise = Math.round(Number(payment.amount || 0) * 100);
      if (Number(gwPayment.amount) !== expectedPaise) {
        return res.status(400).json({
          success: false,
          message: "Gateway payment amount mismatch.",
        });
      }
      if (
        gwPayment.currency &&
        String(gwPayment.currency).toUpperCase() !== String(payment.currency || "INR").toUpperCase()
      ) {
        return res.status(400).json({
          success: false,
          message: "Gateway payment currency mismatch.",
        });
      }
      if (!["captured", "authorized"].includes(String(gwPayment.status || "").toLowerCase())) {
        return res.status(400).json({
          success: false,
          message: `Gateway payment is in unexpected status '${gwPayment.status || "unknown"}'.`,
        });
      }
    }

    // Check for idempotency: if already verified, return successful response safely
    if (payment.status === "verified") {
      logPaymentEvent("info", "verify_already_processed_idempotent", correlationId, {
        orderId,
        paymentId,
        paymentDocId: payment._id.toString(),
      });
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        order_id: orderId,
        payment_id: paymentId,
        record_id: payment._id,
        payment,
      });
    }

    // Atomically transition payment record to verified (prevents double-counting on concurrent verify/webhook)
    let recordId = null;
    if (payment) {
      const claimedPayment = await Payment.findOneAndUpdate(
        { _id: payment._id, status: { $ne: "verified" } },
        {
          $set: {
            status: "verified",
            paymentMethod: "razorpay",
            gatewayPaymentId: paymentId,
            gatewaySignature: signature,
            transactionReference: paymentId,
            verifiedAt: new Date(),
            failureReason: "",
          },
        },
        { new: true }
      );
      if (!claimedPayment) {
        logPaymentEvent("info", "verify_already_claimed_idempotent", correlationId, {
          orderId,
          paymentId,
          paymentDocId: payment._id.toString(),
        });
        return res.status(200).json({
          success: true,
          message: "Payment already verified",
          order_id: orderId,
          payment_id: paymentId,
          record_id: payment._id,
          payment,
        });
      }
      payment = claimedPayment;
      recordId = payment._id;

      // Update associated registration if present
      if (payment.registration) {
        const registration = await Registration.findById(payment.registration);
        if (
          registration &&
          String(registration.hackathon) === String(payment.hackathon) &&
          !["withdrawn", "rejected"].includes(registration.status)
        ) {
          const wasRegistered = registration.status === "registered";
          registration.currentStep = "confirmation";
          registration.status = "registered";
          await registration.save();

          // Increment hackathon registration count atomically if not already counted
          if (!wasRegistered && payment.hackathon) {
            await Hackathon.findByIdAndUpdate(payment.hackathon, { $inc: { registrationCount: 1 } });
          }

          // Activate team and mark team paid (One Payment Per Team)
          const linkedTeamId = registration.team || payment.team;
          if (linkedTeamId) {
            await Team.findByIdAndUpdate(linkedTeamId, {
              status: "active",
              isPaid: true,
              payment: payment._id,
            });
            await Registration.updateMany(
              {
                team: linkedTeamId,
                hackathon: payment.hackathon,
                status: { $nin: ["withdrawn", "rejected"] },
              },
              { $set: { payment: payment._id, currentStep: "confirmation", status: "registered" } }
            );
          }
        }
      }

      // Notify student
      if (payment.submittedBy && payment.hackathon) {
        try {
          await notify({
            recipient: payment.submittedBy,
            hackathon: payment.hackathon,
            type: "payment_verification",
            title: "Payment Verified",
            body: `Your payment of ₹${payment.amount} has been successfully verified via Razorpay online payment.`,
          });
        } catch (_) {}
      }
    }

    logPaymentEvent("info", "verify_signature_success", correlationId, {
      orderId,
      paymentId,
      recordId: recordId ? recordId.toString() : null,
    });

    return res.status(200).json({
      success: true,
      message: "Payment verified successfully",
      order_id: orderId,
      payment_id: paymentId,
      record_id: recordId,
      payment,
    });
  } catch (error) {
    logPaymentEvent("error", "verify_unhandled_error", correlationId, {
      errorMessage: error.message,
    });
    return res.status(500).json({
      success: false,
      message: error.message || "Payment verification failed",
      correlationId,
    });
  }
};

// Alias for standard route compatibility
const verifyStandardPayment = verifyPayment;

// =============================================
// GET /api/payments/:hackathonId/status
// =============================================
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

// =============================================
// GET /api/payments/:hackathonId/all (Organizer)
// =============================================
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

// =============================================
// POST /api/payments/webhook
// Razorpay Asynchronous Webhook Notification Handler
// =============================================
const handleWebhook = async (req, res) => {
  const correlationId = `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  try {
    const webhookSignature = req.headers["x-razorpay-signature"];
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!webhookSecret) {
      logPaymentEvent("error", "webhook_secret_missing", correlationId);
      return res.status(503).json({ success: false, message: "Webhook secret is not configured" });
    }

    if (!webhookSignature) {
      logPaymentEvent("warn", "webhook_missing_signature", correlationId);
      return res.status(400).json({ success: false, message: "Missing x-razorpay-signature header" });
    }

    // Verify webhook signature with raw payload
    const payload = req.rawBody ? req.rawBody : (typeof req.body === "string" ? req.body : JSON.stringify(req.body));
    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret)
      .update(payload)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const sigBuf = Buffer.from(webhookSignature, "utf8");
    const isWebhookValid =
      expectedBuf.length === sigBuf.length &&
      crypto.timingSafeEqual(expectedBuf, sigBuf);

    if (!isWebhookValid) {
      logPaymentEvent("warn", "webhook_invalid_signature", correlationId);
      return res.status(400).json({ success: false, message: "Invalid webhook signature" });
    }

    const event = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const eventType = event.event;

    logPaymentEvent("info", "webhook_received", correlationId, { eventType });

    if (eventType === "payment.captured" || eventType === "order.paid") {
      const paymentEntity = event.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id;

      if (orderId) {
        const payment = await Payment.findOne({ gatewayOrderId: orderId });
        if (payment && payment.status !== "verified") {
          const expectedPaise = Math.round(Number(payment.amount || 0) * 100);
          const actualPaise = Number(paymentEntity?.amount || 0);
          const actualCurrency = String(paymentEntity?.currency || "INR").toUpperCase();
          const expectedCurrency = String(payment.currency || "INR").toUpperCase();
          if (actualPaise !== expectedPaise || actualCurrency !== expectedCurrency) {
            logPaymentEvent("warn", "webhook_amount_or_currency_mismatch", correlationId, {
              orderId,
              expectedPaise,
              actualPaise,
              expectedCurrency,
              actualCurrency,
            });
            return res.status(400).json({ success: false, message: "Webhook amount or currency mismatch" });
          }
          if (payment.hackathon) {
            const hackDoc = await Hackathon.findById(payment.hackathon).select("registrationFee").lean();
            if (hackDoc && Math.round(Number(hackDoc.registrationFee || 0) * 100) !== expectedPaise) {
              return res.status(400).json({ success: false, message: "Webhook fee mismatch" });
            }
          }

          const claimedPayment = await Payment.findOneAndUpdate(
            { _id: payment._id, status: { $ne: "verified" } },
            {
              $set: {
                status: "verified",
                gatewayPaymentId: paymentId || payment.gatewayPaymentId,
                verifiedAt: new Date(),
                transactionReference: paymentId || payment.transactionReference,
                failureReason: "",
              },
            },
            { new: true }
          );

          if (claimedPayment) {
            const registration = claimedPayment.registration
              ? await Registration.findById(claimedPayment.registration)
              : null;
            if (
              registration &&
              !["registered", "withdrawn", "rejected"].includes(registration.status)
            ) {
              registration.currentStep = "confirmation";
              registration.status = "registered";
              await registration.save();
              if (claimedPayment.hackathon) {
                await Hackathon.findByIdAndUpdate(claimedPayment.hackathon, { $inc: { registrationCount: 1 } });
              }
            }
            const linkedTeamId = registration?.team || claimedPayment.team;
            if (linkedTeamId) {
              await Team.findByIdAndUpdate(linkedTeamId, {
                status: "active",
                isPaid: true,
                payment: claimedPayment._id,
              });
              if (claimedPayment.hackathon) {
                await Registration.updateMany(
                  {
                    team: linkedTeamId,
                    hackathon: claimedPayment.hackathon,
                    status: { $nin: ["withdrawn", "rejected"] },
                  },
                  { $set: { payment: claimedPayment._id, currentStep: "confirmation", status: "registered" } }
                );
              }
            }

            logPaymentEvent("info", "webhook_payment_verified", correlationId, {
              orderId,
              paymentId,
            });
          }
        }
      }
    } else if (eventType === "payment.failed") {
      const paymentEntity = event.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const errorDesc = paymentEntity?.error_description || "Payment failed at gateway";

      if (orderId) {
        const payment = await Payment.findOne({ gatewayOrderId: orderId });
        if (payment && payment.status !== "verified") {
          payment.status = "failed";
          payment.failureReason = errorDesc;
          await payment.save();
          logPaymentEvent("info", "webhook_payment_failed_saved", correlationId, {
            orderId,
            errorDesc,
          });
        }
      }
    }

    return res.status(200).json({ status: "ok" });
  } catch (error) {
    logPaymentEvent("error", "webhook_processing_error", correlationId, {
      errorType: error?.name || "Error",
      errorMessage: error.message,
    });
    return res.status(500).json({
      success: false,
      message: isHardenedEnv()
        ? "An unexpected webhook processing error occurred"
        : error.message || "An unexpected webhook processing error occurred",
    });
  }
};

module.exports = {
  createOrder,
  verifyPayment,
  getPaymentStatus,
  getAllPayments,
  handleWebhook,
  createStandardOrder,
  verifyStandardPayment,
};
