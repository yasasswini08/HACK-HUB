// =============================================
//   HackHub AI Execution Worker — Source Acquisition
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { validateUrl, createDnsPinnedProxy } = require("../security/ssrfValidator");
const { validateEntryPath, validateArchiveStats } = require("../security/archiveValidator");
const { runCommand } = require("../security/processManager");
const { redactSecretValues } = require("../security/envSanitizer");

const SAFE_BRANCH_RE = /^(?!-)[A-Za-z0-9._\/-]{1,120}$/;
const SAFE_SHA_RE = /^[a-fA-F0-9]{7,40}$/;
const MAX_CLONE_BYTES = 250 * 1024 * 1024; // 250MB disk quota for cloned repos

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

async function verifyNoEscapingSymlinks(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const stack = [resolvedRoot];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const full = path.join(cur, entry.name);
      if (entry.isSymbolicLink()) {
        const real = await fs.realpath(full).catch(() => null);
        if (!real || (!real.startsWith(resolvedRoot + path.sep) && real !== resolvedRoot)) {
          return {
            safe: false,
            error: `Repository contains symbolic link '${path.relative(resolvedRoot, full)}' pointing outside the workspace root.`,
          };
        }
      } else if (entry.isDirectory()) {
        stack.push(full);
      }
    }
  }
  return { safe: true };
}

async function computeDirectorySize(dir, maxBytes = MAX_CLONE_BYTES) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const st = await fs.stat(full).catch(() => null);
        if (st) total += st.size;
        if (total > maxBytes) return total;
      }
    }
  }
  return total;
}

/**
 * Safely acquires project source code into targetDir.
 * Supports branch & commit SHA pinning, ephemeral private repo OAuth tokens
 * (redacted from logs and stripped before any untrusted code runs), and files arrays.
 */
async function acquireSource(params, options = {}) {
  const {
    sourceType,
    sourceUrl,
    files,
    targetDir,
    branch = "",
    targetCommitSha = "",
    ephemeralAuthToken = "",
  } = params;
  const { onLog, jobId, sandboxEnv = {} } = options;

  await fs.mkdir(targetDir, { recursive: true });

  if (sourceType === "github" && sourceUrl) {
    const rawBranch = branch ? String(branch).trim() : "";
    const rawSha = targetCommitSha ? String(targetCommitSha).trim() : "";
    if (rawBranch && !SAFE_BRANCH_RE.test(rawBranch)) {
      return { success: false, revision: "", error: `Invalid branch name format: '${rawBranch.slice(0, 40)}'.` };
    }
    if (rawSha && !SAFE_SHA_RE.test(rawSha)) {
      return { success: false, revision: "", error: `Invalid commit SHA format: '${rawSha.slice(0, 40)}'.` };
    }
    const requestedBranch = rawBranch;
    const requestedSha = rawSha;

    if (onLog) onLog({ level: "info", stage: "CLONING_SOURCE", message: `Validating repository URL: ${sourceUrl}` });

    const ssrfCheck = await validateUrl(sourceUrl, { requireDnsResolution: true });
    if (!ssrfCheck.valid) {
      return { success: false, revision: "", error: ssrfCheck.error };
    }

    const secretValues = [];
    const gitBaseArgs = [
      "-c", "protocol.file.allow=never",
      "-c", "core.symlinks=false",
      "-c", "core.hooksPath=/dev/null",
      "-c", "http.followRedirects=false",
      "-c", "credential.helper=",
      "-c", "advice.detachedHead=false",
    ];

    let pinnedProxy = null;
    if (ssrfCheck.resolvedAddress && ssrfCheck.hostname) {
      pinnedProxy = await createDnsPinnedProxy({
        targetHost: ssrfCheck.hostname,
        targetPort: ssrfCheck.port,
        pinnedIp: ssrfCheck.resolvedAddress,
        family: ssrfCheck.family,
      });
      gitBaseArgs.push("-c", `http.proxy=${pinnedProxy.proxyUrl}`);
    }

    // Pass OAuth token via ephemeral 0600 credential file read by 0700 GIT_ASKPASS script.
    // Token is NEVER placed in argv (/proc/<pid>/cmdline), process env (envSanitizer stays strict), or inside targetDir.
    let askPassScriptPath = "";
    let askPassTokenPath = "";
    const gitEnv = {
      ...sandboxEnv,
      GIT_LFS_SKIP_SMUDGE: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    if (ephemeralAuthToken && typeof ephemeralAuthToken === "string") {
      secretValues.push(ephemeralAuthToken);
      const tmpRoot = sandboxEnv.__SANDBOX_TMP__ || path.dirname(targetDir);
      await fs.mkdir(tmpRoot, { recursive: true });
      const nonce = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      askPassTokenPath = path.join(tmpRoot, `hh_cred_${nonce}`);
      askPassScriptPath = path.join(tmpRoot, `hh_askpass_${nonce}.sh`);
      await fs.writeFile(askPassTokenPath, `${ephemeralAuthToken}\n`, { mode: 0o600 });
      const scriptBody =
        `#!/bin/sh\n` +
        `case "$1" in\n` +
        `  *Username*) printf 'x-access-token\\n' ;;\n` +
        `  *Password*) cat ${shellSingleQuote(askPassTokenPath)} ;;\n` +
        `  *) printf '\\n' ;;\n` +
        `esac\n`;
      await fs.writeFile(askPassScriptPath, scriptBody, { mode: 0o700 });
      gitEnv.GIT_ASKPASS = askPassScriptPath;
    }

    const cleanupAskPass = async () => {
      if (askPassTokenPath) {
        await fs.writeFile(askPassTokenPath, "", { mode: 0o600 }).catch(() => {});
        await fs.rm(askPassTokenPath, { force: true }).catch(() => {});
        askPassTokenPath = "";
      }
      if (askPassScriptPath) {
        await fs.rm(askPassScriptPath, { force: true }).catch(() => {});
        askPassScriptPath = "";
      }
      delete gitEnv.GIT_ASKPASS;
    };

    try {
      const cloneArgs = [...gitBaseArgs, "clone", "--no-recurse-submodules", "--depth", requestedSha ? "50" : "1"];
      if (requestedBranch) {
        cloneArgs.push("--branch", requestedBranch, "--single-branch");
      } else if (!requestedSha) {
        cloneArgs.push("--single-branch");
      }
      cloneArgs.push("--", sourceUrl, targetDir);

      if (onLog) {
        onLog({
          level: "info",
          stage: "CLONING_SOURCE",
          message: `Cloning repository${requestedBranch ? ` (branch: ${requestedBranch})` : ""}${requestedSha ? ` targeting commit ${requestedSha.slice(0, 7)}` : ""}...`,
        });
      }

      const cloneRes = await runCommand("git", cloneArgs, {
        timeoutMs: 60000,
        jobId,
        onLog,
        stage: "CLONING_SOURCE",
        env: gitEnv,
        secretValues,
      });

      if (cloneRes.exitCode !== 0) {
        const cleanErr = redactSecretValues(cloneRes.stderr || cloneRes.stdout || "Clone failed", secretValues);
        return {
          success: false,
          revision: "",
          error: `Git clone failed (exit code ${cloneRes.exitCode}): ${cleanErr}`,
        };
      }

      // If an exact commit SHA was requested, verify or fetch it explicitly (hardened gitBaseArgs on every call)
      if (requestedSha) {
        const checkoutTry = await runCommand("git", [...gitBaseArgs, "checkout", "--detach", requestedSha], {
          cwd: targetDir,
          timeoutMs: 15000,
          jobId,
          env: gitEnv,
          secretValues,
        });

        if (checkoutTry.exitCode !== 0) {
          const fetchRes = await runCommand("git", [...gitBaseArgs, "fetch", "--depth", "1", "origin", requestedSha], {
            cwd: targetDir,
            timeoutMs: 30000,
            jobId,
            env: gitEnv,
            secretValues,
          });
          if (fetchRes.exitCode !== 0) {
            return {
              success: false,
              revision: "",
              error: `Requested commit SHA '${requestedSha}' could not be fetched from repository.`,
            };
          }
          const retryCheckout = await runCommand("git", [...gitBaseArgs, "checkout", "--detach", requestedSha], {
            cwd: targetDir,
            timeoutMs: 15000,
            jobId,
            env: gitEnv,
            secretValues,
          });
          if (retryCheckout.exitCode !== 0) {
            return {
              success: false,
              revision: "",
              error: `Requested commit SHA '${requestedSha}' could not be checked out from repository.`,
            };
          }
        }
      }
    } finally {
      await cleanupAskPass();
      if (pinnedProxy) {
        await pinnedProxy.close().catch(() => {});
        pinnedProxy = null;
      }
    }

    // Enforce disk quota on cloned workspace (including .git pack before cleanup)
    const repoBytes = await computeDirectorySize(targetDir, MAX_CLONE_BYTES);
    if (repoBytes > MAX_CLONE_BYTES) {
      await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(targetDir, { recursive: true }).catch(() => {});
      return {
        success: false,
        revision: "",
        error: `Cloned repository exceeds maximum allowed workspace size (${Math.round(MAX_CLONE_BYTES / (1024 * 1024))} MB).`,
      };
    }

    // Verify no symbolic links escape workspace root
    const symlinkCheck = await verifyNoEscapingSymlinks(targetDir);
    if (!symlinkCheck.safe) {
      await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(targetDir, { recursive: true }).catch(() => {});
      return {
        success: false,
        revision: "",
        error: symlinkCheck.error,
      };
    }

    // Capture commit provenance before removing .git (hardened gitBaseArgs on every call)
    const revRes = await runCommand("git", [...gitBaseArgs, "rev-parse", "HEAD"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
      env: sandboxEnv,
    });
    const revision = revRes.stdout ? revRes.stdout.trim().slice(0, 40) : "";

    if (requestedSha && revision && !revision.toLowerCase().startsWith(requestedSha.toLowerCase())) {
      return {
        success: false,
        revision,
        error: `Checked out commit (${revision.slice(0, 8)}) does not match submitted commit (${requestedSha.slice(0, 8)}).`,
      };
    }

    const branchRes = await runCommand("git", [...gitBaseArgs, "rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
      env: sandboxEnv,
    });
    const rawResolvedBranch = branchRes.stdout ? branchRes.stdout.trim() : "";
    const resolvedBranch = requestedBranch || (rawResolvedBranch && rawResolvedBranch !== "HEAD" ? rawResolvedBranch : "detached");

    const metaRes = await runCommand("git", [...gitBaseArgs, "log", "-1", "--format=%an%x1f%aI%x1f%s"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
      env: sandboxEnv,
    });
    const [commitAuthor = "", committedAt = "", commitMessage = ""] = (metaRes.stdout || "").split("\x1f");

    // Strip .git completely so untrusted code cannot inspect git config/remote headers
    await fs.rm(path.join(targetDir, ".git"), { recursive: true, force: true }).catch(() => {});

    return {
      success: true,
      revision,
      gitProvenance: {
        commitSha: revision,
        commitShortSha: revision.slice(0, 7),
        branch: resolvedBranch,
        commitAuthor: commitAuthor.trim(),
        committedAt: committedAt.trim(),
        commitMessage: commitMessage.trim().slice(0, 240),
      },
    };
  }

  // Files Array Submission
  if (Array.isArray(files) && files.length > 0) {
    for (const file of files) {
      if (!file || typeof file !== "object" || typeof file.path !== "string" || (file.content !== undefined && typeof file.content !== "string")) {
        return { success: false, revision: "", error: "Invalid submitted file entry: path and string content are required." };
      }
    }
    const archiveCheck = validateArchiveStats(
      files.map((f) => ({ path: f.path, size: Buffer.byteLength(f.content || "", "utf-8") }))
    );
    if (!archiveCheck.valid) {
      return { success: false, revision: "", error: archiveCheck.error };
    }

    if (onLog) onLog({ level: "info", stage: "PREPARING", message: `Writing ${files.length} submitted files to workspace...` });

    try {
      for (const file of files) {
        const entryValidation = validateEntryPath(file.path, targetDir);
        if (!entryValidation.safe) {
          return { success: false, revision: "", error: entryValidation.error };
        }

        await fs.mkdir(path.dirname(entryValidation.resolvedPath), { recursive: true });
        await fs.writeFile(entryValidation.resolvedPath, file.content || "", "utf-8");
      }
    } catch (writeErr) {
      return { success: false, revision: "", error: `Failed to materialize submitted files: ${writeErr.message}` };
    }

    return {
      success: true,
      revision: targetCommitSha || "submitted_files_snapshot",
      gitProvenance: {
        commitSha: targetCommitSha || "submitted_files_snapshot",
        commitShortSha: (targetCommitSha || "snapshot").slice(0, 7),
        branch: branch || "main",
        commitAuthor: "",
        committedAt: "",
        commitMessage: "",
      },
    };
  }

  // Uploaded ZIP / Archive
  if (sourceType === "zip" && sourceUrl) {
    return {
      success: false,
      revision: "",
      error: "Direct remote ZIP extraction requires S3/Storage bucket download configuration.",
    };
  }

  return { success: false, revision: "", error: "No valid source repository URL or file attachments provided." };
}

module.exports = {
  acquireSource,
  verifyNoEscapingSymlinks,
  computeDirectorySize,
  MAX_CLONE_BYTES,
};
