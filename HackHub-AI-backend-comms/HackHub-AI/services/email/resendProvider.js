// =============================================
//      HackHub AI — Resend HTTPS Email Provider
// =============================================
// Sends emails via Resend's REST API over HTTPS:
//   POST https://api.resend.com/emails
//
// Advantages on Render:
//   - Uses standard HTTPS port 443 (never blocked by Render)
//   - Bounded request timeout with AbortSignal
//   - Never exposes API keys in logs or errors
//   - Free tier includes 100 emails/day, 3,000/month
// =============================================

class ResendProvider {
  constructor({ apiKey, from }) {
    this.name = "resend";
    this.apiKey = (apiKey || "").trim();
    this.from = from || "HackHub AI <onboarding@resend.dev>";
  }

  /**
   * Sanitizes from address:
   * If user configured a free webmail address (e.g. @gmail.com)
   * which Resend rejects without custom domain verification,
   * fall back to the safe Resend test address.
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
   * Never throws. Always returns { status: "sent" | "failed", ... }
   */
  async send({ to, subject, html, text, from }) {
    if (!this.apiKey) {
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

      if (response.ok && data?.id) {
        console.log(`[emailService] Email accepted by Resend (id: ${data.id})`);
        return {
          status: "sent",
          messageId: data.id,
          provider: "resend",
        };
      }

      // Handle HTTP error responses
      const errorMessage = data?.message || response.statusText || `HTTP ${response.status}`;
      console.error(`[emailService] Resend rejected request (${response.status}): ${errorMessage}`);

      if (response.status === 401 || response.status === 403) {
        return {
          status: "failed",
          error: `Resend authentication failed: ${errorMessage}. Check RESEND_API_KEY.`,
          provider: "resend",
          statusCode: response.status,
        };
      }

      if (response.status === 422) {
        return {
          status: "failed",
          error: `Resend validation error: ${errorMessage}`,
          provider: "resend",
          statusCode: 422,
        };
      }

      if (response.status === 429) {
        return {
          status: "failed",
          error: "Resend rate limit exceeded (429). Please retry in a few moments.",
          provider: "resend",
          statusCode: 429,
        };
      }

      return {
        status: "failed",
        error: `Resend API error: ${errorMessage}`,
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
