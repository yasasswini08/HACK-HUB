// =============================================
//   HackHub AI Execution Worker — Repository Intelligence
// =============================================
// Stage A: Inspects checked-out commit workspace to build structured
// file tree, languages, manifests, components, env needs, and bounded
// source snippets for Round 2 multi-agent evaluation without leaking secrets.

const fs = require("fs").promises;
const path = require("path");

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "target",
  ".venv",
  ".venv_sandbox",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".turbo",
  "coverage",
  ".gradle",
]);

const EXT_LANGUAGE = {
  ".js": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".jsx": "JavaScript/React",
  ".ts": "TypeScript",
  ".tsx": "TypeScript/React",
  ".py": "Python",
  ".java": "Java",
  ".kt": "Kotlin",
  ".go": "Go",
  ".rs": "Rust",
  ".html": "HTML",
  ".css": "CSS",
  ".scss": "SCSS",
  ".sql": "SQL",
  ".json": "JSON",
  ".yml": "YAML",
  ".yaml": "YAML",
  ".md": "Markdown",
};

const CODE_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
  ".java",
  ".kt",
  ".go",
  ".rs",
  ".html",
  ".css",
  ".sql",
  ".md",
]);

const MANIFEST_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "requirements.txt",
  "pyproject.toml",
  "setup.py",
  "pipfile",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  ".env.example",
  ".env.template",
  "readme.md",
]);

const SECRET_FILE_NAMES = new Set([".env", ".env.local", ".env.production", "id_rsa", "id_ed25519"]);

function redactSnippetSecrets(text) {
  if (!text) return "";
  return String(text)
    .replace(/(sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9_]{12,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16})/g, "[REDACTED_KEY]")
    .replace(/([A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_KEY)[A-Z0-9_]*\s*[:=]\s*["'])[^"'\n]{6,}(["'])/gi, "$1[REDACTED]$2");
}

function priorityScore(relPath) {
  const lower = relPath.toLowerCase();
  const base = path.basename(lower);
  if (base === "readme.md") return 100;
  if (base === "package.json" || base === "requirements.txt" || base === "pyproject.toml" || base === "pom.xml" || base === "dockerfile" || base === "docker-compose.yml") return 95;
  if (base === "server.js" || base === "app.js" || base === "main.py" || base === "app.py" || base === "index.ts" || base === "index.js") return 90;
  if (lower.includes("/routes/") || lower.includes("/controllers/") || lower.includes("/api/")) return 80;
  if (lower.includes("/models/") || lower.includes("/schemas/") || lower.includes("/services/")) return 75;
  if (lower.includes("test") || lower.includes("spec")) return 70;
  if (lower.includes("/src/") || lower.includes("/app/")) return 60;
  if (base.endsWith(".lock") || lower.includes("lock")) return 5;
  return 40;
}

async function inspectRepositoryWorkspace(projectDir, options = {}) {
  const { maxWalkFiles = 1500, maxSnippetFiles = 40, maxTotalSnippetBytes = 120 * 1024 } = options;

  const tree = [];
  const languages = {};
  const manifests = [];
  const testFiles = [];
  const routeFiles = [];
  const modelFiles = [];
  const frontendDirs = new Set();
  const backendDirs = new Set();
  const envRequiredKeys = new Set();
  const detectedComponents = new Set();
  const candidateSnippets = [];
  const committedSecretFiles = [];
  let totalLinesOfCode = 0;
  let readmeContent = "";

  async function walk(dir, depth) {
    if (tree.length >= maxWalkFiles || depth > 10) return;
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }

    for (const entry of entries) {
      if (tree.length >= maxWalkFiles) break;
      if (entry.isSymbolicLink()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;

      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(projectDir, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        const lowerDir = entry.name.toLowerCase();
        if (["frontend", "client", "web", "ui"].includes(lowerDir)) frontendDirs.add(relPath);
        if (["backend", "server", "api", "service"].includes(lowerDir)) backendDirs.add(relPath);
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        tree.push(relPath);
        const lowerBase = entry.name.toLowerCase();
        const lowerRel = relPath.toLowerCase();
        const ext = path.extname(lowerBase);

        if (SECRET_FILE_NAMES.has(lowerBase)) {
          committedSecretFiles.push(relPath);
          continue; // Never read private secret file contents into snippets!
        }

        if (MANIFEST_NAMES.has(lowerBase)) {
          manifests.push(relPath);
        }

        const lang = EXT_LANGUAGE[ext];
        if (lang) {
          languages[lang] = (languages[lang] || 0) + 1;
        }

        if (
          lowerRel.includes("/test") ||
          lowerRel.includes("__tests__") ||
          /\.(test|spec)\.[a-z0-9]+$/i.test(lowerBase) ||
          /^test_.*\.py$/i.test(lowerBase) ||
          /_test\.py$/i.test(lowerBase)
        ) {
          testFiles.push(relPath);
        }

        if (lowerRel.includes("route") || lowerRel.includes("controller") || lowerRel.includes("/api/")) {
          routeFiles.push(relPath);
        }
        if (lowerRel.includes("model") || lowerRel.includes("schema") || lowerRel.includes("migration")) {
          modelFiles.push(relPath);
        }

        if (CODE_EXTS.has(ext) || MANIFEST_NAMES.has(lowerBase)) {
          try {
            const stat = await fs.stat(fullPath);
            if (stat.size <= 150 * 1024) {
              const raw = await fs.readFile(fullPath, "utf-8");
              const lineCount = raw ? raw.split("\n").length : 0;
              totalLinesOfCode += lineCount;

              if (lowerBase === "readme.md" && !readmeContent) {
                readmeContent = redactSnippetSecrets(raw.slice(0, 6000));
              }

              // Capture env variable KEY names cleanly (never values!)
              if (lowerBase === ".env.example" || lowerBase === ".env.template") {
                for (const line of raw.split("\n")) {
                  const m = /^\s*([A-Z][A-Z0-9_]{1,60})\s*=/.exec(line);
                  if (m) envRequiredKeys.add(m[1]);
                }
              } else {
                const envMatches = raw.matchAll(/\b(?:process\.env|os\.environ(?:\.get)?|os\.getenv)\b(?:\.|\[["']|\(["'])([A-Z][A-Z0-9_]{2,50})/g);
                for (const m of envMatches) {
                  envRequiredKeys.add(m[1]);
                }
              }

              candidateSnippets.push({
                path: relPath,
                score: priorityScore(relPath),
                size: raw.length,
                lineCount,
                content: redactSnippetSecrets(raw.slice(0, 4500)),
              });
            }
          } catch (_) {}
        }
      }
    }
  }

  await walk(projectDir, 0);

  if (frontendDirs.size > 0 || (languages["TypeScript/React"] || 0) + (languages["JavaScript/React"] || 0) > 0) {
    detectedComponents.add("frontend");
  }
  if (backendDirs.size > 0 || routeFiles.length > 0 || (languages["Python"] || 0) > 0 || (languages["Java"] || 0) > 0) {
    detectedComponents.add("backend");
  }
  if (modelFiles.length > 0 || manifests.some((m) => m.toLowerCase().includes("prisma") || m.toLowerCase().includes("sql"))) {
    detectedComponents.add("database");
  }
  if (manifests.some((m) => path.basename(m).toLowerCase().includes("dockerfile"))) {
    detectedComponents.add("container");
  }
  if (testFiles.length > 0) {
    detectedComponents.add("tests");
  }

  candidateSnippets.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const selectedFiles = [];
  let runningBytes = 0;
  for (const item of candidateSnippets) {
    if (selectedFiles.length >= maxSnippetFiles) break;
    if (runningBytes + item.content.length > maxTotalSnippetBytes && selectedFiles.length >= 10) continue;
    runningBytes += item.content.length;
    selectedFiles.push({
      path: item.path,
      lineCount: item.lineCount,
      content: item.content,
    });
  }

  // Extract package scripts and declared frameworks cleanly
  const frameworks = new Set();
  const packageManagers = new Set();
  const scripts = {};
  for (const mPath of manifests) {
    const base = path.basename(mPath).toLowerCase();
    if (base === "pnpm-lock.yaml") packageManagers.add("pnpm");
    if (base === "yarn.lock") packageManagers.add("yarn");
    if (base === "package-lock.json") packageManagers.add("npm");
    if (base === "requirements.txt" || base === "pyproject.toml") packageManagers.add("pip");
    if (base === "pom.xml") {
      packageManagers.add("maven");
      frameworks.add("Java/Maven");
    }
    if (base.startsWith("build.gradle")) {
      packageManagers.add("gradle");
      frameworks.add("Java/Gradle");
    }
    if (base === "package.json") {
      try {
        const pkg = JSON.parse(await fs.readFile(path.join(projectDir, mPath), "utf-8"));
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        if (deps.next) frameworks.add("Next.js");
        if (deps.react || deps.vite) frameworks.add("React/Vite");
        if (deps.express) frameworks.add("Express");
        if (deps.fastify) frameworks.add("Fastify");
        if (deps["@nestjs/core"]) frameworks.add("NestJS");
        if (pkg.scripts) scripts[mPath] = pkg.scripts;
      } catch (_) {}
    }
  }

  return {
    totalFiles: tree.length,
    totalLinesOfCode,
    directoryTree: tree.slice(0, 250),
    languages,
    frameworks: Array.from(frameworks),
    packageManagers: Array.from(packageManagers),
    manifests,
    scripts,
    components: Array.from(detectedComponents),
    frontendDirs: Array.from(frontendDirs),
    backendDirs: Array.from(backendDirs),
    routeFiles: routeFiles.slice(0, 40),
    modelFiles: modelFiles.slice(0, 40),
    testFiles: testFiles.slice(0, 40),
    envRequiredKeys: Array.from(envRequiredKeys).slice(0, 50),
    committedSecretFiles,
    readmeSummary: readmeContent.slice(0, 3000),
    selectedFiles,
  };
}

module.exports = {
  inspectRepositoryWorkspace,
  redactSnippetSecrets,
};
