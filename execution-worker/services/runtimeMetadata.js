// =============================================
//   HackHub AI Execution Worker — Static Runtime Metadata Inspector
// =============================================
// Strictly read-only, non-executing inspector that extracts language version,
// framework refinement, and build system metadata from project manifests.

const fs = require("fs").promises;
const path = require("path");
const { readRequirementFileText, parsePyprojectManifest } = require("./resourcePlanner");

async function safeReadWorkspaceFile(projectDir, relPath, maxBytes = 256 * 1024) {
  if (!projectDir || !relPath || path.isAbsolute(relPath) || relPath.includes("..")) {
    return "";
  }
  try {
    const rootReal = await fs.realpath(projectDir);
    const candidate = path.resolve(rootReal, relPath);
    if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
      return "";
    }
    const st = await fs.lstat(candidate);
    if (st.isSymbolicLink() || !st.isFile() || st.size > maxBytes) {
      return "";
    }
    const realFile = await fs.realpath(candidate);
    if (!realFile.startsWith(rootReal + path.sep)) {
      return "";
    }
    return await fs.readFile(candidate, "utf-8");
  } catch (_) {
    return "";
  }
}

async function safeExists(projectDir, relPath) {
  try {
    const rootReal = await fs.realpath(projectDir);
    const candidate = path.resolve(rootReal, relPath);
    if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
      return false;
    }
    const st = await fs.lstat(candidate);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    const realFile = await fs.realpath(candidate);
    return realFile.startsWith(rootReal + path.sep);
  } catch (_) {
    return false;
  }
}

function sanitizeVersion(raw) {
  const clean = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!clean || clean.length > 48) return "";
  return /^[0-9A-Za-z.<>=^~*x_+ -]+$/.test(clean) ? clean : "";
}

async function inspectNodeMetadata(projectDir, adapter) {
  const pkgRaw = await safeReadWorkspaceFile(projectDir, "package.json");
  let pkg = {};
  if (pkgRaw) {
    try {
      pkg = JSON.parse(pkgRaw);
    } catch (_) {
      pkg = {};
    }
  }
  const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};

  let nodeConstraint = sanitizeVersion(pkg.engines?.node || "");
  if (!nodeConstraint) {
    const nvmrc = await safeReadWorkspaceFile(projectDir, ".nvmrc", 1024);
    const nodeVer = nvmrc || (await safeReadWorkspaceFile(projectDir, ".node-version", 1024));
    nodeConstraint = sanitizeVersion(String(nodeVer || "").split(/\r?\n/)[0]);
  }

  let buildSystem = "";
  const buildScript = String(scripts.build || "");
  if (allDeps.next || adapter?.name === "NextJsAdapter") buildSystem = "Next.js";
  else if (allDeps.nuxt || /\bnuxt\b/i.test(buildScript)) buildSystem = "Nuxt";
  else if (allDeps.astro || /\bastro\b/i.test(buildScript)) buildSystem = "Astro";
  else if (allDeps["@remix-run/node"] || allDeps["@remix-run/serve"]) buildSystem = "Remix";
  else if (allDeps.vite || await safeExists(projectDir, "vite.config.js") || await safeExists(projectDir, "vite.config.ts")) {
    buildSystem = "Vite";
  } else if (allDeps["react-scripts"] || /\breact-scripts\b/i.test(buildScript)) {
    buildSystem = "Create React App";
  } else if (allDeps["@angular/cli"] || await safeExists(projectDir, "angular.json")) {
    buildSystem = "Angular CLI";
  } else if (allDeps["@vue/cli-service"] || /\bvue-cli-service\b/i.test(buildScript)) {
    buildSystem = "Vue CLI";
  } else if (allDeps.webpack || /\bwebpack\b/i.test(buildScript)) {
    buildSystem = "Webpack";
  } else if (allDeps.typescript || await safeExists(projectDir, "tsconfig.json")) {
    buildSystem = /\btsc\b/i.test(buildScript) ? "TypeScript (tsc)" : "TypeScript / Node.js";
  } else if (buildScript) {
    buildSystem = "npm scripts";
  } else {
    buildSystem = "Node.js";
  }

  const fwCandidates = [
    ["Next.js", allDeps.next],
    ["Vite", allDeps.vite],
    ["NestJS", allDeps["@nestjs/core"]],
    ["Angular", allDeps["@angular/core"]],
    ["React", allDeps.react],
    ["Vue", allDeps.vue],
    ["Express", allDeps.express],
    ["Fastify", allDeps.fastify],
    ["Koa", allDeps.koa],
  ];
  let fwVerLabel = "";
  for (const [label, ver] of fwCandidates) {
    const cleanVer = sanitizeVersion(ver);
    if (cleanVer) {
      fwVerLabel = `${label} ${cleanVer}`;
      break;
    }
  }

  let runtimeVersion = "";
  if (nodeConstraint && fwVerLabel) {
    runtimeVersion = `Node ${nodeConstraint} (${fwVerLabel})`;
  } else if (nodeConstraint) {
    runtimeVersion = `Node ${nodeConstraint}`;
  } else if (fwVerLabel) {
    runtimeVersion = fwVerLabel;
  }

  return {
    runtimeVersion,
    buildSystem,
    framework: adapter?.framework || "",
  };
}

function findPyDepVersion(text, pkgName) {
  const re = new RegExp(`^\\s*${pkgName}(?:\\[[^\\]]+\\])?\\s*([=<>!~]+[^#;\\r\\n]+)`, "im");
  const m = String(text || "").match(re);
  return m ? sanitizeVersion(m[1]) : "";
}

async function inspectPythonMetadata(projectDir, adapter) {
  const reqRaw = (await readRequirementFileText(path.join(projectDir, "requirements.txt"))) || "";
  const pyprojRaw = (await readRequirementFileText(path.join(projectDir, "pyproject.toml"))) || "";
  const hasSetupPy = await safeExists(projectDir, "setup.py");
  const pyVerFile = await safeReadWorkspaceFile(projectDir, ".python-version", 1024);
  const runtimeTxt = await safeReadWorkspaceFile(projectDir, "runtime.txt", 1024);

  let pyVer = sanitizeVersion(String(pyVerFile || "").split(/\r?\n/)[0]);
  if (!pyVer && runtimeTxt) {
    const m = runtimeTxt.match(/python-([0-9][0-9A-Za-z._-]*)/i);
    if (m) pyVer = sanitizeVersion(m[1]);
  }
  let parsedPyproj = null;
  if (pyprojRaw) {
    parsedPyproj = parsePyprojectManifest(pyprojRaw);
    if (!pyVer) {
      const reqMatch = pyprojRaw.match(/requires-python\s*=\s*["']([^"']+)["']/i);
      const poetryPy = pyprojRaw.match(/^\s*python\s*=\s*["']([^"']+)["']/im);
      pyVer = sanitizeVersion((reqMatch && reqMatch[1]) || (poetryPy && poetryPy[1]) || "");
    }
  }

  const hasPoetry = Boolean(parsedPyproj?.hasPoetry) || /\[tool\.poetry\]/i.test(pyprojRaw);
  const buildSystem = hasPoetry
    ? "Poetry"
    : pyprojRaw
    ? "PEP 621 / pip"
    : hasSetupPy
    ? "Setuptools"
    : reqRaw
    ? "pip"
    : "Python";

  const combinedText = `${reqRaw}\n${pyprojRaw}`;
  let entrySample = "";
  for (const cand of ["manage.py", "main.py", "app.py", "server.py", "wsgi.py", "run.py", "src/main.py", "src/app.py"]) {
    const content = await safeReadWorkspaceFile(projectDir, cand, 65536);
    if (content) {
      entrySample += `\n${content}`;
    }
  }

  let framework = adapter?.framework || "Python";
  let fwVer = "";
  const isManagePy = await safeExists(projectDir, "manage.py");
  if (isManagePy || /^\s*django(?:[=<>!~\[\s]|$)/im.test(combinedText) || /\bdjango\b/i.test(entrySample)) {
    framework = "Django";
    fwVer = findPyDepVersion(combinedText, "django");
  } else if (/^\s*fastapi(?:[=<>!~\[\s]|$)/im.test(combinedText) || /\bFastAPI\s*\(|\bfrom\s+fastapi\b/.test(entrySample)) {
    framework = "FastAPI";
    fwVer = findPyDepVersion(combinedText, "fastapi");
  } else if (/^\s*flask(?:[=<>!~\[\s]|$)/im.test(combinedText) || /\bFlask\s*\(|\bfrom\s+flask\b/.test(entrySample)) {
    framework = "Flask";
    fwVer = findPyDepVersion(combinedText, "flask");
  } else if (/^\s*streamlit(?:[=<>!~\[\s]|$)/im.test(combinedText) || /\bimport\s+streamlit\b/.test(entrySample)) {
    framework = "Streamlit";
    fwVer = findPyDepVersion(combinedText, "streamlit");
  } else if (/^\s*gradio(?:[=<>!~\[\s]|$)/im.test(combinedText) || /\bimport\s+gradio\b/.test(entrySample)) {
    framework = "Gradio";
    fwVer = findPyDepVersion(combinedText, "gradio");
  }

  const pyLabel = pyVer ? (pyVer.toLowerCase().startsWith("python") ? pyVer : `Python ${pyVer}`) : "";
  const fwLabel = fwVer ? `${framework} ${fwVer}` : "";
  const runtimeVersion =
    pyLabel && fwLabel ? `${pyLabel} (${fwLabel})` : pyLabel || fwLabel || "";

  return { runtimeVersion, buildSystem, framework };
}

async function inspectJavaMetadata(projectDir, adapter) {
  const pomRaw = await safeReadWorkspaceFile(projectDir, "pom.xml");
  const gradleRaw = await safeReadWorkspaceFile(projectDir, "build.gradle");
  const gradleKtsRaw = await safeReadWorkspaceFile(projectDir, "build.gradle.kts");

  let buildSystem = "javac";
  let javaVer = "";
  let framework = adapter?.framework || "Java";

  if (pomRaw) {
    buildSystem = "Maven";
    const javaVerMatch =
      pomRaw.match(/<java\.version>\s*([^<\s]+)\s*<\/java\.version>/i) ||
      pomRaw.match(/<maven\.compiler\.release>\s*([^<\s]+)\s*<\/maven\.compiler\.release>/i) ||
      pomRaw.match(/<maven\.compiler\.source>\s*([^<\s]+)\s*<\/maven\.compiler\.source>/i);
    if (javaVerMatch) javaVer = sanitizeVersion(javaVerMatch[1]);
    if (/spring-boot-starter/i.test(pomRaw)) {
      framework = "Spring Boot (Maven)";
    }
  } else if (gradleKtsRaw || gradleRaw) {
    buildSystem = gradleKtsRaw ? "Gradle (Kotlin DSL)" : "Gradle";
    const gRaw = gradleKtsRaw || gradleRaw;
    const gMatch =
      gRaw.match(/JavaLanguageVersion\.of\(\s*([0-9]+)\s*\)/i) ||
      gRaw.match(/sourceCompatibility\s*=?\s*["']?(?:JavaVersion\.VERSION_)?([0-9._]+)["']?/i);
    if (gMatch) javaVer = sanitizeVersion(gMatch[1].replace("_", "."));
    if (/spring-boot/i.test(gRaw)) {
      framework = `Spring Boot (${buildSystem.startsWith("Gradle") ? "Gradle" : "Java"})`;
    }
  }

  return {
    runtimeVersion: javaVer ? `Java ${javaVer}` : "",
    buildSystem,
    framework,
  };
}

async function inspectSingleRuntimeMetadata(projectDir, adapter) {
  if (!adapter || !projectDir) {
    return { runtimeVersion: "", buildSystem: "", framework: "" };
  }
  const name = adapter.name || "";
  if (
    name === "NextJsAdapter" ||
    name === "NodeJsViteAdapter" ||
    name === "FrontendSpaAdapter" ||
    name === "NodeJsExpressAdapter" ||
    name === "NodeAdapter" ||
    name === "FrontendAdapter"
  ) {
    return await inspectNodeMetadata(projectDir, adapter);
  }
  if (name === "PythonAdapter") {
    return await inspectPythonMetadata(projectDir, adapter);
  }
  if (name === "JavaAdapter") {
    return await inspectJavaMetadata(projectDir, adapter);
  }
  if (name === "GoAdapter") {
    const mod = await safeReadWorkspaceFile(projectDir, "go.mod");
    const m = mod.match(/^\s*go\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/m);
    return {
      runtimeVersion: m ? `Go ${sanitizeVersion(m[1])}` : "",
      buildSystem: mod ? "Go Modules" : "go",
      framework: adapter.framework || "Go",
    };
  }
  if (name === "RustAdapter") {
    const cargo = await safeReadWorkspaceFile(projectDir, "Cargo.toml");
    const rv = cargo.match(/^\s*rust-version\s*=\s*["']([^"']+)["']/m);
    const ed = cargo.match(/^\s*edition\s*=\s*["']([^"']+)["']/m);
    const ver = rv ? `Rust ${sanitizeVersion(rv[1])}` : ed ? `Rust edition ${sanitizeVersion(ed[1])}` : "";
    return {
      runtimeVersion: ver,
      buildSystem: "Cargo",
      framework: adapter.framework || "Rust/Cargo",
    };
  }
  if (name === "RubyAdapter") {
    const rVer = await safeReadWorkspaceFile(projectDir, ".ruby-version", 1024);
    const gemfile = await safeReadWorkspaceFile(projectDir, "Gemfile");
    const gm = gemfile.match(/^\s*ruby\s+["']([^"']+)["']/m);
    const v = sanitizeVersion((rVer && rVer.split(/\r?\n/)[0]) || (gm && gm[1]) || "");
    return {
      runtimeVersion: v ? `Ruby ${v}` : "",
      buildSystem: gemfile ? "Bundler" : "Ruby",
      framework: adapter.framework || "Ruby",
    };
  }
  if (name === "PhpAdapter") {
    const comp = await safeReadWorkspaceFile(projectDir, "composer.json");
    let phpVer = "";
    try {
      const parsed = comp ? JSON.parse(comp) : {};
      phpVer = sanitizeVersion(parsed.require?.php || "");
    } catch (_) {}
    return {
      runtimeVersion: phpVer ? `PHP ${phpVer}` : "",
      buildSystem: comp ? "Composer" : "PHP",
      framework: adapter.framework || "PHP",
    };
  }
  if (name === "StaticHtmlAdapter") {
    return {
      runtimeVersion: "HTML5",
      buildSystem: "Static HTML/CSS/JS",
      framework: adapter.framework || "Static Website",
    };
  }
  if (name === "DockerAdapter") {
    return {
      runtimeVersion: "",
      buildSystem: "Docker",
      framework: adapter.framework || "Docker",
    };
  }
  return {
    runtimeVersion: "",
    buildSystem: "",
    framework: adapter.framework || "",
  };
}

/**
 * Inspects project manifests statically to enrich detectedRuntime metadata
 * (runtimeVersion, buildSystem, refined framework) without executing untrusted scripts.
 */
async function inspectRuntimeMetadata(projectDir, adapter) {
  if (!adapter || !projectDir) {
    return { runtimeVersion: "", buildSystem: "", framework: "" };
  }
  if (adapter.name === "MultiServiceAdapter" && Array.isArray(adapter.services) && adapter.services.length > 0) {
    const serviceMeta = [];
    for (const svc of adapter.services) {
      const m = await inspectSingleRuntimeMetadata(svc.dir, svc.adapter);
      serviceMeta.push({ name: svc.name, role: svc.role, ...m });
    }
    const buildSystems = Array.from(new Set(serviceMeta.map((s) => s.buildSystem).filter(Boolean)));
    const versions = serviceMeta
      .filter((s) => s.runtimeVersion)
      .map((s) => `${s.name}: ${s.runtimeVersion}`);
    return {
      runtimeVersion: versions.join(" | ").slice(0, 120),
      buildSystem: buildSystems.join(" + ").slice(0, 120),
      framework: adapter.framework || "",
      services: serviceMeta,
    };
  }
  return await inspectSingleRuntimeMetadata(projectDir, adapter);
}

module.exports = {
  inspectRuntimeMetadata,
};
