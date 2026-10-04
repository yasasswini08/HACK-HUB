// =============================================
//      HackHub AI — Null / Unconfigured Provider
// =============================================
// Fails fast in < 1ms when no email provider is
// configured. Eliminates timeout hangs and socket
// errors completely.
// =============================================

class NullEmailProvider {
  constructor({ isProduction }) {
    this.name = "unconfigured";
    this.isProduction = isProduction;
  }

  async send({ to, subject, text, html }) {
    const recipients = Array.isArray(to) ? to.join(", ") : to;

    if (this.isProduction) {
      console.error(
        `[emailService] Email provider is not configured. Outbound email skipped.\n` +
          `  To: ${recipients}\n` +
          `  Subject: ${subject}\n` +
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
