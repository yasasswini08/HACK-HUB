// =============================================
//      HackHub AI — Originality Screening Service
// =============================================
// Comprehensive, production-grade originality &
// code-provenance analysis service.
//
// Multi-Signal Architecture:
//   1. Repository Provider (safe static AST/file collector)
//   2. Code Normalizer & K-gram Shingler
//   3. Structural AST-lite Token Extractor
//   4. Multi-signal Provenance Evaluator
//   5. Student Advisory Pre-Check & History
//   6. Organizer Decision Hub with Advancement / Elimination
//
// Key Principles:
//   - Strictly non-execution: NEVER runs student code.
//   - Reproducible evidence model with file, commit, and similarity pointers.
//   - Graceful fallback (EXTERNAL_MATCHING_UNAVAILABLE) on API limits.
//   - Preserves complete decision history and dispatches notifications.
// =============================================

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const OriginalityReport = require("../models/OriginalityReport");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const repositoryProvider = require("./repositoryProvider");
const similarityEngine = require("./similarityEngine");
const { notify, notifyMany } = require("./notificationService");

/**
 * Extracts and compares repository data for a submission against other submissions.
 */
const screenSubmission = async (hackathonId, teamId, actorUser = null) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (actorUser) {
    const actorId = String(actorUser._id || actorUser.id || actorUser);
    const isAdmin = actorUser.role === "admin";
    const isOwner = String(hackathon.organizer) === actorId;
    if (!isAdmin && !isOwner) {
      const err = new Error("Not authorized to run originality screening for this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  }

  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate("members", "_id name email");
  if (!team) {
    const err = new Error("Team not found in this hackathon");
    err.statusCode = 404;
    throw err;
  }

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: teamId,
    status: { $in: ["submitted", "advanced_to_judging", "originality_review"] },
  });

  if (!submission) {
    const err = new Error("No eligible submission found for this team.");
    err.statusCode = 400;
    throw err;
  }

  const startTime = Date.now();

  // Initial report placeholder to signal screening in-progress
  await OriginalityReport.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        submission: submission._id,
        status: "collecting",
      },
    },
    { upsert: true, new: true }
  );

  let repoMetadata = null;
  let repoFiles = [];
  let externalMatchingStatus = "completed";

  // Step 1: Collect Repository Data (if GitHub link provided)
  if (submission.githubLink) {
    try {
      repoMetadata = await repositoryProvider.fetchRepositoryMetadata(submission.githubLink);
      if (repoMetadata && repoMetadata.valid) {
        repoFiles = await repositoryProvider.fetchRepositorySourceFiles(
          repoMetadata.owner,
          repoMetadata.repo,
          repoMetadata.defaultBranch
        );
      }
    } catch (err) {
      if (err.code === "EXTERNAL_MATCHING_UNAVAILABLE" || err.statusCode === 429) {
        externalMatchingStatus = "external_matching_unavailable";
      }
      console.warn(`[OriginalityService] Repo collection warning for team ${teamId}: ${err.message}`);
    }
  }

  // Update status to analyzing
  await OriginalityReport.updateOne(
    { hackathon: hackathonId, team: teamId },
    { $set: { status: "analyzing" } }
  );

  // Step 2: Build Provenance Object
  const hackStart = hackathon.hackathonStart || hackathon.createdAt;
  const provenance = {
    repoAgeDays: repoMetadata?.repoAgeDays || 0,
    commitCount: repoMetadata?.commitCount || 0,
    contributorCount: repoMetadata?.contributorCount || 0,
    commitSpanDays: repoMetadata?.commitSpanDays || 0,
    isFork: repoMetadata?.isFork || false,
    parentRepo: repoMetadata?.parentRepo || null,
    hasPreHackathonActivity: false,
    preHackathonCommits: 0,
    developmentTimeline: "minimal",
    provenanceConfidence: "medium",
  };

  if (repoMetadata && repoMetadata.recentCommits) {
    if (hackStart) {
      const startDate = new Date(hackStart);
      provenance.preHackathonCommits = repoMetadata.recentCommits.filter(
        (c) => c.date && new Date(c.date) < startDate
      ).length;
      provenance.hasPreHackathonActivity = provenance.preHackathonCommits > 0;
    }

    if (provenance.commitSpanDays <= 1) {
      provenance.developmentTimeline = "concentrated";
    } else if (provenance.commitSpanDays <= 7) {
      provenance.developmentTimeline = "short";
    } else {
      provenance.developmentTimeline = "distributed";
    }

    if (provenance.isFork) {
      provenance.provenanceConfidence = "low";
    } else if (provenance.repoAgeDays < 21 && provenance.commitCount > 2 && !provenance.hasPreHackathonActivity) {
      provenance.provenanceConfidence = "high";
    } else {
      provenance.provenanceConfidence = "medium";
    }
  }

  // Step 3: Cross-Team Local Similarity Comparison
  const otherSubmissions = await Submission.find({
    hackathon: hackathonId,
    team: { $ne: teamId },
    status: { $in: ["submitted", "advanced_to_judging", "originality_review"] },
  }).populate("team", "teamName teamNumber");

  const similarityMatches = [];
  let maxCodeSim = 0;
  let maxDocSim = 0;

  for (const otherSub of otherSubmissions) {
    // Description and Title comparison
    const descSim = similarityEngine.compareDocumentation(
      `${submission.title}\n${submission.description || ""}`,
      `${otherSub.title}\n${otherSub.description || ""}`
    );
    if (descSim > maxDocSim) maxDocSim = descSim;

    let matchedFiles = [];
    let filePairSim = 0;

    // Compare with other team's repo files if available
    if (repoFiles.length > 0 && otherSub.githubLink) {
      try {
        const otherParsed = repositoryProvider.parseGithubUrl(otherSub.githubLink);
        if (otherParsed) {
          const otherFiles = await repositoryProvider.fetchRepositorySourceFiles(
            otherParsed.owner,
            otherParsed.repo
          );
          if (otherFiles.length > 0) {
            const comp = similarityEngine.compareRepositorySources(repoFiles, otherFiles);
            filePairSim = comp.overallCodeSimilarity;
            matchedFiles = comp.matchedFiles;
            if (filePairSim > maxCodeSim) maxCodeSim = filePairSim;
          }
        }
      } catch {
        // Safe continuation on individual repo fetch errors
      }
    }

    const overallSim = Number(Math.max(descSim * 0.4, filePairSim * 0.6).toFixed(4));

    if (overallSim >= 0.25 || descSim >= 0.4) {
      similarityMatches.push({
        matchType: "cross_team",
        matchedTeamId: otherSub.team?._id || null,
        matchedTeamName: otherSub.team?.teamName || "Another Team",
        matchedSubmissionId: otherSub._id,
        matchedHackathonId: hackathonId,
        matchedHackathonTitle: hackathon.title,
        overallSimilarity: overallSim,
        matchedFiles: matchedFiles.map((f) => ({
          currentFile: f.currentFile,
          matchedFile: f.matchedFile,
          similarity: f.similarity,
        })),
        explanation: `${Math.round(overallSim * 100)}% structural and text similarity detected with Team "${otherSub.team?.teamName || "Unknown"}".`,
      });
    }
  }

  // Step 4: Upstream / External Parent Repository Analysis
  if (provenance.isFork && provenance.parentRepo) {
    similarityMatches.push({
      matchType: "external_source",
      matchedTeamName: `Upstream Parent: ${provenance.parentRepo}`,
      externalSourceUrl: `https://github.com/${provenance.parentRepo}`,
      overallSimilarity: 0.9,
      matchedFiles: [],
      explanation: `Repository was created as a direct fork of upstream public repository https://github.com/${provenance.parentRepo}.`,
    });
  }

  // Step 5: Multi-Signal Evaluation
  const evalResult = similarityEngine.evaluateOriginalitySignals({
    provenance,
    similarityMatches,
    docSimilarity: maxDocSim,
    codeSimilarity: maxCodeSim,
    structuralSimilarity: maxCodeSim * 0.8,
    hackathonStart: hackStart,
  });

  const maxSim = similarityMatches.length > 0
    ? Math.max(...similarityMatches.map((m) => m.overallSimilarity))
    : 0;

  const screeningTimeMs = Date.now() - startTime;
  const finalStatus = externalMatchingStatus === "external_matching_unavailable"
    ? "external_matching_unavailable"
    : "completed";

  // Step 6: Upsert OriginalityReport
  const report = await OriginalityReport.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    {
      $set: {
        submission: submission._id,
        analyzedCommit: repoMetadata?.latestCommitSha || "",
        status: finalStatus,
        riskLevel: evalResult.riskLevel,
        confidence: evalResult.confidence,
        originalityScore: evalResult.originalityScore,
        signalBreakdown: evalResult.signalBreakdown,
        provenance,
        findings: evalResult.findings,
        recommendations: evalResult.recommendations,
        repositoryMetadata: repoMetadata
          ? {
              owner: repoMetadata.owner,
              repo: repoMetadata.repo,
              defaultBranch: repoMetadata.defaultBranch,
              commitCount: repoMetadata.commitCount,
              contributorCount: repoMetadata.contributorCount,
              isFork: repoMetadata.isFork,
              parentRepo: repoMetadata.parentRepo,
              repoAgeDays: repoMetadata.repoAgeDays,
            }
          : undefined,
        similarityMatches,
        maxSimilarity: maxSim,
        summary: evalResult.summary,
        signals: evalResult.findings.map((f) => ({
          type: f.type,
          severity: f.severity,
          description: f.message,
        })),
        screenedAt: new Date(),
        screeningTimeMs,
      },
    },
    { upsert: true, new: true }
  );

  // Notify organizer & team members
  if (team.members && team.members.length > 0) {
    const memberIds = team.members.map((m) => m._id);
    await notifyMany(memberIds, {
      hackathon: hackathonId,
      type: "originality_screening_completed",
      title: "Originality Screening Completed",
      body: `Originality screening finished for your project "${submission.title}". Risk level: ${evalResult.riskLevel.toUpperCase()}.`,
    });
  }

  return report;
};

/**
 * Runs screening for all eligible active submissions in a hackathon.
 */
const screenAllSubmissions = async (hackathonId, actorUser = null) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (actorUser) {
    const actorId = String(actorUser._id || actorUser.id || actorUser);
    const isAdmin = actorUser.role === "admin";
    const isOwner = String(hackathon.organizer) === actorId;
    if (!isAdmin && !isOwner) {
      const err = new Error("Not authorized to run batch originality screening for this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  }

  const teams = await Team.find({ hackathon: hackathonId, status: "active" });
  const results = {
    total: teams.length,
    screened: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };

  for (const team of teams) {
    try {
      await screenSubmission(hackathonId, team._id);
      results.screened++;
    } catch (err) {
      if (err.statusCode === 400) {
        results.skipped++;
      } else {
        results.failed++;
        results.errors.push({
          teamId: team._id,
          teamName: team.teamName,
          error: err.message,
        });
      }
    }
  }

  return results;
};

/**
 * Runs an advisory originality pre-check for a student before submission.
 */
const runStudentPreCheck = async (hackathonId, studentId, data = {}) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  const team = await Team.findOne({ hackathon: hackathonId, members: studentId });
  let existingSub = null;
  if (team) {
    existingSub = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  }

  const githubLink = (data.githubLink || existingSub?.githubLink || "").trim();
  const title = (data.title || existingSub?.title || "Project Draft").trim();
  const description = (data.description || existingSub?.description || "").trim();

  if (!githubLink) {
    const err = new Error("Please provide a valid GitHub repository URL to run the originality pre-check.");
    err.statusCode = 400;
    throw err;
  }

  let repoMetadata = null;
  let repoFiles = [];
  let checkStatus = "completed";

  try {
    repoMetadata = await repositoryProvider.fetchRepositoryMetadata(githubLink);
    if (repoMetadata && repoMetadata.valid) {
      repoFiles = await repositoryProvider.fetchRepositorySourceFiles(
        repoMetadata.owner,
        repoMetadata.repo,
        repoMetadata.defaultBranch
      );
    }
  } catch (err) {
    if (err.code === "EXTERNAL_MATCHING_UNAVAILABLE" || err.statusCode === 429) {
      checkStatus = "external_matching_unavailable";
    } else if (err.statusCode === 404) {
      const error = new Error("GitHub repository not found or is private. Make sure the repository is public.");
      error.statusCode = 404;
      throw error;
    }
  }

  // Provenance analysis
  const hackStart = hackathon.hackathonStart || hackathon.createdAt;
  const provenance = {
    repoAgeDays: repoMetadata?.repoAgeDays || 0,
    commitCount: repoMetadata?.commitCount || 0,
    contributorCount: repoMetadata?.contributorCount || 0,
    commitSpanDays: repoMetadata?.commitSpanDays || 0,
    isFork: repoMetadata?.isFork || false,
    parentRepo: repoMetadata?.parentRepo || null,
    hasPreHackathonActivity: false,
    preHackathonCommits: 0,
    developmentTimeline: "minimal",
    provenanceConfidence: "medium",
  };

  if (repoMetadata && repoMetadata.recentCommits) {
    if (hackStart) {
      const startDate = new Date(hackStart);
      provenance.preHackathonCommits = repoMetadata.recentCommits.filter(
        (c) => c.date && new Date(c.date) < startDate
      ).length;
      provenance.hasPreHackathonActivity = provenance.preHackathonCommits > 0;
    }

    if (provenance.commitSpanDays <= 1) {
      provenance.developmentTimeline = "concentrated";
    } else if (provenance.commitSpanDays <= 7) {
      provenance.developmentTimeline = "short";
    } else {
      provenance.developmentTimeline = "distributed";
    }
  }

  // Cross-submission check against other hackathon projects
  const otherSubmissions = await Submission.find({
    hackathon: hackathonId,
    ...(team ? { team: { $ne: team._id } } : {}),
  }).limit(30);

  const similarityMatches = [];
  let maxDocSim = 0;
  let maxCodeSim = 0;

  for (const other of otherSubmissions) {
    const docSim = similarityEngine.compareDocumentation(
      `${title}\n${description}`,
      `${other.title}\n${other.description || ""}`
    );
    if (docSim > maxDocSim) maxDocSim = docSim;

    if (docSim > 0.35) {
      similarityMatches.push({
        matchType: "cross_team",
        matchedTeamName: "Existing Hackathon Submission",
        overallSimilarity: docSim,
        explanation: `${Math.round(docSim * 100)}% description text similarity detected with another hackathon submission.`,
      });
    }
  }

  // Evaluate multi-signal indicators
  const evalResult = similarityEngine.evaluateOriginalitySignals({
    provenance,
    similarityMatches,
    docSimilarity: maxDocSim,
    codeSimilarity: maxCodeSim,
    structuralSimilarity: maxCodeSim * 0.75,
    hackathonStart: hackStart,
  });

  // Save to OriginalityPreCheck historical log
  const preCheck = await OriginalityPreCheck.create({
    hackathon: hackathonId,
    student: studentId,
    team: team?._id || null,
    githubLink,
    analyzedCommit: repoMetadata?.latestCommitSha || "",
    status: checkStatus,
    riskLevel: evalResult.riskLevel,
    confidence: evalResult.confidence,
    originalityScore: evalResult.originalityScore,
    signalBreakdown: evalResult.signalBreakdown,
    signals: evalResult.findings.map((f) => ({
      type: f.type,
      severity: f.severity,
      description: f.message,
    })),
    findings: evalResult.findings,
    recommendations: evalResult.recommendations,
    repositoryMetadata: repoMetadata
      ? {
          owner: repoMetadata.owner,
          repo: repoMetadata.repo,
          defaultBranch: repoMetadata.defaultBranch,
          commitCount: repoMetadata.commitCount,
          contributorCount: repoMetadata.contributorCount,
          isFork: repoMetadata.isFork,
          parentRepo: repoMetadata.parentRepo,
          repoAgeDays: repoMetadata.repoAgeDays,
        }
      : undefined,
    summary: evalResult.summary,
  });

  // Dispatch real notification to student
  await notify({
    recipient: studentId,
    hackathon: hackathonId,
    type: "originality_screening_completed",
    title: "Originality Pre-Check Completed",
    body: `Your advisory pre-check is complete. Risk level: ${evalResult.riskLevel.toUpperCase()} (${evalResult.originalityScore}% originality score).`,
  });

  return preCheck;
};

/**
 * Gets student pre-check historical runs for a hackathon.
 */
const getStudentPreCheckHistory = async (hackathonId, studentId) => {
  return OriginalityPreCheck.find({
    hackathon: hackathonId,
    student: studentId,
  }).sort({ createdAt: -1 });
};

const assertOriginalityReadAccess = async (hackathonId, actorUser) => {
  if (!actorUser) return;
  const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  const actorId = String(actorUser._id || actorUser.id || actorUser);
  const isAdmin = actorUser.role === "admin";
  const isOwner = String(hackathon.organizer) === actorId;
  const isAssignedJudge =
    actorUser.role === "judge" &&
    (hackathon.assignedJudges || []).some((j) => String(j?._id || j) === actorId);
  if (!isAdmin && !isOwner && !isAssignedJudge) {
    const err = new Error("Not authorized to view originality reports for this hackathon.");
    err.statusCode = 403;
    throw err;
  }
};

/**
 * Retrieves a single team's originality report.
 */
const getOriginalityReport = async (hackathonId, teamId, actorUser = null) => {
  if (actorUser && actorUser.role !== "student") {
    await assertOriginalityReadAccess(hackathonId, actorUser);
  }
  return OriginalityReport.findOne({
    hackathon: hackathonId,
    team: teamId,
  })
    .populate("team", "teamName teamNumber members")
    .populate("submission", "title githubLink status submittedAt")
    .populate("similarityMatches.matchedTeamId", "teamName teamNumber")
    .populate("decidedBy", "name email");
};

/**
 * Retrieves all originality reports for an organizer dashboard.
 */
const getAllOriginalityReports = async (hackathonId, actorUser = null) => {
  await assertOriginalityReadAccess(hackathonId, actorUser);
  return OriginalityReport.find({ hackathon: hackathonId })
    .populate("team", "teamName teamNumber members")
    .populate("submission", "title githubLink status submittedAt")
    .sort({ riskLevel: -1, originalityScore: 1 });
};

/**
 * Updates an organizer's screening decision (Advance, Manual Review, Eliminate).
 */
const updateOrganizerDecision = async (hackathonId, teamId, decision, notes, userOrId) => {
  const actorId = typeof userOrId === "object" && userOrId !== null
    ? String(userOrId._id || userOrId.id || "")
    : String(userOrId || "");
  const actorRole = typeof userOrId === "object" && userOrId !== null ? userOrId.role : null;

  const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }
  if (actorRole !== "admin" && String(hackathon.organizer) !== actorId) {
    const err = new Error("Not authorized to update originality decisions for this hackathon.");
    err.statusCode = 403;
    throw err;
  }

  const validDecisions = [
    "pending",
    "cleared",
    "flagged",
    "under_investigation",
    "advance",
    "manual_review",
    "eliminate",
  ];
  if (!validDecisions.includes(decision)) {
    const err = new Error(`Invalid decision. Must be: ${validDecisions.join(", ")}`);
    err.statusCode = 400;
    throw err;
  }

  let mappedRisk;
  if (decision === "flagged" || decision === "under_investigation" || decision === "manual_review") {
    mappedRisk = "manual_review";
  } else if (decision === "cleared" || decision === "advance") {
    mappedRisk = "clear";
  } else if (decision === "eliminate") {
    mappedRisk = "high";
  }

  const decisionEntry = {
    decision,
    decidedBy: actorId,
    decidedAt: new Date(),
    notes: notes || "",
  };

  const updateFields = {
    organizerDecision: decision,
    organizerNotes: notes || "",
    decidedBy: actorId,
    decidedAt: new Date(),
    $push: { decisionHistory: decisionEntry },
  };
  if (mappedRisk) updateFields.riskLevel = mappedRisk;

  const report = await OriginalityReport.findOneAndUpdate(
    { hackathon: hackathonId, team: teamId },
    updateFields,
    { new: true }
  );

  const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).populate("members", "_id name email");
  if (!team) {
    const err = new Error("Team not found");
    err.statusCode = 404;
    throw err;
  }

  let notifType;
  let notifTitle;
  let notifBody;

  if (decision === "eliminate") {
    team.status = "eliminated";
    await team.save();

    await Submission.findOneAndUpdate(
      { hackathon: hackathonId, team: teamId },
      {
        $set: {
          status: "eliminated",
          eliminationReason: notes || "Originality / provenance screening concern",
          organizerDecision: "eliminate",
        },
      }
    );

    notifType = "elimination";
    notifTitle = "Submission Status Update";
    notifBody =
      "Your submission was not advanced to the judging round following the hackathon's originality/provenance screening process.";
  } else if (decision === "advance") {
    team.status = "active";
    await team.save();

    await Submission.findOneAndUpdate(
      { hackathon: hackathonId, team: teamId },
      {
        $set: {
          status: "advanced_to_judging",
          organizerDecision: "advance",
        },
      }
    );

    notifType = "advancement";
    notifTitle = "Congratulations! Your project has advanced!";
    notifBody =
      "Your submission has passed initial screening and has advanced to the judging round.";
  } else if (decision === "manual_review" || decision === "under_investigation") {
    await Submission.findOneAndUpdate(
      { hackathon: hackathonId, team: teamId },
      {
        $set: {
          status: "originality_review",
          organizerDecision: "manual_review",
        },
      }
    );

    notifType = "submission_flagged";
    notifTitle = "Submission Under Review";
    notifBody =
      "Your submission has been flagged for manual organizer review. Please check your project documentation.";
  }

  if (notifType && team.members && team.members.length > 0) {
    const memberIds = team.members.map((m) => m._id);
    await notifyMany(memberIds, {
      hackathon: hackathonId,
      type: notifType,
      title: notifTitle,
      body: notifBody,
    });
  }

  return report;
};

module.exports = {
  screenSubmission,
  screenAllSubmissions,
  getOriginalityReport,
  getAllOriginalityReports,
  updateOrganizerDecision,
  runStudentPreCheck,
  getStudentPreCheckHistory,
};
