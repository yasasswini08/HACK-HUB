// =============================================
//      HackHub AI — Local Development SMTP Provider
// =============================================
// Strictly for local development where ports 587/465
// are accessible. NEVER used on Render in production.
// =============================================

let nodemailer;
try {
  nodemailer = require("nodemailer");
} catch {
  nodemailer = null;
}

class SmtpProvider {
  constructor({ host, port, user, pass, from }) {
    this.name = "smtp";
    this.host = host;
    const parsedPort = Number(port);
    this.port = parsedPort || (host === "smtp.gmail.com" ? 465 : 587);
    this.user = user;
    this.pass = pass;
    this.from = from || user;
    this.transporter = null;
  }

  getTransporter() {
    if (!nodemailer) return null;
    if (this.transporter) return this.transporter;

    this.transporter = nodemailer.createTransport({
      host: this.host,
      port: this.port,
      secure: this.port === 465,
      auth: {
        user: this.user,
        pass: this.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });

    return this.transporter;
  }

  async send({ to, subject, html, text, from }) {
    const transporter = this.getTransporter();
    if (!transporter) {
      return {
        status: "failed",
        error: "nodemailer not available or SMTP misconfigured",
        provider: "smtp",
      };
    }

    const fromAddress = from || this.from;
    const recipients = Array.isArray(to) ? to.join(", ") : to;

    console.log(`[emailService] Sending email via local SMTP (${this.host}:${this.port}, secure: ${this.port === 465}) to: ${recipients}`);

    try {
      const sendPromise = transporter.sendMail({
        from: fromAddress,
        to: recipients,
        subject,
        html,
        text,
      });

      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error("Connection timeout")), 12000);
      });

      const info = await Promise.race([sendPromise, timeoutPromise]);
      console.log(`[emailService] Email delivered via local SMTP (messageId: ${info?.messageId || "sent"})`);
      return {
        status: "sent",
        messageId: info?.messageId || "",
        provider: "smtp",
      };
    } catch (error) {
      console.error(`[emailService] SMTP delivery failed to ${recipients}: ${error.message}`);
      return {
        status: "failed",
        error: error.message,
        provider: "smtp",
      };
    }
  }
}

module.exports = SmtpProvider;
