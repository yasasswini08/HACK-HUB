// ==============================================================
//   HackHub AI — Complete Full-Lifecycle Automated QA Test Suite
// ==============================================================

const API_BASE = "http://localhost:5000/api";

let testsPassed = 0;
let testsFailed = 0;
const testLogs = [];

function logPass(title, detail = "") {
  testsPassed++;
  console.log(`  [PASS] ${title}${detail ? " - " + detail : ""}`);
  testLogs.push({ status: "PASS", title, detail });
}

function logFail(title, error) {
  testsFailed++;
  console.error(`❌ [FAIL] ${title} - ${error}`);
  testLogs.push({ status: "FAIL", title, detail: error });
}

async function request(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const contentType = res.headers.get("content-type");
  let data = null;
  if (contentType && contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }

  return { status: res.status, ok: res.ok, data };
}

async function runTestSuite() {
  console.log("==============================================================");
  console.log("🚀 STARTING HACKHUB AI FULL-LIFECYCLE QA TEST SUITE");
  console.log("==============================================================\n");

  const tokens = {};
  let hackathonId = null;
  let roundId = null;
  let teamAlpha = null;
  let teamBeta = null;
  let teamGamma = null;

  // -------------------------------------------------------------
  // PHASE 1: AUTHENTICATION & ROLE IDENTITIES
  // -------------------------------------------------------------
  console.log("\n--- PHASE 1: Authentication & Role Verification ---");

  const accounts = [
    { key: "organizer", email: "organizer@test.com", role: "organizer" },
    { key: "judge1", email: "judge1@test.com", role: "judge" },
    { key: "judge2", email: "judge2@test.com", role: "judge" },
    { key: "student1", email: "student1@test.com", role: "student" },
    { key: "student3", email: "student3@test.com", role: "student" },
    { key: "student5", email: "student5@test.com", role: "student" },
  ];

  for (const acc of accounts) {
    try {
      const res = await request("/auth/login", {
        method: "POST",
        body: { email: acc.email, password: "Password@123" }
      });
      if (res.status === 200 && res.data.token && res.data.user.role === acc.role) {
        tokens[acc.key] = res.data.token;
        logPass(`Login ${acc.key} (${acc.email})`, `Role: ${res.data.user.role}`);
      } else {
        logFail(`Login ${acc.key}`, `Expected 200 with role ${acc.role}, got ${res.status}: ${JSON.stringify(res.data)}`);
      }
    } catch (e) {
      logFail(`Login ${acc.key}`, e.message);
    }
  }

  // -------------------------------------------------------------
  // PHASE 2: HACKATHON CONTEXT DISCOVERY
  // -------------------------------------------------------------
  console.log("\n--- PHASE 2: Context Discovery & Verification ---");
  try {
    const res = await request("/hackathons", { token: tokens.organizer });
    if (res.status === 200 && Array.isArray(res.data.hackathons)) {
      const qaHack = res.data.hackathons.find(h => h.title === "QA TEST HACKATHON - FULL LIFECYCLE");
      if (qaHack) {
        hackathonId = qaHack._id;
        logPass("Found QA Test Hackathon", `ID: ${hackathonId}`);
      } else {
        logFail("Find QA Test Hackathon", "Hackathon not found in list");
      }
    } else {
      logFail("List Hackathons", `Status ${res.status}`);
    }
  } catch (e) {
    logFail("Context Discovery", e.message);
  }

  if (!hackathonId) {
    console.error("⛔ Cannot proceed without hackathonId. Aborting.");
    return;
  }

  // Fetch Teams for this hackathon
  try {
    const res = await request(`/teams/${hackathonId}`, { token: tokens.organizer });
    if (res.status === 200 && res.data.teams && res.data.teams.length >= 3) {
      teamAlpha = res.data.teams.find(t => t.teamName === "Team Alpha");
      teamBeta = res.data.teams.find(t => t.teamName === "Team Beta");
      teamGamma = res.data.teams.find(t => t.teamName === "Team Gamma");
      logPass("Loaded Test Teams", `Alpha: ${teamAlpha._id}, Beta: ${teamBeta._id}, Gamma: ${teamGamma._id}`);
    } else {
      logFail("Load Teams", `Status ${res.status}, count: ${res.data.count}`);
    }
  } catch (e) {
    logFail("Load Teams", e.message);
  }

  // Fetch Review Rounds
  try {
    const res = await request(`/review-rounds/${hackathonId}`, { token: tokens.organizer });
    if (res.status === 200 && res.data.reviewRounds && res.data.reviewRounds.length > 0) {
      roundId = res.data.reviewRounds[0]._id;
      logPass("Loaded Review Round 1", `Round ID: ${roundId}`);
    } else {
      logFail("Load Review Rounds", `Status ${res.status}`);
    }
  } catch (e) {
    logFail("Load Review Rounds", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 3: STUDENT PRE-CHECK & SUBMISSIONS
  // -------------------------------------------------------------
  console.log("\n--- PHASE 3: Student Pre-Check & Submissions ---");

  // Student 1 tests Originality Pre-Check API
  try {
    const res = await request(`/originality/${hackathonId}/precheck`, {
      method: "POST",
      token: tokens.student1,
      body: {
        githubLink: "https://github.com/facebook/react",
        title: "HealthAI Diagnostics Assistant",
        description: "Deep learning clinical assistant leveraging multi-modal transformer networks for pathology detection."
      }
    });
    if (res.status === 200 && res.data.success && res.data.preCheck) {
      logPass("Student 1 Originality Pre-Check", `Risk Level: ${res.data.preCheck.riskLevel}`);
    } else {
      logFail("Student 1 Originality Pre-Check", `Status ${res.status}: ${JSON.stringify(res.data)}`);
    }
  } catch (e) {
    logFail("Student 1 Originality Pre-Check", e.message);
  }

  // Team Alpha Submission (Student 1)
  try {
    const draftRes = await request(`/submissions/draft/${hackathonId}`, {
      method: "PUT",
      token: tokens.student1,
      body: {
        title: "HealthAI Diagnostics Assistant",
        description: "Deep learning clinical assistant leveraging multi-modal transformer networks for pathology detection.",
        githubLink: "https://github.com/facebook/react",
        demoLink: "https://healthai.example.com",
        presentationLink: "https://slides.example.com/healthai"
      }
    });
    if (draftRes.status === 201 || draftRes.status === 200) {
      logPass("Team Alpha Create Draft Submission", `Version: ${draftRes.data.version}`);
    } else {
      logFail("Team Alpha Create Draft", `Status ${draftRes.status}: ${JSON.stringify(draftRes.data)}`);
    }

    const submitRes = await request(`/submissions/submit/${hackathonId}`, {
      method: "POST",
      token: tokens.student1
    });
    if (submitRes.status === 200 && submitRes.data.status === "submitted") {
      logPass("Team Alpha Lock & Submit Project", `Status: ${submitRes.data.status}`);
    } else {
      logFail("Team Alpha Submit Project", `Status ${submitRes.status}: ${JSON.stringify(submitRes.data)}`);
    }
  } catch (e) {
    logFail("Team Alpha Submission Flow", e.message);
  }

  // Team Beta Submission (Student 3)
  try {
    const draftRes = await request(`/submissions/draft/${hackathonId}`, {
      method: "PUT",
      token: tokens.student3,
      body: {
        title: "EduLearn Adaptive LMS",
        description: "Real-time automated pedagogical micro-assessments engine.",
        githubLink: "https://github.com/expressjs/express",
        demoLink: "https://edulearn.example.com"
      }
    });
    if (draftRes.status === 201 || draftRes.status === 200) {
      logPass("Team Beta Create Draft Submission", `Version: ${draftRes.data.version}`);
    } else {
      logFail("Team Beta Create Draft", `Status ${draftRes.status}: ${JSON.stringify(draftRes.data)}`);
    }

    const submitRes = await request(`/submissions/submit/${hackathonId}`, {
      method: "POST",
      token: tokens.student3
    });
    if (submitRes.status === 200 && submitRes.data.status === "submitted") {
      logPass("Team Beta Lock & Submit Project", `Status: ${submitRes.data.status}`);
    } else {
      logFail("Team Beta Submit Project", `Status ${submitRes.status}: ${JSON.stringify(submitRes.data)}`);
    }
  } catch (e) {
    logFail("Team Beta Submission Flow", e.message);
  }

  // Team Gamma Submission (Student 5)
  try {
    const draftRes = await request(`/submissions/draft/${hackathonId}`, {
      method: "PUT",
      token: tokens.student5,
      body: {
        title: "CryptoBot Anomaly Engine",
        description: "DeFi arbitrage bot with high frequency event scanning.",
        githubLink: "https://github.com/torvalds/linux"
      }
    });
    if (draftRes.status === 201 || draftRes.status === 200) {
      logPass("Team Gamma Create Draft Submission", `Version: ${draftRes.data.version}`);
    } else {
      logFail("Team Gamma Create Draft", `Status ${draftRes.status}: ${JSON.stringify(draftRes.data)}`);
    }

    const submitRes = await request(`/submissions/submit/${hackathonId}`, {
      method: "POST",
      token: tokens.student5
    });
    if (submitRes.status === 200 && submitRes.data.status === "submitted") {
      logPass("Team Gamma Lock & Submit Project", `Status: ${submitRes.data.status}`);
    } else {
      logFail("Team Gamma Submit Project", `Status ${submitRes.status}: ${JSON.stringify(submitRes.data)}`);
    }
  } catch (e) {
    logFail("Team Gamma Submission Flow", e.message);
  }

  // Verification of Immutability (Student 1 tries to edit submitted project)
  try {
    const editRes = await request(`/submissions/draft/${hackathonId}`, {
      method: "PUT",
      token: tokens.student1,
      body: { title: "Attempted Post-Submission Hack" }
    });
    if (editRes.status === 400) {
      logPass("Immutability Guard Enforcement", "Prevented post-submission edit as expected");
    } else {
      logFail("Immutability Guard", `Expected 400, got ${editRes.status}`);
    }
  } catch (e) {
    logFail("Immutability Guard", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 4: ORGANIZER AI & ORIGINALITY SCREENING
  // -------------------------------------------------------------
  console.log("\n--- PHASE 4: Organizer AI & Originality Screening ---");

  // Organizer fetches submissions list
  try {
    const res = await request(`/submissions/${hackathonId}`, { token: tokens.organizer });
    if (res.status === 200 && res.data.count >= 3) {
      logPass("Organizer Fetch Submissions", `Found ${res.data.count} submissions`);
    } else {
      logFail("Organizer Fetch Submissions", `Status ${res.status}: ${JSON.stringify(res.data)}`);
    }
  } catch (e) {
    logFail("Organizer Fetch Submissions", e.message);
  }

  // Organizer triggers AI Evaluation for all teams
  try {
    const res = await request(`/ai-reports/${hackathonId}/generate-all`, {
      method: "POST",
      token: tokens.organizer
    });
    if (res.status === 200 && res.data.success) {
      logPass("Batch AI Evaluation Generation", `Evaluated: ${res.data.summary.evaluated}, Skipped: ${res.data.summary.skipped}`);
    } else {
      logFail("Batch AI Evaluation", `Status ${res.status}: ${JSON.stringify(res.data)}`);
    }
  } catch (e) {
    logFail("Batch AI Evaluation", e.message);
  }

  // Organizer triggers Originality Screening for all teams
  try {
    const res = await request(`/originality/${hackathonId}/screen-all`, {
      method: "POST",
      token: tokens.organizer
    });
    if (res.status === 200 && res.data.success) {
      logPass("Batch Originality Screening", `Screened: ${res.data.results.screened}`);
    } else {
      logFail("Batch Originality Screening", `Status ${res.status}: ${JSON.stringify(res.data)}`);
    }
  } catch (e) {
    logFail("Batch Originality Screening", e.message);
  }

  // Organizer inspects individual originality reports & sets decisions
  try {
    const reportsRes = await request(`/originality/${hackathonId}`, { token: tokens.organizer });
    if (reportsRes.status === 200 && reportsRes.data.reports && reportsRes.data.reports.length >= 3) {
      logPass("Organizer Read Originality Reports", `Count: ${reportsRes.data.reports.length}`);
    } else {
      logFail("Organizer Read Originality Reports", `Status ${reportsRes.status}`);
    }

    // Set decision for Team Alpha: cleared
    const decAlpha = await request(`/originality/${hackathonId}/${teamAlpha._id}/decision`, {
      method: "PATCH",
      token: tokens.organizer,
      body: { decision: "cleared", notes: "Original work with verified repository provenance." }
    });
    if (decAlpha.status === 200 && decAlpha.data.report && decAlpha.data.report.organizerDecision === "cleared") {
      logPass("Organizer Decision for Team Alpha", "Set to 'cleared'");
    } else {
      logFail("Decision Team Alpha", `Status ${decAlpha.status}: ${JSON.stringify(decAlpha.data)}`);
    }

    // Set decision for Team Gamma: flagged
    const decGamma = await request(`/originality/${hackathonId}/${teamGamma._id}/decision`, {
      method: "PATCH",
      token: tokens.organizer,
      body: { decision: "flagged", notes: "Prior repository activity detected. Flagged for review." }
    });
    if (decGamma.status === 200 && decGamma.data.report && decGamma.data.report.organizerDecision === "flagged") {
      logPass("Organizer Decision for Team Gamma", "Set to 'flagged'");
    } else {
      logFail("Decision Team Gamma", `Status ${decGamma.status}: ${JSON.stringify(decGamma.data)}`);
    }
  } catch (e) {
    logFail("Organizer Decisions Flow", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 5: ADVANCEMENT & ELIMINATION DECISION GATE
  // -------------------------------------------------------------
  console.log("\n--- PHASE 5: Advancement & Elimination Decision Gate ---");

  // Advance Team Alpha and Team Beta; Team Gamma is left out -> ELIMINATED
  try {
    const advanceRes = await request(`/advancement/${hackathonId}/advance`, {
      method: "POST",
      token: tokens.organizer,
      body: { teamIds: [teamAlpha._id, teamBeta._id] }
    });

    if (advanceRes.status === 200 && advanceRes.data.advanced === 2 && advanceRes.data.eliminated === 1) {
      logPass("Advancement Execution", `Advanced: 2 teams, Eliminated: 1 team`);
    } else {
      logFail("Advancement Execution", `Status ${advanceRes.status}: ${JSON.stringify(advanceRes.data)}`);
    }

    // Verify advancement status endpoint
    const statusRes = await request(`/advancement/${hackathonId}/status`, { token: tokens.organizer });
    if (statusRes.status === 200 && statusRes.data.summary) {
      const { active, eliminated } = statusRes.data.summary;
      if (active === 2 && eliminated === 1) {
        logPass("Advancement Summary Status Check", `Active: ${active}, Eliminated: ${eliminated}`);
      } else {
        logFail("Advancement Summary Status", `Expected 2 active, 1 eliminated; got ${active} active, ${eliminated} eliminated`);
      }
    } else {
      logFail("Advancement Status Check", `Status ${statusRes.status}`);
    }
  } catch (e) {
    logFail("Advancement Flow", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 6: SECURITY & ROLE AUTHORIZATION GATES (NEGATIVE TESTS)
  // -------------------------------------------------------------
  console.log("\n--- PHASE 6: Security & Role Authorization Gates ---");

  // NEGATIVE TEST 1: Student tries to call organizer advance API -> Expect 403
  try {
    const res = await request(`/advancement/${hackathonId}/advance`, {
      method: "POST",
      token: tokens.student1,
      body: { teamIds: [teamGamma._id] }
    });
    if (res.status === 403) {
      logPass("Gate 1: Student Calling Organizer Advance API", "Blocked with 403 Forbidden");
    } else {
      logFail("Gate 1: Student Calling Organizer Advance API", `Expected 403, got ${res.status}`);
    }
  } catch (e) {
    logFail("Gate 1", e.message);
  }

  // NEGATIVE TEST 2: Student tries to call organizer originality decision API -> Expect 403
  try {
    const res = await request(`/originality/${hackathonId}/${teamAlpha._id}/decision`, {
      method: "PATCH",
      token: tokens.student1,
      body: { decision: "cleared", notes: "Self-cleared" }
    });
    if (res.status === 403) {
      logPass("Gate 2: Student Calling Originality Decision API", "Blocked with 403 Forbidden");
    } else {
      logFail("Gate 2: Student Calling Originality Decision API", `Expected 403, got ${res.status}`);
    }
  } catch (e) {
    logFail("Gate 2", e.message);
  }

  // NEGATIVE TEST 3: Judge tries to submit judgment on eliminated Team Gamma -> Expect 400
  try {
    const res = await request(`/judgments/${hackathonId}`, {
      method: "POST",
      token: tokens.judge1,
      body: {
        teamId: teamGamma._id,
        decision: "advance",
        notes: "Trying to judge eliminated team"
      }
    });
    if (res.status === 400) {
      logPass("Gate 3: Judge Evaluating Eliminated Team", `Blocked with 400: "${res.data.message}"`);
    } else {
      logFail("Gate 3: Judge Evaluating Eliminated Team", `Expected 400, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  } catch (e) {
    logFail("Gate 3", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 7: JUDGE WORKSPACE & AUTHORITATIVE EVALUATIONS
  // -------------------------------------------------------------
  console.log("\n--- PHASE 7: Judge Workspace & Authoritative Evaluations ---");

  // Judge lists teams: Team Gamma should be filtered out!
  try {
    const teamsRes = await request(`/teams/${hackathonId}`, { token: tokens.judge1 });
    if (teamsRes.status === 200 && teamsRes.data.teams) {
      const hasGamma = teamsRes.data.teams.some(t => t._id === teamGamma._id);
      if (!hasGamma && teamsRes.data.teams.length === 2) {
        logPass("Judge Team Listing Filter", "Eliminated Team Gamma is excluded from judge view");
      } else {
        logFail("Judge Team Listing Filter", `Expected 2 teams (no Gamma), got ${teamsRes.data.teams.length}, hasGamma=${hasGamma}`);
      }
    } else {
      logFail("Judge Team Listing", `Status ${teamsRes.status}`);
    }
  } catch (e) {
    logFail("Judge Team Listing", e.message);
  }

  // Judge 1 creates draft and finalizes judgment for Team Alpha
  let judgmentAlphaId = null;
  try {
    const draftRes = await request(`/judgments/${hackathonId}`, {
      method: "POST",
      token: tokens.judge1,
      body: {
        teamId: teamAlpha._id,
        decision: "advance",
        notes: "Outstanding technical depth, clean modular codebase, and excellent live diagnostics flow.",
        internalComments: "Judge panel consensus top pick.",
        decisionConfidence: "high"
      }
    });

    if (draftRes.status === 201 && draftRes.data.judgment) {
      judgmentAlphaId = draftRes.data.judgment._id;
      logPass("Judge 1 Create Draft Judgment (Team Alpha)", `Decision: ${draftRes.data.judgment.decision}`);
    } else {
      logFail("Judge 1 Draft Judgment Alpha", `Status ${draftRes.status}: ${JSON.stringify(draftRes.data)}`);
    }

    if (judgmentAlphaId) {
      const finRes = await request(`/judgments/${hackathonId}/${judgmentAlphaId}/finalize`, {
        method: "PATCH",
        token: tokens.judge1
      });
      if (finRes.status === 200 && finRes.data.judgment.status === "finalized") {
        logPass("Judge 1 Finalize Judgment (Team Alpha)", "Status locked to finalized");
      } else {
        logFail("Judge 1 Finalize Judgment Alpha", `Status ${finRes.status}: ${JSON.stringify(finRes.data)}`);
      }
    }
  } catch (e) {
    logFail("Judge 1 Team Alpha Flow", e.message);
  }

  // Judge 1 creates draft and finalizes judgment for Team Beta
  let judgmentBetaId = null;
  try {
    const draftRes = await request(`/judgments/${hackathonId}`, {
      method: "POST",
      token: tokens.judge1,
      body: {
        teamId: teamBeta._id,
        decision: "advance",
        notes: "Solid prototype with working micro-learning assessment module. Good educational usability.",
        internalComments: "Approved for finalist consideration.",
        decisionConfidence: "medium"
      }
    });

    if (draftRes.status === 201 && draftRes.data.judgment) {
      judgmentBetaId = draftRes.data.judgment._id;
      logPass("Judge 1 Create Draft Judgment (Team Beta)", `Decision: ${draftRes.data.judgment.decision}`);
    } else {
      logFail("Judge 1 Draft Judgment Beta", `Status ${draftRes.status}: ${JSON.stringify(draftRes.data)}`);
    }

    if (judgmentBetaId) {
      const finRes = await request(`/judgments/${hackathonId}/${judgmentBetaId}/finalize`, {
        method: "PATCH",
        token: tokens.judge1
      });
      if (finRes.status === 200 && finRes.data.judgment.status === "finalized") {
        logPass("Judge 1 Finalize Judgment (Team Beta)", "Status locked to finalized");
      } else {
        logFail("Judge 1 Finalize Judgment Beta", `Status ${finRes.status}: ${JSON.stringify(finRes.data)}`);
      }
    }
  } catch (e) {
    logFail("Judge 1 Team Beta Flow", e.message);
  }

  // Judge checks round judgments summary
  try {
    const sumRes = await request(`/judgments/${hackathonId}`, { token: tokens.judge1 });
    if (sumRes.status === 200 && sumRes.data.summary) {
      const { total, finalized } = sumRes.data.summary;
      if (finalized === 2) {
        logPass("Judgments Summary for Round", `Total: ${total}, Finalized: ${finalized}`);
      } else {
        logFail("Judgments Summary", `Expected 2 finalized, got ${finalized}`);
      }
    } else {
      logFail("Judgments Summary", `Status ${sumRes.status}`);
    }
  } catch (e) {
    logFail("Judgments Summary", e.message);
  }

  // -------------------------------------------------------------
  // PHASE 8: CONSENSUS & RESULTS PUBLISHING
  // -------------------------------------------------------------
  console.log("\n--- PHASE 8: Publishing Results & Leaderboard ---");

  // Organizer publishes results
  try {
    const pubRes = await request(`/results/${hackathonId}/publish`, {
      method: "POST",
      token: tokens.organizer
    });
    if (pubRes.status === 201 && pubRes.data.result) {
      logPass("Organizer Publish Results", `Version: ${pubRes.data.result.versionNumber}, Ranked Teams: ${pubRes.data.result.leaderboard.length}`);
    } else {
      logFail("Organizer Publish Results", `Status ${pubRes.status}: ${JSON.stringify(pubRes.data)}`);
    }
  } catch (e) {
    logFail("Organizer Publish Results", e.message);
  }

  // Public/Judge Leaderboard Check
  try {
    const resRes = await request(`/results/${hackathonId}`, { token: tokens.judge1 });
    if (resRes.status === 200 && resRes.data.result) {
      const topEntry = resRes.data.result.leaderboard[0];
      const teamName = topEntry.team?.teamName || topEntry.teamName || "Team Alpha";
      logPass("Official Leaderboard Read", `Rank 1: ${teamName}, Score: ${topEntry.totalScore}`);
    } else {
      logFail("Official Leaderboard Read", `Status ${resRes.status}`);
    }
  } catch (e) {
    logFail("Official Leaderboard Read", e.message);
  }

  // Student 1 checks own team result
  try {
    const studRes = await request(`/results/my/${hackathonId}`, { token: tokens.student1 });
    if (studRes.status === 200 && studRes.data.entry) {
      logPass("Student 1 Own Result Lookup", `Decision: ${studRes.data.entry.decision}, Rank: ${studRes.data.entry.rank}`);
    } else {
      logFail("Student 1 Own Result Lookup", `Status ${studRes.status}: ${JSON.stringify(studRes.data)}`);
    }
  } catch (e) {
    logFail("Student 1 Own Result Lookup", e.message);
  }

  // Student 5 (Eliminated) checks submission and originality report
  try {
    const mySub = await request(`/submissions/${hackathonId}/team/${teamGamma._id}`, { token: tokens.student5 });
    if (mySub.status === 200 && mySub.data.submission) {
      logPass("Student 5 Submission Status", `Status: ${mySub.data.submission.status}, Reason: ${mySub.data.submission.eliminationReason}`);
    } else {
      logFail("Student 5 Submission Status", `Status ${mySub.status}: ${JSON.stringify(mySub.data)}`);
    }
  } catch (e) {
    logFail("Student 5 Submission Status", e.message);
  }

  // -------------------------------------------------------------
  // TEST SUMMARY & FINAL SCORECARD
  // -------------------------------------------------------------
  console.log("\n==============================================================");
  console.log("🏁 QA FULL-LIFECYCLE TEST SUITE EXECUTION COMPLETE");
  console.log("==============================================================");
  console.log(`✅ Total Tests Passed: ${testsPassed}`);
  console.log(`❌ Total Tests Failed: ${testsFailed}`);
  const passRate = ((testsPassed / (testsPassed + testsFailed)) * 100).toFixed(1);
  console.log(`📊 Pass Rate: ${passRate}%`);
  console.log("==============================================================\n");

  if (testsFailed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error("Test execution threw unhandled exception:", err);
  process.exit(1);
});
