// =============================================
//      HackHub AI — Email Service
// =============================================
// Sends transactional emails (registration
// confirmation, payment verification, etc).
//
// Design principle (spec section 10):
//   "Email failure must not delete a successful
//    registration. Store email delivery status and
//    allow retry/logging."
//
// This means EVERY function here:
//   - Never throws to the caller
//   - Always returns { status, error? } so the
//     caller can persist delivery status on the
//     relevant document (e.g. Registration.confirmationEmail)
//   - Logs failures to the console for operator visibility
//
// SMTP configuration (all optional — if unset, emails
// are logged instead of sent, so the app remains fully
// functional in a demo/dev environment with no mail
// server configured):
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM
// =============================================

let nodemailer;
try {
  // Lazily required so the service degrades gracefully
  // (log-only mode) in environments where the
  // "nodemailer" package hasn't been installed yet,
  // instead of crashing the whole server on boot.
  // eslint-disable-next-line global-require
  nodemailer = require("nodemailer");
} catch (e) {
  nodemailer = null;
}

let cachedTransporter = null;

const isSmtpConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const getTransporter = () => {
  if (!nodemailer || !isSmtpConfigured()) return null;
  if (cachedTransporter) return cachedTransporter;

  cachedTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    // Bounded timeouts prevent long hangs when SMTP is firewalled or unresponsive
    connectionTimeout: 4000, // 4 seconds to establish connection
    greetingTimeout: 4000,   // 4 seconds to receive initial greeting
    socketTimeout: 5000,     // 5 seconds socket inactivity timeout
  });

  return cachedTransporter;
};

// ---------------------------------------------
// sendEmail — low-level send with graceful fallback.
// Returns { status: "sent" | "failed", error?: string }
// Never throws. Guaranteed to complete within 5 seconds.
// ---------------------------------------------
const sendEmail = async ({ to, subject, html, text }) => {
  const transporter = getTransporter();

  if (!transporter) {
    // No SMTP configured (or nodemailer not installed).
    // Log the email so it's visible during development/
    // demo instead of silently disappearing.
    console.log(
      `[emailService] SMTP not configured — logging email instead of sending.\n` +
        `  To: ${to}\n  Subject: ${subject}\n  Body: ${text || html}`
    );
    return { status: "failed", error: "SMTP not configured" };
  }

  try {
    const fromAddress =
      process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER;

    // Strict 4.5-second cap so the API request is guaranteed to never hang
    const sendPromise = transporter.sendMail({
      from: fromAddress,
      to,
      subject,
      html,
      text,
    });

    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error("Connection timeout")), 4500);
    });

    await Promise.race([sendPromise, timeoutPromise]);
    return { status: "sent" };
  } catch (error) {
    console.error(`[emailService] Failed to send email to ${to}: ${error.message}`);
    return { status: "failed", error: error.message };
  }
};

// ---------------------------------------------
// sendRegistrationConfirmation — spec section 10.
// Includes hackathon name, registration ID, team name,
// payment status, registration date, important dates,
// next steps.
// ---------------------------------------------
const sendRegistrationConfirmation = async ({ toEmail, hackathon, registration, teamName }) => {
  const subject = `Registration Confirmed — HackHub AI`;

  const paymentLine =
    hackathon.registrationFee > 0
      ? `Payment status: Verified (₹${hackathon.registrationFee})`
      : `Payment status: Not required (free registration)`;

  const text = [
    `Your registration for "${hackathon.title}" is confirmed.`,
    ``,
    `Registration ID: ${registration._id}`,
    teamName ? `Team: ${teamName}` : null,
    paymentLine,
    `Registered on: ${new Date(registration.updatedAt || Date.now()).toLocaleString()}`,
    ``,
    `Important dates:`,
    `  Submission deadline: ${new Date(hackathon.submissionDeadline).toLocaleString()}`,
    ``,
    `Next steps: Watch your dashboard for team formation, problem allocation, and evaluation schedules.`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <h2>Registration Confirmed — HackHub AI</h2>
    <p>Your registration for <strong>${hackathon.title}</strong> is confirmed.</p>
    <ul>
      <li><strong>Registration ID:</strong> ${registration._id}</li>
      ${teamName ? `<li><strong>Team:</strong> ${teamName}</li>` : ""}
      <li><strong>${paymentLine}</strong></li>
      <li><strong>Submission deadline:</strong> ${new Date(hackathon.submissionDeadline).toLocaleString()}</li>
    </ul>
    <p>Watch your dashboard for team formation, problem allocation, and evaluation schedules.</p>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendJudgeInvitation — judge activation email.
// Sends a link for the judge to set their password
// and activate their account.
// ---------------------------------------------
const sendJudgeInvitation = async ({ toEmail, judgeName, hackathonTitle, activationUrl }) => {
  const subject = `You've been invited as a Judge — HackHub AI`;

  const text = [
    `Hello ${judgeName},`,
    ``,
    `You have been invited to be a Judge for "${hackathonTitle}" on HackHub AI.`,
    ``,
    `To activate your account and set your password, click the link below:`,
    `${activationUrl}`,
    ``,
    `This link will expire in 72 hours.`,
    ``,
    `If you did not expect this invitation, you can safely ignore this email.`,
  ].join("\n");

  const html = `
    <h2>Judge Invitation — HackHub AI</h2>
    <p>Hello <strong>${judgeName}</strong>,</p>
    <p>You have been invited to be a <strong>Judge</strong> for <strong>${hackathonTitle}</strong> on HackHub AI.</p>
    <p>To activate your account and set your password, click the button below:</p>
    <p><a href="${activationUrl}" style="display:inline-block;padding:12px 24px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">Activate Judge Account</a></p>
    <p style="color:#666;font-size:12px;">This link will expire in 72 hours. If you did not expect this invitation, you can safely ignore this email.</p>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendAnnouncementEmail — broadcasts hackathon announcement
// ---------------------------------------------
const sendAnnouncementEmail = async ({ toEmail, studentName, hackathonTitle, announcementContent, actionUrl }) => {
  const subject = `Announcement: ${hackathonTitle} — HackHub AI`;

  const text = [
    `Hello ${studentName || "Participant"},`,
    ``,
    `An announcement was published for "${hackathonTitle}":`,
    ``,
    `${announcementContent}`,
    ``,
    actionUrl ? `Open your Hackathon Workspace: ${actionUrl}` : "",
  ].filter(Boolean).join("\n");

  const html = `
    <h2>Announcement — ${hackathonTitle}</h2>
    <p>Hello <strong>${studentName || "Participant"}</strong>,</p>
    <div style="padding:16px;background:#FFF8E7;border-left:4px solid #FF6B35;border-radius:4px;margin:16px 0;">
      <p style="margin:0;font-size:15px;line-height:1.6;color:#1F2937;">${announcementContent.replace(/\n/g, "<br/>")}</p>
    </div>
    ${actionUrl ? `<p><a href="${actionUrl}" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">Open Hackathon Workspace</a></p>` : ""}
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendSubmissionConfirmationEmail — project submission receipt
// ---------------------------------------------
const sendSubmissionConfirmationEmail = async ({ toEmail, studentName, hackathonTitle, projectTitle, teamName, actionUrl }) => {
  const subject = `Submission Confirmed: ${hackathonTitle} — HackHub AI`;

  const text = [
    `Hello ${studentName || "Participant"},`,
    ``,
    `Your team "${teamName}" has successfully submitted "${projectTitle}" for "${hackathonTitle}".`,
    ``,
    `Your project is now locked and ready for evaluation.`,
    ``,
    actionUrl ? `View your submission in Hackathon Workspace: ${actionUrl}` : "",
  ].filter(Boolean).join("\n");

  const html = `
    <h2>Project Submitted — ${hackathonTitle}</h2>
    <p>Hello <strong>${studentName || "Participant"}</strong>,</p>
    <p>Your team <strong>"${teamName}"</strong> has successfully submitted <strong>"${projectTitle}"</strong> for <strong>${hackathonTitle}</strong>.</p>
    <p>Your deliverables are securely registered and queued for AI screening and judge review.</p>
    ${actionUrl ? `<p><a href="${actionUrl}" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">View Project in Workspace</a></p>` : ""}
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

module.exports = {
  sendEmail,
  sendRegistrationConfirmation,
  sendJudgeInvitation,
  sendAnnouncementEmail,
  sendSubmissionConfirmationEmail,
  isSmtpConfigured,
};

