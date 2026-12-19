// =============================================
//   HackHub AI Execution Worker — Browser Verifier
// =============================================
// Attempts real headless browser screenshot capture & page diagnostics.
// If headless browser dependencies are unavailable in current environment,
// gracefully records environment limitations without fabricating evidence.

let playwrightModule = null;
try {
  playwrightModule = require("playwright");
} catch (e) {
  try {
    playwrightModule = require("puppeteer");
  } catch (e2) {}
}

/**
 * Captures real screenshot and console diagnostics from a running web application.
 * @param {string} targetUrl - e.g. "http://127.0.0.1:4100"
 * @param {object} options
 * @returns {Promise<{ success: boolean, screenshotBase64: string|null, consoleErrors: string[], limitations: string[] }>}
 */
async function captureBrowserEvidence(targetUrl, options = {}) {
  const { timeoutMs = 12000, onLog } = options;
  const consoleErrors = [];
  const limitations = [];

  if (!playwrightModule) {
    if (onLog) {
      onLog({
        level: "info",
        stage: "CAPTURING_EVIDENCE",
        message: "Headless browser binary (Playwright/Puppeteer) not installed in worker container. Skipping visual screenshot capture.",
      });
    }
    return {
      success: false,
      screenshotBase64: null,
      consoleErrors: [],
      limitations: ["Headless browser not installed in worker environment. Page reachability verified via HTTP probe."],
    };
  }

  let browser = null;
  try {
    if (onLog) {
      onLog({ level: "info", stage: "CAPTURING_EVIDENCE", message: `Launching headless browser to inspect ${targetUrl}...` });
    }

    // Playwright API
    if (playwrightModule.chromium) {
      browser = await playwrightModule.chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const allowedOrigin = (() => {
        try { return new URL(targetUrl).origin; } catch { return ""; }
      })();

      // SSRF protection: restrict page requests strictly to the target local sandbox origin
      await page.route("**/*", (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) return route.continue();
        try {
          if (allowedOrigin && new URL(reqUrl).origin === allowedOrigin) return route.continue();
        } catch (_) {}
        return route.abort("blockedbyclient");
      });

      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => {
        consoleErrors.push(`pageerror: ${err.message}`);
      });
      page.on("requestfailed", (req) => {
        const reason = req.failure()?.errorText || "failed";
        if (reason !== "net::ERR_BLOCKED_BY_CLIENT") {
          consoleErrors.push(`requestfailed: ${req.url()} (${reason})`);
        }
      });

      await page.goto(targetUrl, { timeout: timeoutMs, waitUntil: "networkidle" }).catch(() => {
        return page.goto(targetUrl, { timeout: 5000, waitUntil: "domcontentloaded" });
      });

      const buffer = await page.screenshot({ type: "png", fullPage: false });
      const base64 = buffer.toString("base64");

      if (onLog) {
        onLog({ level: "info", stage: "CAPTURING_EVIDENCE", message: `Screenshot captured successfully (${Math.round(buffer.length / 1024)} KB).` });
      }

      await browser.close();
      return {
        success: true,
        screenshotBase64: `data:image/png;base64,${base64}`,
        consoleErrors,
        limitations: [],
      };
    }

    // Puppeteer API
    if (playwrightModule.launch) {
      browser = await playwrightModule.launch({
        headless: "new",
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });

      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });

      await page.goto(targetUrl, { timeout: timeoutMs, waitUntil: "domcontentloaded" });
      const buffer = await page.screenshot({ encoding: "base64" });

      await browser.close();
      return {
        success: true,
        screenshotBase64: `data:image/png;base64,${buffer}`,
        consoleErrors,
        limitations: [],
      };
    }
  } catch (err) {
    if (browser) {
      try {
        await browser.close();
      } catch (e) {}
    }
    if (onLog) {
      onLog({
        level: "warn",
        stage: "CAPTURING_EVIDENCE",
        message: `Browser verification encountered non-fatal error: ${err.message}`,
      });
    }
    return {
      success: false,
      screenshotBase64: null,
      consoleErrors,
      limitations: [`Browser capture could not complete: ${err.message}`],
    };
  }

  return {
    success: false,
    screenshotBase64: null,
    consoleErrors: [],
    limitations: ["No compatible browser engine available."],
  };
}

module.exports = {
  captureBrowserEvidence,
};
