# HackHub AI — Round-Based AI-Assisted Evaluation System
## Comprehensive Architecture & Engineering Specification

---

### 1. Executive Summary & Core Principle

**HackHub AI** is an AI-assisted, round-based hackathon evaluation platform.
Its core design principle is:

> **"AI analyzes submissions against organizer-approved, problem-specific criteria, provides verifiable evidence and calibrated confidence, identifies risks and conflicting claims, reduces evaluation overhead, and recommends advancement — while organizers and judges retain absolute final authority."**

The platform answers the fundamental question: **"WHY?"**
- Why did this submission receive this score?
- Why did it fail?
- Why did it pass?
- Why was it recommended as a finalist?
- Why was another team not shortlisted?
- Why was manual review required?

Every answer is rooted in **independently verified backend static evidence**, zero fabricated scores, and immutable version audit trails.

---

### 2. System Architecture & Component Topology

```
+-----------------------------------------------------------------------------------+
|                            Vercel / React 18 Frontend                             |
|  - Student Portal: Live Round Countdown, Actionable Feedback, Resubmission History|
|  - Organizer Command Center: Timer Controls, Dynamic Criteria Approval, Top-N     |
|  - Judge Workspace: Assigned Teams, Evidence Rubric, Independent Evaluations      |
+-----------------------------------------------------------------------------------+
                                         │
                                   HTTPS / REST
                                         ▼
+-----------------------------------------------------------------------------------+
|                        Node.js / Express Backend (Port 5000)                      |
|  - Round Lifecycle Engine & Authoritative Deadlines (Upcoming/Active/Paused/Done) |
|  - Balanced Judge Assignment & Calibration Variance Detector (σ > 15 review flag) |
|  - Organizer Override Ledger (Preserves both AI Recommendation & Human Decision)  |
|  - Brevo HTTPS Transactional Email Engine (Zero SMTP Port 25/465/587 dependency)  |
+-----------------------------------------------------------------------------------+
                   │                                         │
       Mongoose / Native Driver                         HTTP / JSON (Internal)
                   ▼                                         ▼
+------------------------------------+   +------------------------------------------+
|       MongoDB Atlas Cluster        |   |       Python 3.12 FastAPI AI Service     |
|  - Hackathons & ReviewRounds       |   |  - Context-Aware Requirement Extractor   |
|  - Submissions & SubmissionVersions|   |  - Static Code AST & Structure Analyzer  |
|  - AIReports & Evidence Matrices   |   |  - 5-Gram Token MinHash/Jaccard Similarity|
|  - JudgeAssignments & Judgments    |   |  - Conflict & Provenance Risk Detector   |
|  - AuditLogs & RoundResults        |   |  - Top-N Finalists & Gap Analysis Engine |
+------------------------------------+   +------------------------------------------+
```

---

### 3. End-to-End Hackathon Lifecycle

1. **Hackathon Creation**:
   - Hackathon Type: `Full-stack Development`, `Frontend Development`, `Model Development`.
   - Delivery Mode: `Online`, `Offline`, `Hybrid`.
   - Evaluation Strategy: `Manual Review`, `AI-Assisted Evaluation`, `Hybrid / AI + Human`.
2. **Round Definition**:
   - Sequential rounds with independent `startAt`, `endAt`, `aiPolicy`, `humanReviewPolicy`, `validationMode`, and `resubmissionPolicy`.
3. **Problem Statement & Dynamic Criteria Generation**:
   - Problem Statement $\rightarrow$ Python AI extracts requirements (Functional, Technical, Accuracy, Constraints).
   - Python AI suggests weighted evaluation criteria.
   - Organizer reviews, edits, and explicitly **Approves** criteria (`criteriaApproved = true`).
4. **Round Activation**:
   - Organizer starts round $\rightarrow$ status moves to `active` $\rightarrow$ Server-authoritative timer begins counting down.
5. **Team Submissions & Version Archiving**:
   - Teams submit projects (`githubLink`, `demoLink`, `presentationLink`, `videoLink`).
   - Every resubmission snapshots previous state into `SubmissionVersion` (`v1`, `v2`, `v3`, `FINAL`).
6. **AI Static Screening & Evidence Verification**:
   - Multi-scale static AST and regex parser inspects code structure without execution.
   - Evidence classified into: `VERIFIED`, `OBSERVED`, `CLAIMED`, `NOT_FOUND`, `CONFLICTING`.
   - Validation mode: `FAIL_FAST` (halts upon first failed mandatory check) vs `EVALUATE_ALL`.
7. **Actionable Failure Feedback & Resubmission**:
   - Failed submissions immediately display: Failed Criterion, Why, Evidence, and How to fix.
   - Resubmission allowed up to `maxAttempts`.
8. **Top-N AI Recommended Finalists & Gap Analysis**:
   - Python ranking engine computes Top-N finalists (default: 10, configurable).
   - "Why wasn't this team shortlisted?" inspector calculates exact score gaps and criteria deficits.
9. **Offline Round & Balanced Judge Assignment**:
   - Submissions evenly partitioned across judges ($N$ teams per judge).
   - Judges independently score projects; scores never overwrite each other.
10. **Scoring Calibration & Organizer Overrides**:
    - System calculates standard deviation ($\sigma$) across judges. If $\sigma > 15$, signals variance review.
    - Organizer records final decision. If overriding AI, both AI recommendation and human decision are recorded with actor, timestamp, and reason.
11. **Result Publication**:
    - Final leaderboard and statistics published. Brevo transactional emails dispatched.

---

### 4. Evidence Classification Model

The system enforces an explicit 5-state evidence taxonomy:

| Evidence State | Definition | Example |
| :--- | :--- | :--- |
| **`VERIFIED`** | Direct, reproducible implementation found in source code, AST, or test scripts. | Express route `POST /api/vitals` found with payload validator in `/src/routes/vitals.ts`. |
| **`OBSERVED`** | Structural or file presence detected without full execution verification. | Configuration file `docker-compose.yml` or UI assets present in `/public`. |
| **`CLAIMED`** | Asserted in documentation or README without verifiable code proof. | README asserts "98.5% accuracy on test set", but no evaluation scripts exist. |
| **`NOT_FOUND`** | Required criterion or requirement completely absent from repository evidence. | Missing mandatory FHIR patient schema parser. |
| **`CONFLICTING`** | Contradiction detected between assertions and code findings. | High README claims combined with high plagiarism risk or empty commit history. |

---

### 5. Conflict Detection & Risk Governance

The Python Conflict Detector evaluates multi-signal risks:
- **`CLAIM_MISMATCH`**: README claims high metrics without reproducible evaluation evidence.
- **`HIGH_SCORE_ORIGINALITY_RISK`**: High technical score coupled with high plagiarism/shingle similarity.
- **`MANDATORY_CRITERION_MISSING`**: High aggregate score across optional criteria while failing a mandatory milestone.
- **`LOW_CONFIDENCE_FINALIST`**: High candidate rank with confidence score $< 0.70$.

Any flagged conflict triggers an automatic `MANUAL_REVIEW_REQUIRED` status, preventing uninspected advancement.

---

### 6. Originality & Plagiarism Analysis Architecture

- **Token Shingling & MinHash**:
  - Source code tokenized and normalized (removing comments, whitespace, and variable renames).
  - 5-gram token shingles mapped to MinHash signatures with exact Jaccard similarity metrics against repository corpus.
- **Exclusion Filters**:
  - Automatically ignores build artifacts, package managers, and binaries:
    `node_modules/`, `dist/`, `build/`, `.next/`, `vendor/`, `package-lock.json`, `.git/`, `.env`.
- **Git Provenance Anomaly Detection**:
  - Repository age, commit frequency, single-commit bulk uploads, and upstream fork relationships analyzed to detect provenance risks.

---

### 7. Database Models (MongoDB Mongoose)

- **`Hackathon`**: `hackathonType`, `deliveryMode`, `evaluationStrategy`, `numberOfRounds`, `status`, `assignedJudges`.
- **`ReviewRound`**: `roundNumber`, `title`, `purpose`, `status`, `startAt`, `endAt`, `aiPolicy`, `humanReviewPolicy`, `advancementPolicy`, `finalistCount`, `validationMode`, `resubmissionPolicy`, `criteriaApproved`, `evaluationCriteria`.
- **`Submission`**: `hackathon`, `team`, `title`, `githubLink`, `status`, `version`, `eliminationReason`, `organizerDecision`.
- **`SubmissionVersion`**: Immutable historical archive (`submission`, `version`, `githubLink`, `screeningResult`, `archivedAt`).
- **`AIReport`**: `totalScore`, `overallConfidence`, `validationModeUsed`, `failedCriterion`, `failureReason`, `howToFix`, `criterionScores`, `conflicts`.
- **`JudgeAssignment`**: `hackathon`, `round`, `judge`, `team`, `status`, `assignedAt`.
- **`Judgment`**: `decidedBy`, `decision`, `totalScore`, `notes`, `overridden`, `overrideReason`.
- **`AuditLog`**: `action`, `actor`, `hackathon`, `round`, `details`, `createdAt`.

---

### 8. Python AI FastAPI Service Endpoints

- `GET /health` — Service liveness and environment configuration check.
- `POST /api/v1/problem/analyze` — Requirement extraction & dynamic criteria suggestion.
- `POST /api/v1/criteria/validate` — Criteria schema & weight sum verification.
- `POST /api/v1/screening/evaluate` — Static AST code inspection & evidence grading (`FAIL_FAST` / `EVALUATE_ALL`).
- `POST /api/v1/originality/analyze` — 5-gram token shingle similarity & provenance risk scoring.
- `POST /api/v1/ranking/rank` — Top-N AI Recommended Finalists calculation.
- `POST /api/v1/ranking/why-not-finalist` — Authoritative gap analysis for non-finalist teams.

---

### 9. Verification & Quality Assurance

- **Python Unit & Integration Tests**: `pytest -v` passing with zero warnings.
- **End-to-End Golden Test**: `node scripts/goldenEvaluationTest.js` testing 30 teams, 3 judges, 3 rounds, fail-fast, resubmission, Top-N, judge balancing, calibration variance, and organizer overrides.
- **Frontend Type Safety**: React 18 TypeScript compilation passing with strict type boundaries.
