// =============================================
//     HackHub AI — SendGrid HTTPS Email Provider
// =============================================
// Sends emails via SendGrid's v3 Mail Send REST API:
//   POST https://api.sendgrid.com/v3/mail/send
//
// Advantages on Render:
//   - Uses standard HTTPS port 443 (bypasses Render SMTP port block)
//   - Supports Single Sender Verification without full domain DNS
//   - Bounded timeout with AbortSignal
// =============================================

class SendGridProvider {
  constructor({ apiKey, from }) {
    this.name = "sendgrid";
    this.apiKey = (apiKey || "").trim();
    this.from = from || process.env.EMAIL_FROM || "notifications@hackhub.ai";
  }

  parseFrom(fromStr) {
    const raw = fromStr || this.from;
    const match = raw.match(/^(?:([^<]+)\s*<)?([^>]+)>?$/);
    if (match) {
      return {
        name: (match[1] || "HackHub AI").trim(),
        email: match[2].trim(),
      };
    }
    return { name: "HackHub AI", email: raw.trim() };
  }

  async send({ to, subject, html, text, from }) {
    if (!this.apiKey) {
      return {
        status: "failed",
        error: "SendGrid API key is missing. Set SENDGRID_API_KEY in Render environment variables.",
        provider: "sendgrid",
      };
    }

    const fromObj = this.parseFrom(from);
    const recipients = Array.isArray(to) ? to : [to];

    const payload = {
      personalizations: [
        {
          to: recipients.map((email) => ({ email: email.trim() })),
        },
      ],
      from: fromObj,
      subject,
      content: [
        ...(text ? [{ type: "text/plain", value: text }] : []),
        ...(html ? [{ type: "text/html", value: html }] : []),
      ],
    };

    console.log(`[emailService] Sending email via HTTPS provider (SendGrid) to: ${recipients.join(", ")}`);

    try {
      const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "HackHub-AI-Backend/1.0",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });

      if (response.status === 202) {
        const messageId = response.headers.get("x-message-id") || "accepted";
        console.log(`[emailService] Email accepted by SendGrid (message-id: ${messageId})`);
        return {
          status: "sent",
          messageId,
          provider: "sendgrid",
        };
      }

      const errData = await response.json().catch(() => null);
      const errors = errData?.errors?.map((e) => e.message).join("; ") || response.statusText;
      console.error(`[emailService] SendGrid rejected request (${response.status}): ${errors}`);

      return {
        status: "failed",
        error: `SendGrid error (${response.status}): ${errors}`,
        provider: "sendgrid",
        statusCode: response.status,
      };
    } catch (err) {
      if (err.name === "TimeoutError" || err.name === "AbortError") {
        console.error("[emailService] SendGrid HTTPS request timed out after 8s");
        return {
          status: "failed",
          error: "SendGrid HTTPS request timed out after 8s",
          provider: "sendgrid",
        };
      }

      console.error(`[emailService] SendGrid network error: ${err.message}`);
      return {
        status: "failed",
        error: `Network error connecting to SendGrid: ${err.message}`,
        provider: "sendgrid",
      };
    }
  }
}

module.exports = SendGridProvider;
