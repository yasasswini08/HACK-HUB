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
  const subject = `Verify Your HackHub Judge Account`;

  const text = [
    `Hello ${judgeName},`,
    ``,
    `You have been invited to serve as an official Judge for "${hackathonTitle}" on HackHub AI.`,
    ``,
    `To verify your judge account and set your password, please click the link below:`,
    `${activationUrl}`,
    ``,
    `Important details:`,
    `  - Hackathon: ${hackathonTitle}`,
    `  - Security: This activation link is unique to you and will expire in 72 hours.`,
    `  - Role: Hackathon Judge (evaluation & scoring)`,
    ``,
    `If you did not expect this invitation or believe this was sent in error, please disregard this email.`,
    ``,
    `Best regards,`,
    `The HackHub AI Team`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; line-height: 1.6;">
      <div style="background: #111827; padding: 24px 32px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: #FFFFFF; font-size: 22px; margin: 0; font-weight: 700; letter-spacing: -0.5px;">HackHub AI</h1>
        <p style="color: #9CA3AF; font-size: 14px; margin: 6px 0 0 0;">Judge Account Verification</p>
      </div>
      <div style="background: #FFFFFF; padding: 32px; border: 1px solid #E5E7EB; border-top: none; border-radius: 0 0 12px 12px;">
        <h2 style="color: #111827; font-size: 18px; margin-top: 0;">Welcome, ${judgeName}!</h2>
        <p>You have been invited by the organizer to serve as an official Judge for <strong>${hackathonTitle}</strong> on HackHub AI.</p>
        <p>Please verify your judge account and set up your secure password to access the Judge Workspace and begin reviewing project submissions.</p>
        
        <div style="margin: 28px 0; text-align: center;">
          <a href="${activationUrl}" style="display: inline-block; padding: 14px 28px; background-color: #FF6B35; color: #FFFFFF; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px; box-shadow: 0 4px 6px rgba(255, 107, 53, 0.25);">
            Verify Judge Account & Set Password
          </a>
        </div>

        <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; margin: 24px 0;">
          <p style="font-size: 13px; color: #4B5563; margin: 0 0 8px 0; font-weight: 600;">Button not working? Copy and paste this URL into your browser:</p>
          <a href="${activationUrl}" style="font-size: 12px; color: #FF6B35; word-break: break-all; text-decoration: underline;">${activationUrl}</a>
        </div>

        <ul style="font-size: 13px; color: #6B7280; padding-left: 20px; margin: 20px 0; line-height: 1.7;">
          <li><strong>Hackathon:</strong> ${hackathonTitle}</li>
          <li><strong>Expiry notice:</strong> This link is valid for <strong>72 hours</strong>.</li>
          <li><strong>Security:</strong> Do not share this link with anyone else.</li>
        </ul>

        <p style="color: #9CA3AF; font-size: 12px; margin-top: 28px; border-top: 1px solid #F3F4F6; padding-top: 16px;">
          If you were not expecting this invitation, you can safely ignore this email. No account will be activated without your confirmation.
        </p>
      </div>
    </div>
  `;

  return sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// sendJudgeAssignmentNotice — notification email for existing verified judges
// ---------------------------------------------
const sendJudgeAssignmentNotice = async ({ toEmail, judgeName, hackathonTitle, workspaceUrl }) => {
  const subject = `You have been assigned to judge ${hackathonTitle} — HackHub AI`;

  const text = [
    `Hello ${judgeName},`,
    ``,
    `You have been assigned as an official Judge for "${hackathonTitle}" on HackHub AI.`,
    ``,
    `Since you already have an active HackHub judge account, you can access your Judge Workspace directly:`,
    `${workspaceUrl}`,
    ``,
    `Best regards,`,
    `The HackHub AI Team`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; line-height: 1.6;">
      <div style="background: #111827; padding: 24px 32px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: #FFFFFF; font-size: 22px; margin: 0; font-weight: 700;">HackHub AI</h1>
        <p style="color: #9CA3AF; font-size: 14px; margin: 6px 0 0 0;">New Hackathon Assignment</p>
      </div>
      <div style="background: #FFFFFF; padding: 32px; border: 1px solid #E5E7EB; border-top: none; border-radius: 0 0 12px 12px;">
        <h2 style="color: #111827; font-size: 18px; margin-top: 0;">Hello, ${judgeName}!</h2>
        <p>You have been assigned as an official Judge for <strong>${hackathonTitle}</strong> on HackHub AI.</p>
        <p>Your account is already active. You can log in and view the hackathon in your Judge Workspace.</p>
        
        <div style="margin: 28px 0; text-align: center;">
          <a href="${workspaceUrl}" style="display: inline-block; padding: 14px 28px; background-color: #FF6B35; color: #FFFFFF; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px;">
            Go to Judge Workspace
          </a>
        </div>

        <p style="font-size: 13px; color: #6B7280;">
          Direct link: <a href="${workspaceUrl}" style="color: #FF6B35; word-break: break-all;">${workspaceUrl}</a>
        </p>
      </div>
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
// sendWelcomeEmail — Phase 4: Welcome email after account creation
// ---------------------------------------------
const sendWelcomeEmail = async ({ toEmail, name, userId, role = "student" }) => {
  try {
    const User = require("../models/User");
    if (userId) {
      const existingUser = await User.findById(userId);
      if (existingUser && existingUser.welcomeEmailSent) {
        return { status: "skipped", reason: "already_sent", provider: "none" };
      }
    }

    const firstName = (name || "Innovator").trim().split(" ")[0] || "Innovator";
    const subject = "Welcome to HackHub — Your Innovation Journey Starts Here!";

    const text = [
      `Hi ${firstName},`,
      ``,
      `Thank you for joining HackHub!`,
      ``,
      `HackHub is your space to explore hackathons, showcase your skills, collaborate with talented innovators, and transform your ideas into real-world solutions.`,
      ``,
      `Whether you're participating as a student, organizing an exciting hackathon, or evaluating innovative ideas as a judge, we're here to support your journey.`,
      ``,
      `Explore opportunities, challenge yourself, and turn your creativity into impact.`,
      ``,
      `Your next big idea starts here.`,
      ``,
      `Welcome aboard!`,
      ``,
      `Team HackHub`,
    ].join("\n");

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; line-height: 1.6; padding: 24px; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF;">
        <div style="border-bottom: 2px solid #FF4D26; padding-bottom: 16px; margin-bottom: 24px;">
          <h2 style="color: #FF4D26; margin: 0; font-size: 22px;">Welcome to HackHub!</h2>
          <p style="color: #6B7280; font-size: 14px; margin: 4px 0 0 0;">Your Innovation Journey Starts Here</p>
        </div>
        <p style="font-size: 16px;">Hi <strong>${firstName}</strong>,</p>
        <p>Thank you for joining HackHub!</p>
        <p>HackHub is your space to explore hackathons, showcase your skills, collaborate with talented innovators, and transform your ideas into real-world solutions.</p>
        <p>Whether you're participating as a student, organizing an exciting hackathon, or evaluating innovative ideas as a judge, we're here to support your journey.</p>
        <p>Explore opportunities, challenge yourself, and turn your creativity into impact.</p>
        <p style="font-weight: bold; color: #FF4D26; font-size: 16px; margin-top: 20px;">Your next big idea starts here.</p>
        <p style="margin-top: 24px;">Welcome aboard!<br/><strong>Team HackHub</strong></p>
      </div>
    `;

    const result = await sendEmail({ to: toEmail, subject, html, text });

    if (userId && (result.status === "sent" || result.status === "skipped" || result.provider === "unconfigured")) {
      await User.findByIdAndUpdate(userId, {
        welcomeEmailSent: true,
        welcomeEmailSentAt: new Date(),
      });
    }

    return result;
  } catch (error) {
    console.error(`[emailService] sendWelcomeEmail error: ${error.message}`);
    return { status: "failed", error: error.message };
  }
};

// ---------------------------------------------
// sendRoundStartEmail — Phase 5: Round-start email notification
// ---------------------------------------------
const sendRoundStartEmail = async ({
  toEmail,
  recipientName,
  hackathonName,
  roundName,
  startTime,
  deadline,
  roundRequirements,
  hackathonId,
  actionUrl,
}) => {
  try {
    const firstName = (recipientName || "Innovator").trim().split(" ")[0] || "Innovator";
    const subject = `${hackathonName} — ${roundName} Has Started!`;

    const startDisplay = startTime ? new Date(startTime).toLocaleString() : "Now active";
    const deadlineDisplay = deadline ? new Date(deadline).toLocaleString() : "As per round timeline";
    const reqDisplay = roundRequirements || "Review instructions and complete all required deliverables.";
    const workspaceUrl = actionUrl || `${process.env.FRONTEND_URL || "https://hack-hub-gules.vercel.app"}/student/hackathons/${hackathonId}/workspace`;

    const text = [
      `Hi ${firstName},`,
      ``,
      `${roundName} of ${hackathonName} has started!`,
      ``,
      `Round details:`,
      ``,
      `- Round: ${roundName}`,
      `- Start time: ${startDisplay}`,
      `- Submission deadline: ${deadlineDisplay}`,
      `- Requirements: ${reqDisplay}`,
      ``,
      `Please review the instructions and complete the required actions before the deadline.`,
      ``,
      `Open HackHub to view the round details: ${workspaceUrl}`,
      ``,
      `Best wishes,`,
      ``,
      `Team HackHub`,
    ].join("\n");

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; line-height: 1.6; padding: 24px; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF;">
        <div style="border-bottom: 2px solid #FF4D26; padding-bottom: 16px; margin-bottom: 20px;">
          <h2 style="color: #FF4D26; margin: 0; font-size: 20px;">${hackathonName}</h2>
          <p style="color: #111827; font-size: 16px; font-weight: bold; margin: 6px 0 0 0;">${roundName} Has Started!</p>
        </div>
        <p>Hi <strong>${firstName}</strong>,</p>
        <p><strong>${roundName}</strong> of <strong>${hackathonName}</strong> has started!</p>
        <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; margin: 20px 0;">
          <h4 style="margin: 0 0 10px 0; font-size: 14px; text-transform: uppercase; color: #4B5563;">Round details:</h4>
          <ul style="margin: 0; padding-left: 20px; line-height: 1.8; font-size: 14px;">
            <li><strong>Round:</strong> ${roundName}</li>
            <li><strong>Start time:</strong> ${startDisplay}</li>
            <li><strong>Submission deadline:</strong> ${deadlineDisplay}</li>
            <li><strong>Requirements:</strong> ${reqDisplay}</li>
          </ul>
        </div>
        <p>Please review the instructions and complete the required actions before the deadline.</p>
        <div style="margin: 24px 0;">
          <a href="${workspaceUrl}" style="display: inline-block; padding: 12px 24px; background: #FF4D26; color: #FFFFFF; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px;">Open HackHub</a>
        </div>
        <p style="margin-top: 24px;">Best wishes,<br/><strong>Team HackHub</strong></p>
      </div>
    `;

    return await sendEmail({ to: toEmail, subject, html, text });
  } catch (error) {
    console.error(`[emailService] sendRoundStartEmail error: ${error.message}`);
    return { status: "failed", error: error.message };
  }
};

// ---------------------------------------------
// sendMemberRemovedEmail — triggered when a team leader removes a teammate (Requirement 5)
// ---------------------------------------------
const sendMemberRemovedEmail = async ({ toEmail, participantName, teamName, hackathonName }) => {
  const subject = "HackHub — Update to Your Team Membership";
  const name = participantName || "Participant";
  const team = teamName || "your team";
  const hackathon = hackathonName || "the hackathon";

  const text = [
    `Hi ${name},`,
    ``,
    `We regret to inform you that you have been removed from the team "${team}" for the hackathon "${hackathon}" by your team leader.`,
    ``,
    `You are no longer listed as a member of this team.`,
    ``,
    `If you believe this change was made in error, please contact your team leader or the hackathon organizer.`,
    ``,
    `Thank you,`,
    `HackHub Team`,
  ].join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; padding: 24px; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF;">
      <div style="margin-bottom: 20px;">
        <h2 style="color: #FF4D26; margin: 0 0 8px 0; font-size: 20px; font-weight: 700;">HackHub — Update to Your Team Membership</h2>
      </div>
      <p style="font-size: 15px; margin: 0 0 16px 0;">Hi <strong>${name}</strong>,</p>
      <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
        We regret to inform you that you have been removed from the team "<strong>${team}</strong>" for the hackathon "<strong>${hackathon}</strong>" by your team leader.
      </p>
      <div style="background: #FEF2F2; border-left: 4px solid #EF4444; padding: 12px 16px; border-radius: 6px; margin: 16px 0;">
        <p style="margin: 0; color: #991B1B; font-size: 14px; font-weight: 500;">
          You are no longer listed as a member of this team.
        </p>
      </div>
      <p style="font-size: 14px; color: #4B5563; line-height: 1.6; margin: 16px 0;">
        If you believe this change was made in error, please contact your team leader or the hackathon organizer.
      </p>
      <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 24px 0;" />
      <p style="font-size: 14px; color: #6B7280; margin: 0;">
        Thank you,<br />
        <strong>HackHub Team</strong>
      </p>
    </div>
  `;

  return await sendEmail({ to: toEmail, subject, html, text });
};

// ---------------------------------------------
// generateTeamInvitationEmail — builds subject, text, and html for team invitation
// ---------------------------------------------
const generateTeamInvitationEmail = ({
  participantName,
  teamLeaderName,
  teamName,
  hackathonName,
  teamInviteCode,
  joinUrl,
}) => {
  const recipientName = participantName || "Innovator";
  const leaderName = teamLeaderName || "Your team leader";
  const team = teamName || "your team";
  const hackathon = hackathonName || "the hackathon";
  const code = String(teamInviteCode || "").padStart(6, "0");
  const joinLink = joinUrl || `${process.env.FRONTEND_URL || "https://hack-hub-gules.vercel.app"}/student/hackathons`;

  const subject = `You're Invited to Join ${team} on HackHub`;

  const text = [
    `Hi ${recipientName},`,
    ``,
    `${leaderName} has invited you to join the team "${team}" for the hackathon "${hackathon}" on HackHub.`,
    ``,
    `Your Team Invite Code: ${code}`,
    ``,
    `How to join:`,
    `1. Log in to your existing HackHub account.`,
    `2. Open the hackathon registration for "${hackathon}".`,
    `3. In Step 1 (Team Details), select the "Join with Code" option.`,
    `4. Enter the six-digit invite code shown above: ${code}`,
    `5. Verify the team details and confirm joining to proceed through Skills & Preferences and Review.`,
    ``,
    joinLink ? `Join Team Link: ${joinLink}` : ``,
    ``,
    `Please note that joining is subject to hackathon eligibility, team capacity, and the organizer's team-finalization status.`,
    ``,
    `We look forward to seeing you collaborate!`,
    ``,
    `Best regards,`,
    `HackHub Team`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1F2937; padding: 24px; border: 1px solid #E5E7EB; border-radius: 12px; background: #FFFFFF; line-height: 1.6;">
      <div style="border-bottom: 2px solid #FF4D26; padding-bottom: 16px; margin-bottom: 20px;">
        <h2 style="color: #FF4D26; margin: 0; font-size: 20px; font-weight: 700;">HackHub — Team Invitation</h2>
        <p style="color: #6B7280; font-size: 14px; margin: 4px 0 0 0;">${hackathon}</p>
      </div>

      <p style="font-size: 15px; margin: 0 0 16px 0;">Hi <strong>${recipientName}</strong>,</p>

      <p style="font-size: 15px; margin: 0 0 16px 0;">
        <strong>${leaderName}</strong> has invited you to join the team "<strong>${team}</strong>" for the hackathon "<strong>${hackathon}</strong>" on HackHub.
      </p>

      <!-- Prominent 6-digit code display card -->
      <div style="background: #EEF4FF; border: 2px dashed #3B82F6; border-radius: 12px; padding: 20px; text-align: center; margin: 24px 0;">
        <span style="display: block; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #1E40AF; margin-bottom: 8px;">
          Your Team Invite Code
        </span>
        <span style="display: inline-block; font-size: 36px; font-weight: 800; letter-spacing: 6px; color: #1E3A8A; font-family: monospace; background: #FFFFFF; padding: 8px 24px; border-radius: 8px; border: 1px solid #BFDBFE;">
          ${code}
        </span>
        <p style="font-size: 12px; color: #3B82F6; margin: 10px 0 0 0; font-weight: 500;">
          Share or enter this exact 6-digit code to join
        </p>
      </div>

      <div style="background: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <h4 style="margin: 0 0 10px 0; font-size: 14px; text-transform: uppercase; color: #374151; font-weight: 700;">How to join:</h4>
        <ol style="margin: 0; padding-left: 20px; line-height: 1.8; font-size: 14px; color: #4B5563;">
          <li>Log in to your existing HackHub account.</li>
          <li>Open the hackathon registration for: <strong>${hackathon}</strong>.</li>
          <li>In <strong>Step 1 (Team Details)</strong>, select the <strong>Join with Code</strong> option.</li>
          <li>Enter the six-digit invite code shown above: <strong style="font-family: monospace; color: #1E3A8A;">${code}</strong>.</li>
          <li>Verify the team details and confirm joining to proceed through Skills & Preferences and Review.</li>
        </ol>
      </div>

      ${
        joinLink
          ? `<div style="text-align: center; margin: 24px 0;">
              <a href="${joinLink}" style="display: inline-block; padding: 12px 28px; background: #FF4D26; color: #FFFFFF; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 15px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                Open HackHub & Join Team
              </a>
            </div>`
          : ""
      }

      <div style="background: #FEF3C7; border-left: 4px solid #F59E0B; padding: 10px 14px; border-radius: 4px; margin: 20px 0;">
        <p style="margin: 0; font-size: 12px; color: #92400E; line-height: 1.5;">
          <strong>Notice:</strong> Joining is subject to hackathon eligibility, team capacity, and the organizer's team-finalization status.
        </p>
      </div>

      <p style="font-size: 14px; color: #4B5563; margin-top: 20px;">
        We look forward to seeing you collaborate!
      </p>

      <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 24px 0;" />

      <p style="font-size: 13px; color: #6B7280; margin: 0;">
        Best regards,<br />
        <strong>HackHub Team</strong>
      </p>
    </div>
  `;

  return { subject, text, html };
};

// ---------------------------------------------
// sendTeamInvitationEmail — triggered when a team leader invites a teammate via email (Dual Invitation System)
// ---------------------------------------------
const sendTeamInvitationEmail = async (params) => {
  const { toEmail } = params;
  const { subject, text, html } = generateTeamInvitationEmail(params);
  return await sendEmail({ to: toEmail, subject, html, text });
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
  sendJudgeAssignmentNotice,
  sendAnnouncementEmail,
  sendSubmissionConfirmationEmail,
  sendNotificationEmail,
  sendWelcomeEmail,
  sendRoundStartEmail,
  sendMemberRemovedEmail,
  sendTeamInvitationEmail,
  generateTeamInvitationEmail,
  testEmailDelivery,
  getEmailProviderStatus,
  isSmtpConfigured,
};
