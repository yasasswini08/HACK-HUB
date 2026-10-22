// =============================================
//   HackHub AI Execution Worker — Static HTML Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const http = require("http");
const BaseAdapter = require("./BaseAdapter");

class StaticHtmlAdapter extends BaseAdapter {
  constructor() {
    super("StaticHtmlAdapter", "HTML/CSS/JS", "Static Website");
    this.server = null;
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      return files.includes("index.html");
    } catch (e) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    return { exitCode: 0, durationMs: 0, output: "Static project requires no dependency installation.", errors: [] };
  }

  async build(projectDir, options = {}) {
    return {
      status: "not_applicable",
      command: "",
      durationMs: 0,
      exitCode: 0,
      outputSummary: "Static project requires no compilation or build step.",
      errors: [],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    return {
      status: "no_tests_found",
      framework: "none",
      command: "",
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      durationMs: 0,
      exitCode: 0,
      failures: [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog } = options;

    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        try {
          let reqPath = req.url === "/" ? "/index.html" : req.url;
          // Strip query params
          reqPath = reqPath.split("?")[0];
          const filePath = path.join(projectDir, path.normalize(reqPath));

          if (!filePath.startsWith(path.resolve(projectDir))) {
            res.writeHead(403);
            return res.end("Forbidden");
          }

          const content = await fs.readFile(filePath);
          const ext = path.extname(filePath).toLowerCase();
          const mimeTypes = {
            ".html": "text/html",
            ".css": "text/css",
            ".js": "application/javascript",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".svg": "image/svg+xml",
          };
          res.writeHead(200, { "Content-Type": mimeTypes[ext] || "text/plain" });
          res.end(content);
        } catch (e) {
          res.writeHead(404);
          res.end("Not Found");
        }
      });

      server.listen(port, "127.0.0.1", () => {
        this.server = server;
        if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Static web server listening on http://127.0.0.1:${port}` });
        resolve({
          childProcess: {
            kill: () => {
              try {
                server.close();
                if (typeof server.closeAllConnections === "function") {
                  server.closeAllConnections();
                }
              } catch (e) {}
            },
          },
          pid: null,
          port,
          reachabilityUrl: `http://127.0.0.1:${port}`,
          entryPoint: "index.html",
        });
      });

      server.on("error", (err) => {
        reject(err);
      });
    });
  }
}

module.exports = StaticHtmlAdapter;
