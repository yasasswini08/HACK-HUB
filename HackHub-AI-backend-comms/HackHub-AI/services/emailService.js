// =============================================
//      HackHub AI — Email Service (HTTPS API)
// =============================================
// Centralized transactional email service.
// Migrated from direct SMTP to Transactional HTTPS API
// (Resend / SendGrid) to bypass Render outbound SMTP
// port restrictions (ports 25, 465, 587 blocked).
//
// Design principles:
//   - Uses HTTPS APIs (port 443) exclusively in production
//   - Fails fast in < 1ms if email provider is unconfigured
//   - Never throws to the caller
//   - Never exposes API keys in logs or responses
//   - Stores status (sent/failed) and messageId for tracking
// =============================================

const { getEmailProvider, isSmtpConfigured } = require("./email");

/**
 * Returns safe diagnostic information about the active email transport.
 * Never leaks API keys or secrets.
 */
const getEmailProviderStatus = () => {
  const provider = getEmailProvider();
  return {
    provider: provider.name,
    isConfigured: provider.name !== "unconfigured",
    fromAddress: provider.fromEmail || provider.from || "default",
    mode: provider.name === "smtp" ? "direct_smtp" : provider.name === "unconfigured" ? "none" : "https_api",
  };
};

// ---------------------------------------------
// sendEmail — unified transport function.
// Always returns { status: "sent" | "failed", messageId?, error?, provider }
// Never throws. Guaranteed to resolve within bounded timeout.
// ---------------------------------------------
const sendEmail = async ({ to, subject, html, text, from }) => {
  try {
    const provider = getEmailProvider();
    return await provider.send({ to, subject, html, text, from });
  } catch (error) {
    console.error(`[emailService] Unexpected error sending email: ${error.message}`);
    return {
      status: "failed",
      error: error.message || "Failed to dispatch email",
      provider: "unknown",
    };
  }
};

// ---------------------------------------------
// sendRegistrationConfirmation — student registration receipt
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
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937;">
      <h2 style="color: #FF6B35; margin-bottom: 8px;">Registration Confirmed — HackHub AI</h2>
      <p>Your registration for <strong>${hackathon.title}</strong> is confirmed.</p>
      <div style="background: #F3F4F6; padding: 16px; border-radius: 8px; margin: 16px 0;">
        <ul style="margin: 0; padding-left: 20px; line-height: 1.8;">
          <li><strong>Registration ID:</strong> ${registration._id}</li>
          ${teamName ? `<li><strong>Team:</strong> ${teamName}</li>` : ""}
          <li><strong>${paymentLine}</strong></li>
          <li><strong>Submission deadline:</strong> ${new Date(hackathon.submissionDeadline).toLocaleString()}</li>
        </ul>
      </div>
      <p style="font-size: 14px; color: #4B5563;">Watch your dashboard for team formation, problem allocation, and evaluation schedules.</p>
    </div>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendJudgeInvitation — judge activation email with one-time link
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
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937;">
      <h2 style="color: #FF6B35; margin-bottom: 8px;">Judge Invitation — HackHub AI</h2>
      <p>Hello <strong>${judgeName}</strong>,</p>
      <p>You have been invited to be a <strong>Judge</strong> for <strong>${hackathonTitle}</strong> on HackHub AI.</p>
      <p>To activate your account and set your password, click the button below:</p>
      <div style="margin: 24px 0;">
        <a href="${activationUrl}" style="display:inline-block;padding:12px 24px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;font-size:15px;">Activate Judge Account</a>
      </div>
      <p style="font-size: 13px; color: #6B7280; line-height: 1.5;">
        Or copy and paste this link into your browser:<br/>
        <a href="${activationUrl}" style="color: #FF6B35; word-break: break-all;">${activationUrl}</a>
      </p>
      <p style="color:#9CA3AF;font-size:12px;margin-top:24px;border-top:1px solid #E5E7EB;padding-top:12px;">This link will expire in 72 hours. If you did not expect this invitation, you can safely ignore this email.</p>
    </div>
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
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937;">
      <h2 style="color: #FF6B35; margin-bottom: 8px;">Announcement — ${hackathonTitle}</h2>
      <p>Hello <strong>${studentName || "Participant"}</strong>,</p>
      <div style="padding:16px;background:#FFF8E7;border-left:4px solid #FF6B35;border-radius:4px;margin:16px 0;">
        <p style="margin:0;font-size:15px;line-height:1.6;color:#1F2937;">${announcementContent.replace(/\n/g, "<br/>")}</p>
      </div>
      ${actionUrl ? `<p><a href="${actionUrl}" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">Open Hackathon Workspace</a></p>` : ""}
    </div>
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
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937;">
      <h2 style="color: #FF6B35; margin-bottom: 8px;">Project Submitted — ${hackathonTitle}</h2>
      <p>Hello <strong>${studentName || "Participant"}</strong>,</p>
      <p>Your team <strong>"${teamName}"</strong> has successfully submitted <strong>"${projectTitle}"</strong> for <strong>${hackathonTitle}</strong>.</p>
      <p>Your deliverables are securely registered and queued for AI screening and judge review.</p>
      ${actionUrl ? `<p><a href="${actionUrl}" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">View Project in Workspace</a></p>` : ""}
    </div>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendNotificationEmail — general notification email
// ---------------------------------------------
const sendNotificationEmail = async ({ toEmail, recipientName, subject, title, body, actionUrl, buttonText = "View in HackHub" }) => {
  const text = [
    recipientName ? `Hello ${recipientName},` : "Hello,",
    ``,
    body,
    ``,
    actionUrl ? `${buttonText}: ${actionUrl}` : "",
  ].filter(Boolean).join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937;">
      <h2 style="color: #FF6B35; margin-bottom: 8px;">${title || subject}</h2>
      <p>${recipientName ? `Hello <strong>${recipientName}</strong>,` : "Hello,"}</p>
      <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; margin: 16px 0;">
        <p style="margin: 0; font-size: 15px; line-height: 1.6;">${(body || "").replace(/\n/g, "<br/>")}</p>
      </div>
      ${actionUrl ? `<p><a href="${actionUrl}" style="display:inline-block;padding:10px 20px;background:#FF6B35;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">${buttonText}</a></p>` : ""}
    </div>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// testEmailDelivery — diagnostic tool for testing HTTPS provider connection
// ---------------------------------------------
const testEmailDelivery = async ({ toEmail } = {}) => {
  const targetEmail = (toEmail || process.env.BREVO_FROM_EMAIL || process.env.RESEND_ACCOUNT_EMAIL || "yasasswini.idimukkala.27@gmail.com").trim();
  const startTime = Date.now();
  const subject = `HackHub AI — Email System Diagnostic Test`;
  const text = `This is a diagnostic test email from HackHub AI backend confirming HTTPS email delivery. Timestamp: ${new Date().toISOString()}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; border: 1px solid #E5E7EB; border-radius: 8px; padding: 20px;">
      <h3 style="color: #10B981; margin-top: 0;">✓ HackHub AI Email Diagnostic Passed</h3>
      <p>This email confirms that the HackHub AI backend successfully reached the transactional email provider over HTTPS.</p>
      <table style="width: 100%; font-size: 13px; color: #4B5563; border-collapse: collapse;">
        <tr><td style="padding: 4px 0;"><strong>Timestamp:</strong></td><td>${new Date().toISOString()}</td></tr>
        <tr><td style="padding: 4px 0;"><strong>Transport:</strong></td><td>HTTPS API</td></tr>
      </table>
    </div>
  `;

  const result = await sendEmail({ to: targetEmail, subject, html, text });
  const latencyMs = Date.now() - startTime;

  return {
    ...result,
    latencyMs,
    recipient: targetEmail,
  };
};

module.exports = {
  sendEmail,
  sendRegistrationConfirmation,
  sendJudgeInvitation,
  sendAnnouncementEmail,
  sendSubmissionConfirmationEmail,
  sendNotificationEmail,
  testEmailDelivery,
  getEmailProviderStatus,
  isSmtpConfigured,
};
