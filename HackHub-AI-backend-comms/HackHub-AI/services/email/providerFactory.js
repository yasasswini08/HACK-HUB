// =============================================
//      HackHub AI — Email Provider Factory
// =============================================
// Selects the transactional email provider.
//
// Policy:
//   1. Resend HTTPS API is the primary email provider
//      (bypasses Render SMTP port blocking).
//   2. SendGrid HTTPS API is supported if configured.
//   3. NEVER automatically falls back to SMTP.
//      (SMTP only used if explicitly forced with EMAIL_PROVIDER=smtp in dev).
//   4. Fails fast in < 1ms if provider key is missing,
//      without hanging or attempting blocked ports.
// =============================================

const ResendProvider = require("./resendProvider");
const SendGridProvider = require("./sendgridProvider");
const SmtpProvider = require("./smtpProvider");
const NullEmailProvider = require("./nullProvider");

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createEmailProvider() {
  const isRender = process.env.RENDER === "true" || process.env.IS_RENDER === "true";
  const isProduction = process.env.NODE_ENV === "production" || isRender;

  // 1. Resend HTTPS Provider (Primary)
  if (process.env.RESEND_API_KEY) {
    return new ResendProvider({
      apiKey: process.env.RESEND_API_KEY,
      from: process.env.RESEND_FROM || process.env.EMAIL_FROM || "HackHub AI <onboarding@resend.dev>",
    });
  }

  // 2. SendGrid HTTPS Provider
  if (process.env.SENDGRID_API_KEY) {
    return new SendGridProvider({
      apiKey: process.env.SENDGRID_API_KEY,
      from: process.env.SENDGRID_FROM || process.env.EMAIL_FROM,
    });
  }

  // 3. Explicit EMAIL_API_KEY mapping
  if (process.env.EMAIL_API_KEY) {
    const providerName = (process.env.EMAIL_PROVIDER || "resend").toLowerCase();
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

  // 4. Explicit SMTP override ONLY if explicitly requested via EMAIL_PROVIDER=smtp (never default)
  if (process.env.EMAIL_PROVIDER === "smtp" && !isProduction && isSmtpConfigured()) {
    return new SmtpProvider({
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER,
    });
  }

  // 5. Fail-fast provider — does not hang or fall back to SMTP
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
