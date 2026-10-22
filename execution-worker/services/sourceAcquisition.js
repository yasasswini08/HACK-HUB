// =============================================
//   HackHub AI Execution Worker — Source Acquisition
// =============================================
const fs = require("fs").promises;
const path = require("path");
const { validateUrl } = require("../security/ssrfValidator");
const { validateEntryPath } = require("../security/archiveValidator");
const { runCommand } = require("../security/processManager");

/**
 * Safely acquires project source code into targetDir.
 * @param {object} params
 * @param {string} params.sourceType - "github" | "zip" | "files"
 * @param {string} params.sourceUrl
 * @param {Array<{ path: string, content: string }>} params.files
 * @param {string} params.targetDir
 * @param {object} options
 * @returns {Promise<{ success: boolean, revision: string, error?: string }>}
 */
async function acquireSource(params, options = {}) {
  const { sourceType, sourceUrl, files, targetDir } = params;
  const { onLog, jobId } = options;

  await fs.mkdir(targetDir, { recursive: true });

  if (sourceType === "github" && sourceUrl) {
    if (onLog) onLog({ level: "info", stage: "CLONING_SOURCE", message: `Validating repository URL: ${sourceUrl}` });

    const ssrfCheck = await validateUrl(sourceUrl);
    if (!ssrfCheck.valid) {
      return { success: false, revision: "", error: ssrfCheck.error };
    }

    if (onLog) onLog({ level: "info", stage: "CLONING_SOURCE", message: `Cloning repository with depth 1: ${sourceUrl}` });

    const cloneRes = await runCommand(
      "git",
      ["clone", "--depth", "1", "--single-branch", sourceUrl, targetDir],
      {
        timeoutMs: 45000,
        jobId,
        onLog,
        stage: "CLONING_SOURCE",
      }
    );

    if (cloneRes.exitCode !== 0) {
      return {
        success: false,
        revision: "",
        error: `Git clone failed (exit code ${cloneRes.exitCode}): ${cloneRes.stderr || cloneRes.stdout}`,
      };
    }

    // Capture commit revision
    const revRes = await runCommand("git", ["rev-parse", "HEAD"], {
      cwd: targetDir,
      timeoutMs: 5000,
      jobId,
    });
    const revision = revRes.stdout ? revRes.stdout.trim().slice(0, 40) : "";

    // Remove .git directory to prevent Git metadata exposure
    try {
      await fs.rm(path.join(targetDir, ".git"), { recursive: true, force: true });
    } catch (e) {}

    return { success: true, revision };
  }

  // Files Array Submission
  if (Array.isArray(files) && files.length > 0) {
    if (onLog) onLog({ level: "info", stage: "PREPARING", message: `Writing ${files.length} submitted files to workspace...` });

    for (const file of files) {
      const entryValidation = validateEntryPath(file.path, targetDir);
      if (!entryValidation.safe) {
        return { success: false, revision: "", error: entryValidation.error };
      }

      await fs.mkdir(path.dirname(entryValidation.resolvedPath), { recursive: true });
      await fs.writeFile(entryValidation.resolvedPath, file.content || "", "utf-8");
    }

    return { success: true, revision: "synthetic_files_snapshot" };
  }

  // Uploaded ZIP / Archive (extracted via tar/unzip if present)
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
