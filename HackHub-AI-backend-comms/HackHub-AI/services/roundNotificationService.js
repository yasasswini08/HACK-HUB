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
const { getFrontendUrl } = require("../utils/frontendUrl");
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

    // 1. Eligible Students: Active/Finalized Teams & Registered Participants
    const [teams, registrations] = await Promise.all([
      Team.find({ hackathon: hackathon._id, status: { $in: ["active", "finalized"] } }).populate("members", "name email role"),
      Registration.find({ hackathon: hackathon._id, status: { $in: ["registered", "confirmed"] } })
        .populate("student", "name email role")
        .populate("user", "name email role"),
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
      const regUser = reg.student || reg.user;
      if (regUser && regUser.email) {
        const key = regUser.email.toLowerCase();
        if (!recipientMap.has(key)) {
          recipientMap.set(key, {
            userId: regUser._id,
            name: regUser.name,
            email: regUser.email,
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
          ? `${getFrontendUrl()}/judge/hackathons/${hackathon._id}/workspace`
          : recipient.role === "organizer"
          ? `${getFrontendUrl()}/organizer/hackathons/${hackathon._id}/workspace`
          : `${getFrontendUrl()}/student/hackathons/${hackathon._id}/workspace`;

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
  dispatchRoundClosedNotifications,
  dispatchEvaluationStartedNotifications,
  dispatchEvaluationCompletedNotifications,
  dispatchScheduleUpdatedNotifications,
  dispatchNextRoundAvailableNotifications,
};

async function collectParticipantAndStaffRecipients(hackathon, roundNumber = 1) {
  const [teams, registrations] = await Promise.all([
    Team.find({
      hackathon: hackathon._id,
      status: { $ne: "eliminated" },
      ...(Number(roundNumber) > 1 ? { currentQualifiedRound: { $gte: Number(roundNumber) } } : {}),
    }).populate("members", "name email role"),
    Number(roundNumber) === 1
      ? Registration.find({ hackathon: hackathon._id, status: { $in: ["registered", "confirmed"] } })
          .populate("student", "name email role")
          .populate("user", "name email role")
      : Promise.resolve([]),
  ]);

  const userIds = new Set();
  for (const team of teams) {
    for (const m of team.members || []) {
      const uid = m?._id || m?.user?._id || m?.user || m;
      if (uid) userIds.add(String(uid));
    }
  }
  for (const reg of registrations) {
    const regUser = reg.student || reg.user;
    if (regUser?._id) userIds.add(String(regUser._id));
  }
  if (hackathon.organizer?._id || hackathon.organizer) {
    userIds.add(String(hackathon.organizer._id || hackathon.organizer));
  }
  return Array.from(userIds);
}

async function dispatchRoundClosedNotifications(roundId) {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round || round.roundClosedNotifiedAt) return { skipped: true };

    round.roundClosedNotifiedAt = new Date();
    await round.save();

    const hackathon = await Hackathon.findById(round.hackathon);
    if (!hackathon) return { skipped: true };

    const recipients = await collectParticipantAndStaffRecipients(hackathon, round.roundNumber);
    const { notifyMany } = require("./notificationService");
    if (recipients.length > 0) {
      await notifyMany(recipients, {
        hackathon: hackathon._id,
        type: "round_closed",
        title: `Round ${round.roundNumber} Submissions Closed`,
        body: `Submissions for "${round.title || `Round ${round.roundNumber}`}" have closed. Evaluation and qualification are next.`,
        actionUrl: `/student/hackathons/${hackathon._id}/workspace`,
      });
    }
    return { success: true, count: recipients.length };
  } catch (err) {
    console.warn("[roundNotificationService] dispatchRoundClosedNotifications error:", err.message);
    return { success: false, error: err.message };
  }
}

async function dispatchEvaluationStartedNotifications(roundId) {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round || round.evaluationStartedNotifiedAt) return { skipped: true };

    round.evaluationStartedNotifiedAt = new Date();
    await round.save();

    const hackathon = await Hackathon.findById(round.hackathon);
    if (!hackathon) return { skipped: true };

    const recipients = await collectParticipantAndStaffRecipients(hackathon, round.roundNumber);
    const { notifyMany } = require("./notificationService");
    if (recipients.length > 0) {
      await notifyMany(recipients, {
        hackathon: hackathon._id,
        type: "evaluation_started",
        title: `Round ${round.roundNumber} Evaluation In Progress`,
        body: `Evaluation has started for "${round.title || `Round ${round.roundNumber}`}" of "${hackathon.title}".`,
        actionUrl: `/student/hackathons/${hackathon._id}/workspace`,
      });
    }
    return { success: true, count: recipients.length };
  } catch (err) {
    console.warn("[roundNotificationService] dispatchEvaluationStartedNotifications error:", err.message);
    return { success: false, error: err.message };
  }
}

async function dispatchEvaluationCompletedNotifications(roundId) {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round || round.evaluationCompletedNotifiedAt) return { skipped: true };

    round.evaluationCompletedNotifiedAt = new Date();
    await round.save();

    const hackathon = await Hackathon.findById(round.hackathon);
    if (!hackathon) return { skipped: true };

    const organizerId = hackathon.organizer?._id || hackathon.organizer;
    if (organizerId) {
      const { notify } = require("./notificationService");
      await notify({
        recipient: organizerId,
        hackathon: hackathon._id,
        type: "evaluation_completed",
        title: `Round ${round.roundNumber} Evaluation Completed`,
        body: `All submissions for "${round.title || `Round ${round.roundNumber}`}" have been evaluated. Generate qualification preview to publish results.`,
        actionUrl: `/organizer/hackathons/${hackathon._id}/workspace`,
      });
    }
    return { success: true };
  } catch (err) {
    console.warn("[roundNotificationService] dispatchEvaluationCompletedNotifications error:", err.message);
    return { success: false, error: err.message };
  }
}

async function dispatchScheduleUpdatedNotifications(roundId, scheduleSummary = "") {
  try {
    const round = await ReviewRound.findById(roundId);
    if (!round) return { skipped: true };
    const hackathon = await Hackathon.findById(round.hackathon);
    if (!hackathon) return { skipped: true };

    const recipients = await collectParticipantAndStaffRecipients(hackathon, round.roundNumber);
    const { notifyMany } = require("./notificationService");
    if (recipients.length > 0) {
      await notifyMany(recipients, {
        hackathon: hackathon._id,
        type: "schedule_updated",
        title: `Round ${round.roundNumber} Schedule Updated`,
        body: scheduleSummary || `Schedule updated for "${round.title || `Round ${round.roundNumber}`}" in "${hackathon.title}".`,
        actionUrl: `/student/hackathons/${hackathon._id}/workspace`,
      });
    }
    return { success: true, count: recipients.length };
  } catch (err) {
    console.warn("[roundNotificationService] dispatchScheduleUpdatedNotifications error:", err.message);
    return { success: false, error: err.message };
  }
}

async function dispatchNextRoundAvailableNotifications(hackathonId, roundId) {
  try {
    const round = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
    if (!round || round.nextRoundAvailableNotifiedAt) return { skipped: true };

    round.nextRoundAvailableNotifiedAt = new Date();
    await round.save();

    const hackathon = await Hackathon.findById(hackathonId);
    if (!hackathon) return { skipped: true };

    const recipients = await collectParticipantAndStaffRecipients(hackathon, round.roundNumber);
    const { notifyMany } = require("./notificationService");
    if (recipients.length > 0) {
      await notifyMany(recipients, {
        hackathon: hackathon._id,
        type: "round_unlocked",
        title: `Round ${round.roundNumber} Unlocked: ${round.title || `Round ${round.roundNumber}`}`,
        body: `Qualified teams can now proceed to Round ${round.roundNumber} of "${hackathon.title}".`,
        actionUrl: `/student/hackathons/${hackathon._id}/workspace`,
      });
    }
    return { success: true, count: recipients.length };
  } catch (err) {
    console.warn("[roundNotificationService] dispatchNextRoundAvailableNotifications error:", err.message);
    return { success: false, error: err.message };
  }
}
