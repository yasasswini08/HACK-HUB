// =============================================
//      HackHub AI — Resend HTTPS Email Provider
// =============================================
// Sends emails via Resend's REST API over HTTPS:
//   POST https://api.resend.com/emails
//
// Complies with Resend Free Tier testing rules:
//   - Without a verified custom domain, Resend allows
//     sending testing emails only to the account owner
//     (yasasswini.idimukkala.27@gmail.com).
//   - External recipients return HTTP 403 (Forbidden),
//     which is cleanly categorized as a recipient/domain
//     restriction, NOT as an authentication failure.
//   - Never exposes API keys in logs or responses.
// =============================================

class ResendProvider {
  constructor({ apiKey, from }) {
    this.name = "resend";
    this.apiKey = (apiKey || "").trim();
    this.from = from || "HackHub AI <onboarding@resend.dev>";
  }

  /**
   * Sanitizes from address:
   * With Resend's test domain, "from" must be onboarding@resend.dev
   * or a domain verified in resend.com/domains. Free webmail
   * addresses (e.g. @gmail.com) are rejected by Resend.
   */
  resolveFromAddress(overrideFrom) {
    const candidate = overrideFrom || this.from;
    if (!candidate || candidate.includes("@gmail.com") || candidate.includes("@yahoo.com")) {
      return "HackHub AI <onboarding@resend.dev>";
    }
    return candidate;
  }

  /**
   * Sends transactional email via Resend HTTPS API.
   * Never throws to the caller. Always returns:
   *   { status: "sent" | "failed", messageId?, error?, provider: "resend", statusCode? }
   */
  async send({ to, subject, html, text, from }) {
    if (!this.apiKey) {
      console.error("[emailService] Resend API key is missing. Set RESEND_API_KEY in Render environment variables.");
      return {
        status: "failed",
        error: "Resend API key is missing. Set RESEND_API_KEY in Render environment variables.",
        provider: "resend",
      };
    }

    const fromAddress = this.resolveFromAddress(from);
    const recipients = Array.isArray(to) ? to : [to];

    const payload = {
      from: fromAddress,
      to: recipients,
      subject,
      ...(html ? { html } : {}),
      ...(text ? { text } : {}),
    };

    console.log(`[emailService] Sending email via HTTPS provider (Resend) to: ${recipients.join(", ")}`);

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "HackHub-AI-Backend/1.0",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000), // 8-second bounded timeout
      });

      const data = await response.json().catch(() => null);

      // HTTP 200 / 201: Successfully dispatched by Resend
      if (response.ok && data?.id) {
        console.log(`[emailService] Email accepted by Resend (id: ${data.id}) to: ${recipients.join(", ")}`);
        return {
          status: "sent",
          messageId: data.id,
          provider: "resend",
        };
      }

      const errorMessage = data?.message || response.statusText || `HTTP ${response.status}`;

      // HTTP 401 Unauthorized: Invalid or missing API key
      if (response.status === 401) {
        console.error(`[emailService] Resend API key unauthorized (401): ${errorMessage}`);
        return {
          status: "failed",
          error: "Resend API authentication failed: Invalid or expired API key. Check RESEND_API_KEY in Render environment variables.",
          provider: "resend",
          statusCode: 401,
        };
      }

      // HTTP 403 Forbidden: Recipient or domain restriction (Resend Free Tier test mode)
      // DO NOT call this "authentication failed" — auth was valid, but recipient is restricted
      if (response.status === 403) {
        console.warn(`[emailService] Resend recipient/domain restriction (403): ${errorMessage}`);
        const userFriendlyMessage =
          data?.message ||
          "Resend test mode restriction: In free testing mode without a verified custom domain, emails can only be sent to the verified account owner (yasasswini.idimukkala.27@gmail.com). To send to other recipients, verify a custom domain at resend.com/domains.";
        return {
          status: "failed",
          error: userFriendlyMessage,
          provider: "resend",
          statusCode: 403,
          restriction: "unverified_domain",
        };
      }

      // HTTP 422 Unprocessable Entity: Malformed email, invalid payload, etc.
      if (response.status === 422) {
        console.warn(`[emailService] Resend payload validation error (422): ${errorMessage}`);
        return {
          status: "failed",
          error: `Resend validation error: ${errorMessage}`,
          provider: "resend",
          statusCode: 422,
        };
      }

      // HTTP 429 Too Many Requests: Rate limit
      if (response.status === 429) {
        console.warn(`[emailService] Resend rate limit reached (429): ${errorMessage}`);
        return {
          status: "failed",
          error: "Resend rate limit exceeded (429). Please wait a few moments before retrying.",
          provider: "resend",
          statusCode: 429,
        };
      }

      // HTTP 5xx: Provider internal error
      if (response.status >= 500) {
        console.error(`[emailService] Resend server error (${response.status}): ${errorMessage}`);
        return {
          status: "failed",
          error: `Resend service temporarily unavailable (${response.status}). Please try again shortly.`,
          provider: "resend",
          statusCode: response.status,
        };
      }

      // Other unexpected client errors (400, 404, etc.)
      console.error(`[emailService] Resend rejected request (${response.status}): ${errorMessage}`);
      return {
        status: "failed",
        error: `Resend error (${response.status}): ${errorMessage}`,
        provider: "resend",
        statusCode: response.status,
      };
    } catch (err) {
      if (err.name === "TimeoutError" || err.name === "AbortError") {
        console.error("[emailService] Resend HTTPS request timed out after 8s");
        return {
          status: "failed",
          error: "Resend HTTPS request timed out after 8s",
          provider: "resend",
        };
      }

      console.error(`[emailService] Resend network error: ${err.message}`);
      return {
        status: "failed",
        error: `Network error connecting to Resend: ${err.message}`,
        provider: "resend",
      };
    }
  }
}

module.exports = ResendProvider;
