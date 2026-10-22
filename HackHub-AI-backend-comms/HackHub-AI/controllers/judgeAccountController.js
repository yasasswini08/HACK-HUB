// =============================================
//   HackHub AI — Judge Account Controller
// =============================================
// Handles judge account creation, listing, and
// activation resend. Only Organizers who own the
// hackathon can use these endpoints.
//
// Flow:
//   1. Organizer creates judge → pending_activation
//   2. Judge receives email with activation link
//   3. Judge activates via authController.activateAccount
// =============================================

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const Hackathon = require("../models/Hackathon");
const { sendJudgeInvitation, sendJudgeAssignmentNotice } = require("../services/emailService");
const { buildJudgeActivationUrl, buildJudgeWorkspaceUrl, getFrontendUrl } = require("../utils/frontendUrl");


// =============================================
// @desc    Create a judge account and assign to hackathon
// @route   POST /api/judge-accounts
//          POST /api/judge-accounts/:hackathonId
// @access  Private — Organizer only (must own hackathon)
// =============================================
const createJudge = async (req, res, next) => {
  try {
    const { name, email } = req.body;

    if (!name || !email) {
      return res.status(400).json({
        success: false,
        message: "Judge name and email are required.",
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    // Resolve target hackathon ID(s) from URL param or request body
    let targetHackathonIds = [];
    if (req.params.hackathonId) {
      targetHackathonIds.push(req.params.hackathonId);
    } else if (Array.isArray(req.body.hackathonIds) && req.body.hackathonIds.length > 0) {
      targetHackathonIds.push(...req.body.hackathonIds);
    } else if (req.body.hackathonId) {
      targetHackathonIds.push(req.body.hackathonId);
    }

    if (targetHackathonIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Hackathon ID is required (in URL path or in request body as hackathonIds).",
      });
    }

    // Verify all specified hackathons exist and caller is the owner/organizer
    const hackathons = [];
    for (const hid of targetHackathonIds) {
      if (!mongoose.Types.ObjectId.isValid(hid)) {
        return res.status(400).json({
          success: false,
          message: `Invalid hackathon ID format: ${hid}`,
        });
      }
      const hackathon = await Hackathon.findById(hid);
      if (!hackathon) {
        return res.status(404).json({
          success: false,
          message: `Hackathon ${hid} not found.`,
        });
      }
      if (hackathon.organizer.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: `Only the hackathon organizer can add judges to "${hackathon.title}".`,
        });
      }
      hackathons.push(hackathon);
    }

    // Check if user with this email already exists
    let user = await User.findOne({ email: email.toLowerCase().trim() });

    if (user) {
      // If user exists and is already a judge, just assign to specified hackathon(s)
      if (user.role === "judge") {
        let newlyAssignedCount = 0;
        for (const h of hackathons) {
          if (!h.assignedJudges.some((j) => j.toString() === user._id.toString())) {
            h.assignedJudges.push(user._id);
            await h.save();
            newlyAssignedCount++;
          }
        }

        if (newlyAssignedCount === 0) {
          return res.status(400).json({
            success: false,
            message: "This judge is already assigned to the specified hackathon(s).",
          });
        }

        const hackathonTitle = hackathons.map((h) => h.title).join(", ");

        // Case A: Existing Judge is already verified (active)
        if (user.accountStatus === "active") {
          const workspaceUrl = buildJudgeWorkspaceUrl();
          const emailResult = await sendJudgeAssignmentNotice({
            toEmail: user.email,
            judgeName: user.name,
            hackathonTitle,
            workspaceUrl,
          });

          return res.status(200).json({
            success: true,
            message: `Existing verified judge "${user.name}" assigned to ${hackathons.length > 1 ? hackathons.length + " hackathons" : "this hackathon"}.`,
            judge: {
              id: user._id,
              name: user.name,
              email: user.email,
              accountStatus: "active",
              invitationEmailStatus: emailResult.status,
              isExisting: true,
              isVerified: true,
            },
            emailStatus: emailResult.status,
          });
        }

        // Case B: Existing Judge is pending activation — refresh token & resend verification email
        const rawToken = crypto.randomBytes(32).toString("hex");
        const hashedToken = crypto
          .createHash("sha256")
          .update(rawToken)
          .digest("hex");

        user.activationToken = hashedToken;
        user.activationTokenExpires = new Date(Date.now() + 72 * 60 * 60 * 1000);
        user.invitationEmailStatus = "pending";
        await user.save();

        const activationUrl = buildJudgeActivationUrl(rawToken);
        const emailResult = await sendJudgeInvitation({
          toEmail: user.email,
          judgeName: user.name,
          hackathonTitle,
          activationUrl,
        });

        user.invitationEmailStatus = emailResult.status;
        user.invitationEmailMessageId = emailResult.messageId || "";
        user.invitationEmailProvider = emailResult.provider || "";
        user.lastInvitationSentAt = new Date();
        user.invitationEmailError = emailResult.status === "sent" ? "" : (emailResult.error || "Email delivery failed");
        await user.save();

        return res.status(200).json({
          success: true,
          message: emailResult.status === "sent"
            ? `Existing pending judge "${user.name}" assigned and verification email resent.`
            : `Existing judge assigned, but verification email could not be sent (${emailResult.error || "Delivery failed"}). Please retry or share the activation link.`,
          judge: {
            id: user._id,
            name: user.name,
            email: user.email,
            accountStatus: user.accountStatus,
            invitationEmailStatus: user.invitationEmailStatus,
            invitationEmailError: user.invitationEmailError,
            invitationEmailMessageId: user.invitationEmailMessageId,
            invitationEmailProvider: user.invitationEmailProvider,
            isExisting: true,
            isVerified: false,
          },
          emailStatus: emailResult.status,
          ...(emailResult.status === "failed" ? { activationUrl } : {}),
        });
      }

      // User exists with a different role — cannot silently convert
      return res.status(400).json({
        success: false,
        message: `A user with email "${email}" already exists with role "${user.role}". Cannot create a judge account with this email.`,
      });
    }

    // Generate secure activation token
    const rawToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    // Create the judge account (no password — set during activation)
    user = await User.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      role: "judge",
      accountStatus: "pending_activation",
      activationToken: hashedToken,
      activationTokenExpires: new Date(Date.now() + 72 * 60 * 60 * 1000), // 72 hours
      invitationEmailStatus: "pending",
    });

    // Assign judge to all specified hackathons
    for (const h of hackathons) {
      if (!h.assignedJudges.some((j) => j.toString() === user._id.toString())) {
        h.assignedJudges.push(user._id);
        await h.save();
      }
    }

    // Build activation URL
    const activationUrl = buildJudgeActivationUrl(rawToken);

    // Send invitation email (guaranteed bounded timeout, never throws)
    const hackathonTitle = hackathons.map((h) => h.title).join(", ");
    const emailResult = await sendJudgeInvitation({
      toEmail: user.email,
      judgeName: user.name,
      hackathonTitle,
      activationUrl,
    });

    // Persist email delivery status on the judge document
    user.invitationEmailStatus = emailResult.status;
    user.invitationEmailMessageId = emailResult.messageId || "";
    user.invitationEmailProvider = emailResult.provider || "";
    user.lastInvitationSentAt = new Date();
    if (emailResult.status === "sent") {
      user.invitationEmailError = "";
    } else {
      user.invitationEmailError = emailResult.error || "Email delivery failed";
    }
    await user.save();

    const isEmailSent = emailResult.status === "sent";

    res.status(201).json({
      success: true,
      message: isEmailSent
        ? `Judge account created and invitation sent to ${user.email}.`
        : `Judge account created successfully. However, the activation email could not be delivered (${emailResult.error || "Delivery failed"}). Please retry or share the activation link.`,
      judge: {
        id: user._id,
        name: user.name,
        email: user.email,
        accountStatus: user.accountStatus,
        invitationEmailStatus: user.invitationEmailStatus,
        invitationEmailError: user.invitationEmailError,
        invitationEmailMessageId: user.invitationEmailMessageId,
        invitationEmailProvider: user.invitationEmailProvider,
      },
      emailStatus: emailResult.status,
      // Provide activation link if email delivery failed so organizer has a fallback
      ...(emailResult.status === "failed" ? { activationUrl } : {}),
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    List judges assigned to a hackathon
// @route   GET /api/judge-accounts/:hackathonId
// @access  Private — Organizer only
// =============================================
const listJudges = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId)
      .populate("assignedJudges", "name email accountStatus invitationEmailStatus invitationEmailError invitationEmailMessageId invitationEmailProvider lastInvitationSentAt createdAt");

    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found.",
      });
    }
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Only the hackathon organizer can view judges.",
      });
    }

    const judges = (hackathon.assignedJudges || []).map((j) => ({
      id: j._id,
      name: j.name,
      email: j.email,
      accountStatus: j.accountStatus || "active",
      invitationEmailStatus: j.invitationEmailStatus || (j.accountStatus === "active" ? "sent" : "pending"),
      invitationEmailError: j.invitationEmailError || "",
      invitationEmailMessageId: j.invitationEmailMessageId || "",
      invitationEmailProvider: j.invitationEmailProvider || "",
      lastInvitationSentAt: j.lastInvitationSentAt,
      createdAt: j.createdAt,
    }));

    res.status(200).json({
      success: true,
      count: judges.length,
      judges,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Resend activation email for a pending judge
// @route   POST /api/judge-accounts/:hackathonId/:judgeId/resend
// @access  Private — Organizer only
// =============================================
const resendActivation = async (req, res, next) => {
  try {
    const { hackathonId, judgeId } = req.params;

    // Verify hackathon ownership
    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found.",
      });
    }
    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Only the hackathon organizer can resend activations.",
      });
    }

    // Verify judge exists and is pending
    const judge = await User.findById(judgeId);
    if (!judge || judge.role !== "judge") {
      return res.status(404).json({
        success: false,
        message: "Judge not found.",
      });
    }
    if (judge.accountStatus !== "pending_activation") {
      return res.status(400).json({
        success: false,
        message: `Judge account is already "${judge.accountStatus}". Resend is only available for pending accounts.`,
      });
    }

    // Debounce protection: enforce minimum 15 seconds between resend calls
    if (judge.lastInvitationSentAt) {
      const msSinceLast = Date.now() - new Date(judge.lastInvitationSentAt).getTime();
      if (msSinceLast < 15000) {
        const remainingSec = Math.ceil((15000 - msSinceLast) / 1000);
        return res.status(429).json({
          success: false,
          message: `Please wait ${remainingSec} second(s) before requesting another activation email.`,
        });
      }
    }

    // Generate new token, invalidate old one
    const rawToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    judge.activationToken = hashedToken;
    judge.activationTokenExpires = new Date(Date.now() + 72 * 60 * 60 * 1000);
    judge.invitationEmailStatus = "pending";
    await judge.save();

    // Send new invitation (bounded timeout, never throws)
    const activationUrl = buildJudgeActivationUrl(rawToken);

    const emailResult = await sendJudgeInvitation({
      toEmail: judge.email,
      judgeName: judge.name,
      hackathonTitle: hackathon.title,
      activationUrl,
    });

    judge.invitationEmailStatus = emailResult.status;
    judge.invitationEmailMessageId = emailResult.messageId || "";
    judge.invitationEmailProvider = emailResult.provider || "";
    judge.lastInvitationSentAt = new Date();
    if (emailResult.status === "sent") {
      judge.invitationEmailError = "";
    } else {
      judge.invitationEmailError = emailResult.error || "Email delivery failed";
    }
    await judge.save();

    const isEmailSent = emailResult.status === "sent";

    res.status(200).json({
      success: true,
      message: isEmailSent
        ? `Activation email resent successfully to ${judge.email}.`
        : `Activation token refreshed, but email sending failed (${emailResult.error || "Delivery failed"}). Please retry or share the activation link.`,
      emailStatus: emailResult.status,
      ...(emailResult.status === "failed" ? { activationUrl } : {}),
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Diagnostic test for backend email delivery
// @route   POST /api/judge-accounts/:hackathonId/test-email
// @access  Private — Organizer or Admin only
// =============================================
const testEmailDiagnostic = async (req, res, next) => {
  try {
    const { hackathonId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found.",
      });
    }
    if (hackathon.organizer.toString() !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Only the hackathon organizer or admin can run email diagnostics.",
      });
    }

    const { testEmailDelivery, getEmailProviderStatus } = require("../services/emailService");
    const targetEmail = (req.body.toEmail || req.user.email).trim().toLowerCase();
    const providerStatus = getEmailProviderStatus();

    const result = await testEmailDelivery({ toEmail: targetEmail });

    res.status(result.status === "sent" ? 200 : 400).json({
      success: result.status === "sent",
      message: result.status === "sent"
        ? `Diagnostic test email sent successfully via ${result.provider} to ${targetEmail}`
        : `Diagnostic email delivery failed: ${result.error}`,
      providerStatus,
      result,
    });
  } catch (error) {
    next(error);
  }
};


// =============================================
// @desc    Remove a judge from a hackathon
// @route   DELETE /api/judge-accounts/:hackathonId/:judgeId
// @access  Private — Organizer only (must own hackathon)
// =============================================
const removeJudge = async (req, res, next) => {
  try {
    const { hackathonId, judgeId } = req.params;

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) {
      return res.status(404).json({
        success: false,
        message: "Hackathon not found.",
      });
    }

    if (hackathon.organizer.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Only the hackathon organizer can remove judges.",
      });
    }

    // Filter out judgeId from assignedJudges
    const initialCount = hackathon.assignedJudges.length;
    hackathon.assignedJudges = (hackathon.assignedJudges || []).filter(
      (id) => id.toString() !== judgeId.toString()
    );

    if (hackathon.assignedJudges.length === initialCount) {
      return res.status(404).json({
        success: false,
        message: "Judge was not assigned to this hackathon.",
      });
    }

    await hackathon.save();

    res.status(200).json({
      success: true,
      message: "Judge removed from hackathon successfully.",
      assignedJudgesCount: hackathon.assignedJudges.length,
    });
  } catch (error) {
    next(error);
  }
};


module.exports = { createJudge, listJudges, resendActivation, testEmailDiagnostic, removeJudge };
