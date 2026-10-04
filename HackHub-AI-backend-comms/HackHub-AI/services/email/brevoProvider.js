// =============================================
//      HackHub AI — Brevo HTTPS Email Provider
// =============================================
// Sends transactional emails via Brevo's REST API over HTTPS:
//   POST https://api.brevo.com/v3/smtp/email
//
// Advantages on Render:
//   - Uses standard HTTPS port 443 (port 25, 465, 587 NEVER used)
//   - Allows delivering emails to arbitrary recipient Gmail/external addresses
//     using the verified account sender (yasasswini.idimukkala.27@gmail.com)
//   - Zero SMTP dependencies (no nodemailer, no smtp-relay.brevo.com)
//   - Bounded request timeout with AbortSignal
//   - Never exposes API keys in logs or responses
// =============================================

class BrevoProvider {
  constructor({ apiKey, fromEmail, fromName } = {}) {
    this.name = "brevo";
    this.apiKey = (apiKey || process.env.BREVO_API_KEY || "").trim();
    this.fromEmail = (fromEmail || process.env.BREVO_FROM_EMAIL || "yasasswini.idimukkala.27@gmail.com").trim();
    this.fromName = (fromName || process.env.BREVO_FROM_NAME || "HackHub AI").trim();
  }

  /**
   * Resolves the sender object: { name, email }
   */
  resolveSender(overrideFrom) {
    if (overrideFrom) {
      const match = overrideFrom.match(/^(?:([^<]+)\s*<)?([^>]+)>?$/);
      if (match) {
        return {
          name: (match[1] || this.fromName).trim(),
          email: match[2].trim(),
        };
      }
    }
    return {
      name: this.fromName,
      email: this.fromEmail,
    };
  }

  /**
   * Formats recipient array into Brevo's required shape:
   * [{ email: "user@example.com", name: "User" }]
   */
  formatRecipients(to) {
    const rawList = Array.isArray(to) ? to : [to];
    return rawList
      .map((item) => {
        if (!item) return null;
        if (typeof item === "string") {
          const match = item.match(/^(?:([^<]+)\s*<)?([^>]+)>?$/);
          if (match && match[2]) {
            return {
              email: match[2].trim().toLowerCase(),
              ...(match[1] ? { name: match[1].trim() } : {}),
            };
          }
          return { email: item.trim().toLowerCase() };
        }
        if (typeof item === "object" && item.email) {
          return {
            email: item.email.trim().toLowerCase(),
            ...(item.name ? { name: item.name.trim() } : {}),
          };
        }
        return { email: String(item).trim().toLowerCase() };
      })
      .filter((r) => r && r.email);
  }

  /**
   * Sends transactional email via Brevo HTTPS REST API.
   * Never throws to caller. Guaranteed bounded timeout.
   */
  async send({ to, subject, html, text, from }) {
    if (!this.apiKey) {
      console.error("[emailService] Brevo API key is missing. Set BREVO_API_KEY in Render environment variables.");
      return {
        status: "failed",
        error: "Brevo API key is missing. Set BREVO_API_KEY in Render environment variables.",
        provider: "brevo",
      };
    }

    const sender = this.resolveSender(from);
    const recipients = this.formatRecipients(to);

    if (recipients.length === 0) {
      return {
        status: "failed",
        error: "No valid recipient email address provided.",
        provider: "brevo",
      };
    }

    const recipientEmails = recipients.map((r) => r.email).join(", ");
    console.log(`[emailService] Sending email via HTTPS provider (Brevo) to: ${recipientEmails}`);

    const payload = {
      sender,
      to: recipients,
      subject,
      htmlContent: html || `<p>${(text || "").replace(/\n/g, "<br/>")}</p>`,
      ...(text ? { textContent: text } : {}),
    };

    try {
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": this.apiKey,
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "HackHub-AI-Backend/1.0",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000), // 8-second bounded timeout
      });

      const data = await response.json().catch(() => null);

      // HTTP 201 Created (or 200 OK): Success
      if (response.status === 201 || (response.ok && data?.messageId)) {
        const messageId = data?.messageId || "accepted";
        console.log(`[emailService] Email accepted by Brevo (messageId: ${messageId}) to: ${recipientEmails}`);
        return {
          status: "sent",
          messageId,
          provider: "brevo",
        };
      }

      const errorMessage = data?.message || response.statusText || `HTTP ${response.status}`;

      // HTTP 401 Unauthorized: Invalid API key
      if (response.status === 401) {
        console.error(`[emailService] Brevo authentication failed (401): ${errorMessage}`);
        return {
          status: "failed",
          error: "Brevo API authentication failed: Invalid or expired API key. Check BREVO_API_KEY in Render environment variables.",
          provider: "brevo",
          statusCode: 401,
        };
      }

      // HTTP 403 Forbidden: Account suspended, unverified sender, or feature disabled
      if (response.status === 403) {
        console.warn(`[emailService] Brevo permission denied (403): ${errorMessage}`);
        return {
          status: "failed",
          error: `Brevo permission denied: ${errorMessage}. Verify sender (${sender.email}) in Brevo dashboard.`,
          provider: "brevo",
          statusCode: 403,
        };
      }

      // HTTP 400 Bad Request: Invalid payload or recipient
      if (response.status === 400) {
        console.warn(`[emailService] Brevo validation error (400): ${errorMessage}`);
        return {
          status: "failed",
          error: `Brevo validation error: ${errorMessage}`,
          provider: "brevo",
          statusCode: 400,
        };
      }

      // HTTP 429 Too Many Requests: Rate limit
      if (response.status === 429) {
        console.warn(`[emailService] Brevo rate limit reached (429): ${errorMessage}`);
        return {
          status: "failed",
          error: "Brevo rate limit exceeded (429). Please wait a few moments before retrying.",
          provider: "brevo",
          statusCode: 429,
        };
      }

      // HTTP 5xx: Brevo provider outage
      if (response.status >= 500) {
        console.error(`[emailService] Brevo server error (${response.status}): ${errorMessage}`);
        return {
          status: "failed",
          error: `Brevo service temporarily unavailable (${response.status}). Please try again shortly.`,
          provider: "brevo",
          statusCode: response.status,
        };
      }

      // Other unexpected client error
      console.error(`[emailService] Brevo rejected request (${response.status}): ${errorMessage}`);
      return {
        status: "failed",
        error: `Brevo API error (${response.status}): ${errorMessage}`,
        provider: "brevo",
        statusCode: response.status,
      };
    } catch (err) {
      if (err.name === "TimeoutError" || err.name === "AbortError") {
        console.error("[emailService] Brevo HTTPS request timed out after 8s");
        return {
          status: "failed",
          error: "Brevo HTTPS request timed out after 8s",
          provider: "brevo",
        };
      }

      console.error(`[emailService] Brevo network error: ${err.message}`);
      return {
        status: "failed",
        error: `Network error connecting to Brevo: ${err.message}`,
        provider: "brevo",
      };
    }
  }
}

module.exports = BrevoProvider;
