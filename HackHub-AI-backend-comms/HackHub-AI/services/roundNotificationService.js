// =============================================
//   HackHub AI — Round Notification Service
// =============================================
// Handles:
//   - Phase 5: Round-start email notifications to
//     students, judges, and organizers when a round
//     transitions to "active".
//   - Idempotency & duplicate prevention.
// =============================================

const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const User = require("../models/User");
const Notification = require("../models/Notification");
const { sendRoundStartEmail } = require("./emailService");
const { notify } = require("./notificationService");

/**
 * Dispatches round-start email notifications and in-app alerts
 * to eligible participants, assigned judges, and the organizer.
 *
 * Idempotent: Tracks `roundStartEmailSent` on the ReviewRound document.
 */
async function dispatchRoundStartNotifications(roundId) {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round) {
      console.warn(`[roundNotificationService] Round ${roundId} not found`);
      return { skipped: true, reason: "round_not_found" };
    }

    // Only dispatch when round is genuinely active
    if (round.status !== "active") {
      console.warn(`[roundNotificationService] Round ${roundId} is not active (status: ${round.status})`);
      return { skipped: true, reason: "round_not_active" };
    }

    // Duplicate prevention: check if already dispatched
    if (round.roundStartEmailSent) {
      return { skipped: true, reason: "already_sent" };
    }

    // Set flag immediately to guard against concurrent runs
    round.roundStartEmailSent = true;
    round.roundStartEmailSentAt = new Date();
    await round.save();

    // Fetch hackathon with organizer & assigned judges
    const hackathon = await Hackathon.findById(round.hackathon)
      .populate("organizer", "name email role")
      .populate("assignedJudges", "name email role");

    if (!hackathon) {
      console.warn(`[roundNotificationService] Hackathon ${round.hackathon} not found for round ${roundId}`);
      return { skipped: true, reason: "hackathon_not_found" };
    }

    const roundName = round.title || `Round ${round.roundNumber}`;
    const startTime = round.startAt || round.activatedAt || new Date();
    const deadline = round.endAt || round.deadline || null;
    const roundRequirements =
      round.description ||
      round.purpose ||
      (round.submissionType === "presentation"
        ? "Prepare slide deck and demo presentation for evaluation."
        : "Complete code development, repository push, and documentation before the submission deadline.");

    const recipientMap = new Map(); // email -> { user, role, name, email }

    // 1. Eligible Students: Confirmed Teams & Confirmed Registrations
    const [teams, registrations] = await Promise.all([
      Team.find({ hackathon: hackathon._id, status: "active" }).populate("members", "name email role"),
      Registration.find({ hackathon: hackathon._id, status: "confirmed" }).populate("user", "name email role"),
    ]);

    teams.forEach((team) => {
      (team.members || []).forEach((m) => {
        const u = m.user || m;
        if (u && u.email) {
          recipientMap.set(u.email.toLowerCase(), {
            userId: u._id,
            name: u.name,
            email: u.email,
            role: "student",
          });
        }
      });
    });

    registrations.forEach((reg) => {
      if (reg.user && reg.user.email) {
        const key = reg.user.email.toLowerCase();
        if (!recipientMap.has(key)) {
          recipientMap.set(key, {
            userId: reg.user._id,
            name: reg.user.name,
            email: reg.user.email,
            role: "student",
          });
        }
      }
    });

    // 2. Assigned Judges
    (hackathon.assignedJudges || []).forEach((j) => {
      if (j && j.email) {
        recipientMap.set(j.email.toLowerCase(), {
          userId: j._id,
          name: j.name,
          email: j.email,
          role: "judge",
        });
      }
    });

    // 3. Organizer
    if (hackathon.organizer && hackathon.organizer.email) {
      recipientMap.set(hackathon.organizer.email.toLowerCase(), {
        userId: hackathon.organizer._id,
        name: hackathon.organizer.name,
        email: hackathon.organizer.email,
        role: "organizer",
      });
    }

    console.log(
      `[roundNotificationService] Dispatching round-start notifications for "${hackathon.title}" — ${roundName} to ${recipientMap.size} recipient(s)...`
    );

    let sentEmails = 0;
    let failedEmails = 0;

    for (const recipient of recipientMap.values()) {
      const workspaceUrl =
        recipient.role === "judge"
          ? `${process.env.FRONTEND_URL || "https://hack-hub-gules.vercel.app"}/judge/hackathons/${hackathon._id}/workspace`
          : recipient.role === "organizer"
          ? `${process.env.FRONTEND_URL || "https://hack-hub-gules.vercel.app"}/organizer/hackathons/${hackathon._id}/workspace`
          : `${process.env.FRONTEND_URL || "https://hack-hub-gules.vercel.app"}/student/hackathons/${hackathon._id}/workspace`;

      // 1. Send Email (asynchronous / non-blocking per recipient)
      sendRoundStartEmail({
        toEmail: recipient.email,
        recipientName: recipient.name,
        hackathonName: hackathon.title,
        roundName,
        startTime,
        deadline,
        roundRequirements,
        hackathonId: hackathon._id,
        actionUrl: workspaceUrl,
      })
        .then((res) => {
          if (res.status === "sent") sentEmails++;
          else failedEmails++;
        })
        .catch((err) => {
          failedEmails++;
          console.warn(`[roundNotificationService] Email delivery failed for ${recipient.email}:`, err.message);
        });

      // 2. In-App Notification (using Notification model)
      if (recipient.userId) {
        notify({
          recipient: recipient.userId,
          hackathon: hackathon._id,
          type: "round_started",
          title: `${roundName} Has Started!`,
          body: `${roundName} of "${hackathon.title}" has officially started. ${deadline ? `Submission deadline: ${new Date(deadline).toLocaleString()}` : ""}`,
          actionUrl: workspaceUrl,
        }).catch((err) => {
          console.warn(`[roundNotificationService] In-app notification creation note:`, err.message);
        });
      }
    }

    return {
      success: true,
      roundId,
      totalRecipients: recipientMap.size,
    };
  } catch (error) {
    console.error(`[roundNotificationService] Error dispatching round start notifications:`, error.message);
    return { success: false, error: error.message };
  }
}

module.exports = {
  dispatchRoundStartNotifications,
};
