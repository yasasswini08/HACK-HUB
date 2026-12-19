// =============================================
//      HackHub AI — Null / Unconfigured Provider
// =============================================
// Fails fast in < 1ms when no email provider is
// configured. Eliminates timeout hangs and socket
// errors completely.
// =============================================

const crypto = require("crypto");

function maskRecipient(addr) {
  const s = String(addr || "").trim().toLowerCase();
  if (!s) return "<empty>";
  const digest = crypto.createHash("sha256").update(s).digest("hex").slice(0, 10);
  const atIdx = s.lastIndexOf("@");
  if (atIdx > 0 && atIdx < s.length - 1) {
    return `***@${s.slice(atIdx + 1)}#${digest}`;
  }
  return `redacted#${digest}`;
}

class NullEmailProvider {
  constructor({ isProduction }) {
    this.name = "unconfigured";
    this.isProduction = isProduction;
  }

  async send({ to, subject, text, html }) {
    const rawList = Array.isArray(to) ? to : [to];
    const maskedRecipients = rawList.map(maskRecipient).join(", ");
    const recipients = rawList.join(", ");

    if (this.isProduction) {
      console.error(
        `[emailService] Email provider is not configured. Outbound email skipped.\n` +
          `  Recipients: ${maskedRecipients} (count=${rawList.length})\n` +
          `  Subject: <redacted len=${String(subject || "").length}>\n` +
          `  Configure BREVO_API_KEY in Render environment variables.`
      );

      return {
        status: "failed",
        error: "Email provider is not configured in production. Set BREVO_API_KEY in Render environment variables.",
        provider: "unconfigured",
      };
    }

    console.log(
      `[emailService] [DEV LOG] No email provider configured — logging email instead of sending.\n` +
        `  To: ${recipients}\n` +
        `  Subject: ${subject}\n` +
        `  Body: ${text || html || "(empty)"}`
    );

    return {
      status: "failed",
      error: "No email provider configured (dev mode log-only). Set BREVO_API_KEY to send emails.",
      provider: "unconfigured",
    };
  }
}

module.exports = NullEmailProvider;
