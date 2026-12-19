// =============================================
//      HackHub AI — Email Provider Factory
// =============================================
// Selects the transactional email provider.
//
// Policy:
//   1. Brevo HTTPS API is the primary transactional email provider
//      (POST https://api.brevo.com/v3/smtp/email over HTTPS port 443).
//   2. Resend / SendGrid supported as alternates.
//   3. NEVER automatically falls back to SMTP in production.
//   4. Fails fast in < 1ms if provider key is missing,
//      without hanging or attempting blocked ports.
// =============================================

const BrevoProvider = require("./brevoProvider");
const ResendProvider = require("./resendProvider");
const SendGridProvider = require("./sendgridProvider");
const SmtpProvider = require("./smtpProvider");
const NullEmailProvider = require("./nullProvider");
const { isHardenedEnv } = require("../../config/env");

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createEmailProvider() {
  const isRender = process.env.RENDER === "true" || process.env.IS_RENDER === "true";
  const isProduction = isHardenedEnv() || isRender;

  // 1. Brevo HTTPS Provider (Primary)
  if (process.env.BREVO_API_KEY) {
    return new BrevoProvider({
      apiKey: process.env.BREVO_API_KEY,
      fromEmail: process.env.BREVO_FROM_EMAIL || "yasasswini.idimukkala.27@gmail.com",
      fromName: process.env.BREVO_FROM_NAME || "HackHub AI",
    });
  }

  // 2. Resend HTTPS Provider (Alternate)
  if (process.env.RESEND_API_KEY) {
    return new ResendProvider({
      apiKey: process.env.RESEND_API_KEY,
      from: process.env.RESEND_FROM || process.env.EMAIL_FROM || "HackHub AI <onboarding@resend.dev>",
    });
  }

  // 3. SendGrid HTTPS Provider (Alternate)
  if (process.env.SENDGRID_API_KEY) {
    return new SendGridProvider({
      apiKey: process.env.SENDGRID_API_KEY,
      from: process.env.SENDGRID_FROM || process.env.EMAIL_FROM,
    });
  }

  // 4. Explicit EMAIL_API_KEY mapping
  if (process.env.EMAIL_API_KEY) {
    const providerName = (process.env.EMAIL_PROVIDER || "brevo").toLowerCase();
    if (providerName === "brevo") {
      return new BrevoProvider({
        apiKey: process.env.EMAIL_API_KEY,
        fromEmail: process.env.BREVO_FROM_EMAIL || process.env.EMAIL_FROM,
        fromName: process.env.BREVO_FROM_NAME || "HackHub AI",
      });
    }
    if (providerName === "sendgrid") {
      return new SendGridProvider({
        apiKey: process.env.EMAIL_API_KEY,
        from: process.env.EMAIL_FROM,
      });
    }
    return new ResendProvider({
      apiKey: process.env.EMAIL_API_KEY,
      from: process.env.EMAIL_FROM || "HackHub AI <onboarding@resend.dev>",
    });
  }

  // 5. SMTP Provider when configured or explicitly requested via EMAIL_PROVIDER=smtp
  const explicitProvider = (process.env.EMAIL_PROVIDER || "").toLowerCase();
  const isOptedOut = explicitProvider === "none" || explicitProvider === "null";
  if (!isOptedOut && (explicitProvider === "smtp" || isSmtpConfigured())) {
    return new SmtpProvider({
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER,
    });
  }

  // 6. Fail-fast provider — does not hang or fall back to SMTP
  return new NullEmailProvider({ isProduction });
}

let cachedProvider = null;

function getEmailProvider(forceRefresh = false) {
  if (!cachedProvider || forceRefresh) {
    cachedProvider = createEmailProvider();
  }
  return cachedProvider;
}

module.exports = {
  createEmailProvider,
  getEmailProvider,
  isSmtpConfigured,
};
