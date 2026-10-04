// =============================================
//      HackHub AI — CLI Email Diagnostic Test
// =============================================
// Run with:
//   node scripts/testEmailProvider.js [recipient_email]
//
// Tests the active email provider via HTTPS API
// without starting the full Express server.
// =============================================

require("dotenv").config();
const { getEmailProviderStatus, testEmailDelivery } = require("../services/emailService");

async function run() {
  console.log("=== HackHub AI Email Diagnostic Test ===");

  const status = getEmailProviderStatus();
  console.log("Active Provider :", status.provider);
  console.log("Mode            :", status.mode);
  console.log("Configured      :", status.isConfigured);
  console.log("From Address    :", status.fromAddress);
  console.log("----------------------------------------");

  const targetEmail = process.argv[2] || process.env.BREVO_FROM_EMAIL || process.env.RESEND_ACCOUNT_EMAIL || "yasasswini.idimukkala.27@gmail.com";
  console.log(`Sending diagnostic test email to: ${targetEmail}`);

  const result = await testEmailDelivery({ toEmail: targetEmail });

  console.log("----------------------------------------");
  console.log("Result Status   :", result.status);
  console.log("Provider Used   :", result.provider);
  console.log("Latency         :", `${result.latencyMs} ms`);

  if (result.messageId) {
    console.log("Message ID      :", result.messageId);
  }
  if (result.error) {
    console.log("Error           :", result.error);
  }

  console.log("========================================");
  process.exit(result.status === "sent" ? 0 : 1);
}

run().catch((err) => {
  console.error("Diagnostic script error:", err.message);
  process.exit(1);
});
