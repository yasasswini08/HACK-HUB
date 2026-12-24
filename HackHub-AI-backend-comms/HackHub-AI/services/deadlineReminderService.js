// =============================================
//   HackHub AI — Deadline Reminder Service
// =============================================
// Implements Phase 6: Automatic in-app deadline reminders
// 10 minutes before submission deadlines.
//
// Rules:
//   - Triggered at `submissionDeadline - 10 minutes`
//   - Works even when the student's browser is closed
//   - Survives server restarts
//   - Idempotent: Never sends duplicate reminders
//   - Suppresses reminders for participants who have ALREADY submitted
//   - Respects team membership and participant eligibility
//   - Handles deadline rescheduling gracefully
// =============================================

const ReviewRound = require("../models/ReviewRound");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const Registration = require("../models/Registration");
const Notification = require("../models/Notification");
const DeadlineReminderJob = require("../models/DeadlineReminderJob");
const { notify } = require("./notificationService");

let reminderInterval = null;

/**
 * Checks all active rounds and executes any reminders that are within
 * the 10-minute pre-deadline window.
 */
async function checkAndDispatchDeadlineReminders() {
  try {
    const now = new Date();
    const tenMinutesMs = 10 * 60 * 1000;

    // Find active rounds that have a configured endAt or deadline
    const activeRounds = await ReviewRound.find({
      status: "active",
      submissionStatus: "open",
      $or: [{ endAt: { $ne: null } }, { deadline: { $ne: null } }],
    });

    for (const round of activeRounds) {
      const deadline = new Date(round.endAt || round.deadline);
      const remainingMs = deadline.getTime() - now.getTime();

      // Cancel any stale scheduled reminder jobs that targeted an outdated deadline
      await DeadlineReminderJob.updateMany(
        {
          round: round._id,
          status: "scheduled",
          targetDeadline: { $ne: deadline },
        },
        { $set: { status: "cancelled" } }
      );

      // Case A: Deadline already passed — obsolete/expired
      if (remainingMs <= 0) {
        // Suppress any pending jobs as expired
        await DeadlineReminderJob.updateMany(
          { round: round._id, status: "scheduled", targetDeadline: { $lte: now } },
          { $set: { status: "expired" } }
        );
        continue;
      }

      // Case B: Not yet in the 10-minute window (more than 10 minutes away)
      if (remainingMs > tenMinutesMs) {
        // Ensure a scheduled job record exists for restart resilience
        const reminderTime = new Date(deadline.getTime() - tenMinutesMs);
        const existingJob = await DeadlineReminderJob.findOne({
          round: round._id,
          targetDeadline: deadline,
          status: { $in: ["scheduled", "completed"] },
        });

        if (!existingJob) {
          await DeadlineReminderJob.create({
            hackathon: round.hackathon,
            round: round._id,
            roundNumber: round.roundNumber,
            roundTitle: round.title || `Round ${round.roundNumber}`,
            targetDeadline: deadline,
            scheduledFor: reminderTime,
            status: "scheduled",
          });
        }
        continue;
      }

      // Case C: In the 10-minute window (remainingMs <= 10 mins && remainingMs > 0)
      // Check if reminder was already sent for this exact deadline
      const isAlreadyProcessed =
        round.deadlineReminderSent &&
        round.deadlineReminderLastDeadline &&
        new Date(round.deadlineReminderLastDeadline).getTime() === deadline.getTime();

      if (isAlreadyProcessed) {
        continue;
      }

      const existingCompletedJob = await DeadlineReminderJob.findOne({
        round: round._id,
        targetDeadline: deadline,
        status: "completed",
      });

      if (existingCompletedJob) {
        // Sync round document
        round.deadlineReminderSent = true;
        round.deadlineReminderLastDeadline = deadline;
        await round.save();
        continue;
      }

      // Execute 10-minute reminder dispatch!
      await executeDeadlineReminder(round, deadline);
    }
  } catch (error) {
    console.error(`[deadlineReminderService] Check cycle error: ${error.message}`);
  }
}

/**
 * Executes reminder creation for a specific round and deadline.
 * Suppresses notifications for teams that have already submitted.
 */
async function executeDeadlineReminder(round, deadline) {
  // Re-fetch persisted round before sending to guarantee stale jobs never act on outdated deadlines
  let freshRound = null;
  try {
    freshRound = await ReviewRound.findById(round._id);
  } catch (_) {}

  if (freshRound && String(freshRound._id) === String(round._id)) {
    const latestDeadline =
      freshRound.endAt || freshRound.deadline ? new Date(freshRound.endAt || freshRound.deadline) : null;
    const isClosedOrInactive =
      freshRound.status === "completed" ||
      freshRound.submissionStatus === "closed" ||
      (freshRound.status && freshRound.status !== "active");
    const deadlineSuperseded =
      Boolean(latestDeadline) &&
      (latestDeadline.getTime() !== deadline.getTime() || latestDeadline.getTime() <= Date.now());

    if (isClosedOrInactive || deadlineSuperseded) {
      try {
        await DeadlineReminderJob.updateMany(
          { round: round._id, targetDeadline: deadline, status: { $in: ["scheduled", "processing"] } },
          { $set: { status: "cancelled" } }
        );
      } catch (_) {}
      return {
        success: false,
        cancelled: true,
        reason: isClosedOrInactive
          ? "Round is no longer open for submissions."
          : "Target deadline was superseded or expired.",
      };
    }
  }

  const effectiveRound = freshRound && String(freshRound._id) === String(round._id) ? freshRound : round;
  const roundName = effectiveRound.title || `Round ${effectiveRound.roundNumber}`;
  console.log(
    `[deadlineReminderService] Executing 10-minute deadline reminder for "${roundName}" (Deadline: ${deadline.toISOString()})...`
  );

  // Mark/create job as processing
  let job = await DeadlineReminderJob.findOne({
    round: round._id,
    targetDeadline: deadline,
  });

  if (!job) {
    job = new DeadlineReminderJob({
      hackathon: round.hackathon,
      round: round._id,
      roundNumber: round.roundNumber,
      roundTitle: roundName,
      targetDeadline: deadline,
      scheduledFor: new Date(),
      status: "processing",
    });
  } else {
    job.status = "processing";
  }
  await job.save();

  const hackathon = await Hackathon.findById(round.hackathon);
  const hackathonTitle = hackathon?.title || "Hackathon";

  // 1. Fetch all active teams in the hackathon
  const teams = await Team.find({
    hackathon: round.hackathon,
    status: "active",
  }).populate("members", "_id name email");

  // 2. Identify which teams have already submitted for this round
  const submittedSubmissions = await Submission.find({
    hackathon: round.hackathon,
    $or: [
      { round: round._id },
      { "roundSubmissions.round": round._id },
      { roundNumber: round.roundNumber },
    ],
    status: { $in: ["submitted", "final"] },
  }).select("team");

  const submittedTeamIds = new Set(
    submittedSubmissions.map((s) => (s.team ? s.team.toString() : null)).filter(Boolean)
  );

  const notifiedUserIds = [];
  const suppressedTeamIds = [];

  // 3. Dispatch in-app notifications to unsubmitted teams only
  for (const team of teams) {
    const teamIdStr = team._id.toString();

    // SUPPRESS: If team already submitted, do not spam them!
    if (submittedTeamIds.has(teamIdStr)) {
      suppressedTeamIds.push(team._id);
      continue;
    }

    // Team has NOT submitted: notify all members
    for (const member of team.members || []) {
      const recipientId = member?._id || member?.user?._id || member?.user || member;
      if (!recipientId) continue;

      // Idempotency: verify this user hasn't already received a deadline reminder for this round today
      const alreadyNotified = await Notification.findOne({
        recipient: recipientId,
        hackathon: round.hackathon,
        type: "round_deadline_reminder",
        createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
      });

      if (!alreadyNotified) {
        await notify({
          recipient: recipientId,
          hackathon: round.hackathon,
          type: "round_deadline_reminder",
          title: `${roundName} Deadline Reminder`,
          body: `${roundName} submission deadline is in 10 minutes! Please submit your work for ${hackathonTitle} before the deadline.`,
          actionUrl: `/student/hackathons/${round.hackathon}/workspace/submissions`,
        });
        notifiedUserIds.push(recipientId);
      }
    }
  }

  // Also check individual solo registrations if any aren't on a team
  const soloRegistrations = await Registration.find({
    hackathon: round.hackathon,
    status: { $in: ["registered", "confirmed"] },
    team: null,
  }).populate("student", "_id name email");

  for (const reg of soloRegistrations) {
    const regUser = reg.student || reg.user;
    if (!regUser) continue;
    const recipientId = regUser._id || regUser;

    // Check if solo user submitted
    const userSubmission = await Submission.findOne({
      hackathon: round.hackathon,
      $or: [
        { round: round._id },
        { "roundSubmissions.round": round._id },
        { roundNumber: round.roundNumber },
      ],
      submittedBy: recipientId,
      status: { $in: ["submitted", "final"] },
    });

    if (userSubmission) continue; // Suppressed

    const alreadyNotified = await Notification.findOne({
      recipient: recipientId,
      hackathon: round.hackathon,
      type: "round_deadline_reminder",
      createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
    });

    if (!alreadyNotified) {
      await notify({
        recipient: recipientId,
        hackathon: round.hackathon,
        type: "round_deadline_reminder",
        title: `${roundName} Deadline Reminder`,
        body: `${roundName} submission deadline is in 10 minutes! Please submit your work for ${hackathonTitle} before the deadline.`,
        actionUrl: `/student/hackathons/${round.hackathon}/workspace/submissions`,
      });
      notifiedUserIds.push(recipientId);
    }
  }

  // Update round flags
  round.deadlineReminderSent = true;
  round.deadlineReminderSentAt = new Date();
  round.deadlineReminderLastDeadline = deadline;
  await round.save();

  // Complete job record
  job.status = "completed";
  job.completedAt = new Date();
  job.notifiedRecipients = notifiedUserIds;
  job.suppressedTeams = suppressedTeamIds;
  await job.save();

  console.log(
    `[deadlineReminderService] Completed reminder dispatch for "${roundName}": notified ${notifiedUserIds.length} participant(s), suppressed ${suppressedTeamIds.length} already-submitted team(s).`
  );

  return {
    success: true,
    roundId: round._id,
    notifiedCount: notifiedUserIds.length,
    suppressedTeamCount: suppressedTeamIds.length,
  };
}

/**
 * Starts the background periodic deadline checker.
 * Runs every 30 seconds.
 */
function initDeadlineReminderScheduler(intervalMs = 30000) {
  if (reminderInterval) {
    clearInterval(reminderInterval);
  }

  // Run initial check immediately
  checkAndDispatchDeadlineReminders().catch((err) => {
    console.warn("[deadlineReminderService] Initial check error:", err.message);
  });

  reminderInterval = setInterval(() => {
    checkAndDispatchDeadlineReminders();
  }, intervalMs);

  console.log(`[deadlineReminderService] Deadline reminder scheduler active (interval: ${intervalMs}ms)`);
}

/**
 * Stops the scheduler (e.g. for testing or graceful shutdown)
 */
function stopDeadlineReminderScheduler() {
  if (reminderInterval) {
    clearInterval(reminderInterval);
    reminderInterval = null;
  }
}

module.exports = {
  checkAndDispatchDeadlineReminders,
  executeDeadlineReminder,
  initDeadlineReminderScheduler,
  stopDeadlineReminderScheduler,
};
