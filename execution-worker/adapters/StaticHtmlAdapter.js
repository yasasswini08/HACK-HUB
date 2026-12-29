// =============================================
//   HackHub AI Execution Worker — Static HTML Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const http = require("http");
const BaseAdapter = require("./BaseAdapter");
const { spawnLongRunning } = require("../security/processManager");

const IN_CONTAINER_STATIC_SERVER_SCRIPT = [
  "const http = require('http');",
  "const fs = require('fs').promises;",
  "const path = require('path');",
  "const rootResolved = path.resolve(process.argv[1] || '/workspace');",
  "const port = Number(process.argv[2]) || Number(process.env.PORT) || 3000;",
  "const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2' };",
  "const server = http.createServer(async (req, res) => {",
  "  try {",
  "    let reqPath = req.url === '/' ? '/index.html' : String(req.url || '/');",
  "    reqPath = decodeURIComponent(reqPath.split('?')[0]);",
  "    const norm = path.posix.normalize('/' + reqPath).replace(/^\\/+/, '');",
  "    const target = path.resolve(rootResolved, norm || 'index.html');",
  "    if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }",
  "    const [realRoot, realTarget] = await Promise.all([fs.realpath(rootResolved), fs.realpath(target)]);",
  "    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }",
  "    const st = await fs.stat(realTarget);",
  "    if (!st.isFile()) { res.writeHead(404); return res.end('Not Found'); }",
  "    if (st.size > 20 * 1024 * 1024) { res.writeHead(413); return res.end('File Too Large'); }",
  "    const data = await fs.readFile(realTarget);",
  "    res.writeHead(200, { 'Content-Type': mime[path.extname(realTarget).toLowerCase()] || 'text/plain' });",
  "    res.end(data);",
  "  } catch (_) { res.writeHead(404); res.end('Not Found'); }",
  "});",
  "server.listen(port, '127.0.0.1', () => { console.log('Static container server listening on 127.0.0.1:' + port); });",
].join(" ");

class StaticHtmlAdapter extends BaseAdapter {
  constructor() {
    super("StaticHtmlAdapter", "HTML/CSS/JS", "Static Website");
    this.server = null;
  }

  async _validateManifests(projectDir) {
    try {
      const rootReal = await fs.realpath(projectDir);
      const idxPath = path.join(projectDir, "index.html");
      const st = await fs.lstat(idxPath);
      if (st.isSymbolicLink() || !st.isFile()) {
        return { valid: false, error: "Blocked unsafe or non-regular index.html in static project." };
      }
      const realIdx = await fs.realpath(idxPath);
      if (!realIdx.startsWith(rootReal + path.sep)) {
        return { valid: false, error: "Blocked escaping index.html symlink in static project." };
      }
      return { valid: true };
    } catch (err) {
      return { valid: false, error: `Missing or unreadable index.html: ${err.message}` };
    }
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
    const { onLog, jobId, sandboxEnv = {} } = options;

    if (sandboxEnv && sandboxEnv.__DOCKER_CONFIG__ && sandboxEnv.__DOCKER_CONFIG__.enabled) {
      const proc = spawnLongRunning(
        "node",
        ["-e", IN_CONTAINER_STATIC_SERVER_SCRIPT, projectDir, String(port)],
        {
          cwd: projectDir,
          env: { ...sandboxEnv, PORT: port },
          jobId,
          onLog,
          stage: "STARTING_APPLICATION",
          timeoutMs: options.timeoutMs || 120000,
          _spawn: options._spawn,
          _execFile: options._execFile,
        }
      );
      if (onLog) {
        onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started static server in isolated container on port ${port}` });
      }
      return {
        ...proc,
        port,
        reachabilityUrl: `http://127.0.0.1:${port}`,
        entryPoint: "index.html",
      };
    }

    const MAX_STATIC_FILE_BYTES = 20 * 1024 * 1024;
    const rootResolved = path.resolve(projectDir);

    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        try {
          let reqPath = req.url === "/" ? "/index.html" : String(req.url || "/");
          // Strip query params and decode safely
          reqPath = decodeURIComponent(reqPath.split("?")[0]);
          const normalized = path.posix.normalize("/" + reqPath).replace(/^\/+/, "");
          const filePath = path.resolve(rootResolved, normalized || "index.html");

          if (filePath !== rootResolved && !filePath.startsWith(rootResolved + path.sep)) {
            res.writeHead(403);
            return res.end("Forbidden");
          }

          // Guard against symlinks escaping projectDir
          const [realRoot, realTarget] = await Promise.all([
            fs.realpath(rootResolved),
            fs.realpath(filePath),
          ]);
          if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
            res.writeHead(403);
            return res.end("Forbidden");
          }

          const stat = await fs.stat(realTarget);
          if (!stat.isFile()) {
            res.writeHead(404);
            return res.end("Not Found");
          }
          if (stat.size > MAX_STATIC_FILE_BYTES) {
            res.writeHead(413);
            return res.end("File Too Large");
          }

          const content = await fs.readFile(realTarget);
          const ext = path.extname(realTarget).toLowerCase();
          const mimeTypes = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".mjs": "application/javascript; charset=utf-8",
            ".json": "application/json",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
            ".webp": "image/webp",
            ".woff2": "font/woff2",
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
