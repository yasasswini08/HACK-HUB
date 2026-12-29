// =============================================
//   HackHub AI Execution Worker — Repository Intelligence
// =============================================
// Stage A: Inspects checked-out commit workspace to build structured
// file tree, languages, manifests, components, env needs, and bounded
// source snippets for Round 2 multi-agent evaluation without leaking secrets.

const fs = require("fs").promises;
const path = require("path");
const { classifyProjectFromWorkspace } = require("./projectClassifier");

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
  ".vue": "Vue",
  ".svelte": "Svelte",
  ".astro": "Astro",
  ".py": "Python",
  ".java": "Java",
  ".kt": "Kotlin",
  ".go": "Go",
  ".rs": "Rust",
  ".rb": "Ruby",
  ".php": "PHP",
  ".ex": "Elixir",
  ".exs": "Elixir",
  ".zig": "Zig",
  ".dart": "Dart",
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
  ".vue",
  ".svelte",
  ".astro",
  ".py",
  ".java",
  ".kt",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".html",
  ".css",
  ".sql",
  ".md",
]);

const MANIFEST_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "pipfile",
  "pipfile.lock",
  "poetry.lock",
  "environment.yml",
  "environment.yaml",
  "pdm.lock",
  "uv.lock",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
  "go.mod",
  "go.sum",
  "cargo.toml",
  "cargo.lock",
  "composer.json",
  "composer.lock",
  "gemfile",
  "gemfile.lock",
  "mix.exs",
  "build.zig",
  "pubspec.yaml",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  ".env.example",
  ".env.template",
  "readme.md",
]);

const SECRET_FILE_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".env.staging",
  ".env.dev",
  ".env.development",
  ".env.test",
  "id_rsa",
  "id_ed25519",
  "credentials.json",
  "serviceaccount.json",
]);

const SECRET_FILE_EXTS = new Set([".pem", ".key", ".p12", ".pfx", ".jks"]);

const SECRET_SCAN_RULES = [
  { id: "openai_or_provider_sk", severity: "critical", re: /\bsk-(?:proj-|ant-|live_|test_)?[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_KEY]" },
  { id: "xai_api_key", severity: "critical", re: /\bxai-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_KEY]" },
  { id: "github_token", severity: "critical", re: /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, replacement: "[REDACTED_KEY]" },
  { id: "google_api_key", severity: "critical", re: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: "[REDACTED_KEY]" },
  { id: "aws_access_key", severity: "critical", re: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED_KEY]" },
  { id: "stripe_key", severity: "critical", re: /\b(?:pk_live|sk_live|rk_live)_[A-Za-z0-9]{16,}\b/g, replacement: "[REDACTED_KEY]" },
  { id: "private_key_block", severity: "critical", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g, replacement: "[REDACTED_PRIVATE_KEY]" },
  { id: "db_uri_credentials", severity: "high", re: /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^/\s:@]+:[^/\s@]+@/gi, replacement: "[REDACTED_DB_URI]@" },
];

const GENERIC_ASSIGN_SECRET_RE = /([A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|AUTH_KEY)[A-Z0-9_]*\s*[:=]\s*["'])(?!\[REDACTED)([^"'\n]{6,})(["'])/gi;

function isSensitiveFilename(lowerBase) {
  if (SECRET_FILE_NAMES.has(lowerBase)) return true;
  if (lowerBase.startsWith(".env.") && lowerBase !== ".env.example" && lowerBase !== ".env.template" && lowerBase !== ".env.sample") {
    return true;
  }
  return SECRET_FILE_EXTS.has(path.extname(lowerBase));
}

function scanAndRedactSnippetSecrets(text, relPath = "", hitsOut = null) {
  if (!text) return "";
  let out = String(text);
  for (const rule of SECRET_SCAN_RULES) {
    rule.re.lastIndex = 0;
    const matches = out.match(rule.re);
    if (matches && matches.length > 0) {
      if (hitsOut) {
        hitsOut.push({
          file: relPath,
          rule: rule.id,
          severity: rule.severity,
          count: matches.length,
          evidence: rule.replacement,
        });
      }
      out = out.replace(rule.re, rule.replacement);
    }
  }
  GENERIC_ASSIGN_SECRET_RE.lastIndex = 0;
  let assignCount = 0;
  out = out.replace(GENERIC_ASSIGN_SECRET_RE, (_m, prefix, val, suffix) => {
    const trimmed = String(val || "").trim();
    if (/^(?:your_|changeme|example|placeholder|xxx+|dummy|test_)/i.test(trimmed)) return _m;
    assignCount += 1;
    return `${prefix}[REDACTED]${suffix}`;
  });
  if (assignCount > 0 && hitsOut) {
    hitsOut.push({
      file: relPath,
      rule: "hardcoded_secret_assignment",
      severity: "high",
      count: assignCount,
      evidence: "[REDACTED]",
    });
  }
  return out;
}

function redactSnippetSecrets(text) {
  return scanAndRedactSnippetSecrets(text, "", null);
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
  const {
    maxWalkFiles = 1500,
    maxSnippetFiles = 40,
    maxTotalSnippetBytes = 120 * 1024,
    maxDurationMs = 8000,
  } = options;

  let rootReal = "";
  try {
    rootReal = await fs.realpath(projectDir);
  } catch (_) {
    rootReal = path.resolve(projectDir);
  }
  const deadlineMs = Date.now() + Math.max(500, Number(maxDurationMs) || 8000);
  let inspectionTimedOut = false;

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
  const redactedSecretHits = [];
  let totalLinesOfCode = 0;
  let readmeContent = "";

  async function walk(dir, depth) {
    if (tree.length >= maxWalkFiles || depth > 10) return;
    if (Date.now() > deadlineMs) {
      inspectionTimedOut = true;
      return;
    }
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }

    for (const entry of entries) {
      if (tree.length >= maxWalkFiles || Date.now() > deadlineMs) {
        if (Date.now() > deadlineMs) inspectionTimedOut = true;
        break;
      }
      if (entry.isSymbolicLink()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;

      const fullPath = path.join(dir, entry.name);
      const realEntry = await fs.realpath(fullPath).catch(() => null);
      if (!realEntry || (realEntry !== rootReal && !realEntry.startsWith(rootReal + path.sep))) {
        continue;
      }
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

        if (isSensitiveFilename(lowerBase)) {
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
                readmeContent = scanAndRedactSnippetSecrets(raw.slice(0, 6000), relPath, null);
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

              const fileSecretHits = [];
              const redactedFull = scanAndRedactSnippetSecrets(raw, relPath, fileSecretHits);
              if (fileSecretHits.length > 0) {
                redactedSecretHits.push(...fileSecretHits);
              }
              candidateSnippets.push({
                path: relPath,
                score: priorityScore(relPath),
                size: raw.length,
                lineCount,
                content: redactedFull.slice(0, 4500),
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

  // Extract package scripts, declared frameworks, confidence scores & workspace layouts cleanly
  const frameworks = new Set();
  const packageManagers = new Set();
  const scripts = {};
  const confidenceMap = new Map();
  const workspacePackages = [];
  const dockerComposeServices = [];
  const conflicts = [];

  const recordFramework = (name, score, evidence) => {
    frameworks.add(name);
    const prev = confidenceMap.get(name);
    if (!prev || prev.confidence < score) {
      confidenceMap.set(name, { name, confidence: score, evidence });
    }
  };

  for (const mPath of manifests) {
    const base = path.basename(mPath).toLowerCase();
    if (base === "pnpm-lock.yaml" || base === "pnpm-workspace.yaml") packageManagers.add("pnpm");
    if (base === "yarn.lock") packageManagers.add("yarn");
    if (base === "package-lock.json") packageManagers.add("npm");
    if (base === "bun.lockb" || base === "bun.lock") packageManagers.add("bun");
    if (base === "requirements.txt" || base === "requirements-dev.txt") packageManagers.add("pip");
    if (base === "uv.lock") packageManagers.add("uv");
    if (base === "poetry.lock") packageManagers.add("poetry");
    if (base === "pdm.lock") packageManagers.add("pdm");
    if (base === "pipfile" || base === "pipfile.lock") packageManagers.add("pipenv");
    if (base === "pom.xml") {
      packageManagers.add("maven");
      recordFramework("Java/Maven", 0.9, mPath);
      const pomRaw = await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "");
      if (/spring-boot/i.test(pomRaw)) recordFramework("Spring Boot", 0.95, mPath);
    }
    if (base.startsWith("build.gradle")) {
      packageManagers.add("gradle");
      recordFramework("Java/Gradle", 0.9, mPath);
      const grRaw = await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "");
      if (/org\.springframework\.boot/i.test(grRaw)) recordFramework("Spring Boot", 0.95, mPath);
    }
    if (base === "go.mod") {
      packageManagers.add("go");
      recordFramework("Go", 0.92, mPath);
    }
    if (base === "cargo.toml") {
      packageManagers.add("cargo");
      recordFramework("Rust", 0.92, mPath);
    }
    if (base === "gemfile" || base === "gemfile.lock") {
      packageManagers.add("bundler");
      const gemRaw = await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "");
      if (/\brails\b/i.test(gemRaw)) recordFramework("Ruby on Rails", 0.9, mPath);
      else if (/\bsinatra\b/i.test(gemRaw)) recordFramework("Sinatra", 0.9, mPath);
      else recordFramework("Ruby", 0.85, mPath);
    }
    if (base === "composer.json" || base === "composer.lock") {
      packageManagers.add("composer");
      const compRaw = await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "");
      if (/laravel\/framework/i.test(compRaw)) recordFramework("Laravel", 0.92, mPath);
      else recordFramework("PHP", 0.85, mPath);
    }
    if (base === "docker-compose.yml" || base === "docker-compose.yaml" || base === "compose.yml" || base === "compose.yaml") {
      const dcRaw = await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "");
      const svcMatches = dcRaw.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm);
      for (const sm of svcMatches) {
        if (!["version", "networks", "volumes", "secrets"].includes(sm[1].toLowerCase())) {
          dockerComposeServices.push(sm[1]);
        }
      }
    }
    if (base === "package.json") {
      try {
        const pkg = JSON.parse(await fs.readFile(path.join(projectDir, mPath), "utf-8"));
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        if (pkg.workspaces) workspacePackages.push({ manifest: mPath, workspaces: pkg.workspaces });
        if (deps.next) recordFramework("Next.js", 0.98, mPath);
        if (deps.nuxt || deps.nuxt3) recordFramework("Nuxt", 0.96, mPath);
        if (deps["@sveltejs/kit"]) recordFramework("SvelteKit", 0.96, mPath);
        else if (deps.svelte) recordFramework("Svelte", 0.92, mPath);
        if (deps.astro) recordFramework("Astro", 0.95, mPath);
        if (deps["@remix-run/node"] || deps["@remix-run/react"]) recordFramework("Remix", 0.93, mPath);
        if (deps["@angular/core"] || deps["@angular/cli"]) recordFramework("Angular", 0.95, mPath);
        if (deps["react-scripts"]) recordFramework("React (CRA)", 0.95, mPath);
        if (deps.react && deps.vite) recordFramework("React/Vite", 0.95, mPath);
        else if (deps.vue && (deps.vite || deps["@vue/cli-service"])) recordFramework("Vue", 0.94, mPath);
        else if (deps.vite) recordFramework("Vite", 0.9, mPath);
        if (deps["@nestjs/core"]) recordFramework("NestJS", 0.96, mPath);
        if (deps.express) recordFramework("Express", 0.95, mPath);
        if (deps.fastify) recordFramework("Fastify", 0.94, mPath);
        if (deps["bun-types"] || /\bbun\b/i.test(String(pkg.scripts?.start || ""))) recordFramework("Bun", 0.75, mPath);
        if (pkg.scripts) scripts[mPath] = pkg.scripts;
      } catch (_) {}
    }
    if (base === "requirements.txt" || base === "pyproject.toml" || base === "setup.cfg" || base === "pipfile") {
      const pyRaw = (await fs.readFile(path.join(projectDir, mPath), "utf-8").catch(() => "")).toLowerCase();
      if (/\bfastapi\b/.test(pyRaw)) recordFramework("FastAPI", 0.95, mPath);
      if (/\bflask\b/.test(pyRaw)) recordFramework("Flask", 0.95, mPath);
      if (/\bdjango\b/.test(pyRaw)) recordFramework("Django", 0.95, mPath);
      if (/\bstreamlit\b/.test(pyRaw)) recordFramework("Streamlit", 0.95, mPath);
      if (/\bgradio\b/.test(pyRaw)) recordFramework("Gradio", 0.92, mPath);
      if (/\bdash\b/.test(pyRaw)) recordFramework("Dash", 0.9, mPath);
      if (/\b(torch|tensorflow|scikit-learn)\b/.test(pyRaw)) recordFramework("Python/ML", 0.9, mPath);
      if (/\bopencv-python/.test(pyRaw)) recordFramework("Python/CV", 0.9, mPath);
      if (/\b(numpy|pandas|scipy)\b/.test(pyRaw)) recordFramework("Python/DataScience", 0.88, mPath);
    }
  }

  // Detect lockfile / manifest conflicts at the same directory level cleanly
  const dirsWithLocks = new Map();
  for (const mPath of manifests) {
    const dir = path.dirname(mPath);
    const b = path.basename(mPath).toLowerCase();
    if (["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].includes(b)) {
      if (!dirsWithLocks.has(dir)) dirsWithLocks.set(dir, []);
      dirsWithLocks.get(dir).push(b);
    }
  }
  for (const [dir, locks] of dirsWithLocks.entries()) {
    if (locks.length > 1) {
      conflicts.push(`Multiple JS lockfiles in '${dir}': ${locks.join(", ")} (preferring deterministic priority pnpm > yarn > npm)`);
    }
  }

  const detectedStacks = Array.from(confidenceMap.values()).sort((a, b) => b.confidence - a.confidence);
  const monorepoLayout = {
    isMonorepo: workspacePackages.length > 0 || (frontendDirs.size > 0 && backendDirs.size > 0) || dockerComposeServices.length > 1,
    workspaces: workspacePackages,
    dockerComposeServices,
  };

  const partialReport = {
    totalFiles: tree.length,
    totalLinesOfCode,
    inspectionTimedOut,
    directoryTree: tree.slice(0, 250),
    languages,
    frameworks: Array.from(frameworks),
    detectedStacks,
    packageManagers: Array.from(packageManagers),
    manifests,
    scripts,
    components: Array.from(detectedComponents),
    frontendDirs: Array.from(frontendDirs),
    backendDirs: Array.from(backendDirs),
    monorepoLayout,
    conflicts,
    routeFiles: routeFiles.slice(0, 40),
    modelFiles: modelFiles.slice(0, 40),
    testFiles: testFiles.slice(0, 40),
    envRequiredKeys: Array.from(envRequiredKeys).slice(0, 50),
    committedSecretFiles,
    redactedSecretHits: redactedSecretHits.slice(0, 100),
    secretPatternsFound: Array.from(new Set(redactedSecretHits.map((h) => `${h.rule}:${h.file}`))).slice(0, 100),
    readmeSummary: readmeContent.slice(0, 3000),
    selectedFiles,
  };

  partialReport.projectProfile = await classifyProjectFromWorkspace(projectDir, partialReport).catch(() => null);
  return partialReport;
}

module.exports = {
  inspectRepositoryWorkspace,
  redactSnippetSecrets,
};
