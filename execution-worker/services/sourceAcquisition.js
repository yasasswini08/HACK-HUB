// =============================================
//   HackHub AI Execution Worker — Source Acquisition
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { validateUrl } = require("../security/ssrfValidator");
const { validateEntryPath, validateArchiveStats } = require("../security/archiveValidator");
const { runCommand } = require("../security/processManager");
const { redactSecretValues } = require("../security/envSanitizer");

const SAFE_BRANCH_RE = /^[A-Za-z0-9._\/-]{1,120}$/;
const SAFE_SHA_RE = /^[a-fA-F0-9]{7,40}$/;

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
    if (onLog) onLog({ level: "info", stage: "CLONING_SOURCE", message: `Validating repository URL: ${sourceUrl}` });

    const ssrfCheck = await validateUrl(sourceUrl);
    if (!ssrfCheck.valid) {
      return { success: false, revision: "", error: ssrfCheck.error };
    }

    const secretValues = [];
    const gitBaseArgs = [
      "-c", "protocol.file.allow=never",
      "-c", "core.symlinks=false",
      "-c", "advice.detachedHead=false",
    ];

    if (ephemeralAuthToken && typeof ephemeralAuthToken === "string") {
      const basicToken = Buffer.from(`x-access-token:${ephemeralAuthToken}`).toString("base64");
      secretValues.push(ephemeralAuthToken, basicToken);
      gitBaseArgs.push("-c", `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basicToken}`);
    }

    const requestedBranch = branch && SAFE_BRANCH_RE.test(String(branch).trim()) ? String(branch).trim() : "";
    const requestedSha = targetCommitSha && SAFE_SHA_RE.test(String(targetCommitSha).trim()) ? String(targetCommitSha).trim() : "";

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
      env: sandboxEnv,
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

    // If an exact commit SHA was requested, verify or fetch it explicitly
    if (requestedSha) {
      const checkoutTry = await runCommand("git", ["checkout", "--detach", requestedSha], {
        cwd: targetDir,
        timeoutMs: 15000,
        jobId,
        env: sandboxEnv,
        secretValues,
      });

      if (checkoutTry.exitCode !== 0) {
        await runCommand("git", [...gitBaseArgs, "fetch", "--depth", "1", "origin", requestedSha], {
          cwd: targetDir,
          timeoutMs: 30000,
          jobId,
          env: sandboxEnv,
          secretValues,
        });
        const retryCheckout = await runCommand("git", ["checkout", "--detach", requestedSha], {
          cwd: targetDir,
          timeoutMs: 15000,
          jobId,
          env: sandboxEnv,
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

    // Capture commit provenance before removing .git
    const revRes = await runCommand("git", ["rev-parse", "HEAD"], {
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

    const branchRes = await runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
      env: sandboxEnv,
    });
    const resolvedBranch = requestedBranch || (branchRes.stdout && branchRes.stdout.trim() !== "HEAD" ? branchRes.stdout.trim() : "");

    const metaRes = await runCommand("git", ["log", "-1", "--format=%an|%aI|%s"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
      env: sandboxEnv,
    });
    const [commitAuthor = "", committedAt = "", ...msgParts] = (metaRes.stdout || "").split("|");

    // Strip .git completely so untrusted code cannot inspect git config/remote headers
    try {
      await fs.rm(path.join(targetDir, ".git"), { recursive: true, force: true });
    } catch (e) {}

    return {
      success: true,
      revision,
      gitProvenance: {
        commitSha: revision,
        commitShortSha: revision.slice(0, 7),
        branch: resolvedBranch,
        commitAuthor: commitAuthor.trim(),
        committedAt: committedAt.trim(),
        commitMessage: msgParts.join("|").trim().slice(0, 240),
      },
    };
  }

  // Files Array Submission
  if (Array.isArray(files) && files.length > 0) {
    const archiveCheck = validateArchiveStats(
      files.map((f) => ({ path: f.path || "", size: Buffer.byteLength(f.content || "", "utf-8") }))
    );
    if (!archiveCheck.valid) {
      return { success: false, revision: "", error: archiveCheck.error };
    }

    if (onLog) onLog({ level: "info", stage: "PREPARING", message: `Writing ${files.length} submitted files to workspace...` });

    for (const file of files) {
      const entryValidation = validateEntryPath(file.path, targetDir);
      if (!entryValidation.safe) {
        return { success: false, revision: "", error: entryValidation.error };
      }

      await fs.mkdir(path.dirname(entryValidation.resolvedPath), { recursive: true });
      await fs.writeFile(entryValidation.resolvedPath, file.content || "", "utf-8");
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
};
