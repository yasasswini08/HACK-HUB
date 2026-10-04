// =============================================
//      HackHub AI — Email Provider Factory
// =============================================
// Selects the appropriate email provider based on
// environment variables and deployment environment.
//
// Priority in Production (Render):
//   1. Resend (RESEND_API_KEY) — HTTPS API
//   2. SendGrid (SENDGRID_API_KEY) — HTTPS API
//   3. Generic HTTPS API (EMAIL_API_KEY)
//   4. NullEmailProvider — FAILS FAST (no SMTP hangs on Render)
//
// In Local Development:
//   - Same HTTPS providers if configured
//   - Local SMTP if configured and NOT on Render
//   - NullEmailProvider with local console logging
// =============================================

const ResendProvider = require("./resendProvider");
const SendGridProvider = require("./sendgridProvider");
const SmtpProvider = require("./smtpProvider");
const NullEmailProvider = require("./nullProvider");

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createEmailProvider() {
  // Render automatically sets RENDER="true" in its environment
  const isRender = process.env.RENDER === "true" || process.env.IS_RENDER === "true";
  const isProduction = process.env.NODE_ENV === "production" || isRender;

  // 1. Resend HTTPS Provider
  if (process.env.RESEND_API_KEY) {
    return new ResendProvider({
      apiKey: process.env.RESEND_API_KEY,
      from: process.env.RESEND_FROM || process.env.EMAIL_FROM,
    });
  }

  // 2. SendGrid HTTPS Provider
  if (process.env.SENDGRID_API_KEY) {
    return new SendGridProvider({
      apiKey: process.env.SENDGRID_API_KEY,
      from: process.env.SENDGRID_FROM || process.env.EMAIL_FROM,
    });
  }

  // 3. Generic HTTPS Provider mapping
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
      from: process.env.EMAIL_FROM,
    });
  }

  // 4. Local Development SMTP fallback — NEVER used in production or on Render
  if (!isProduction && isSmtpConfigured()) {
    return new SmtpProvider({
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER,
    });
  }

  // 5. Fail-fast provider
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
