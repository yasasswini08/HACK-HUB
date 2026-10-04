# Student Hackathon Workspace

## 1. Product Concept & Overview

The **Student Hackathon Workspace** transforms the participant's post-registration journey into an immersive, persistent, single-hackathon operating environment within HackHub AI.

Previously, a registered student navigated between disconnected list views, generic dashboards, and multi-purpose detail screens. In the new model:
- When a student registers for a hackathon and navigates to it (from **My Hackathons**, **My Registrations**, or direct link `/student/hackathons/:hackathonId`), they enter a dedicated workspace scoped strictly to that hackathon.
- The interface feels like a complete product application inside HackHub AI, featuring its own top navbar with live server-synchronized deadline countdowns, an uncluttered 9-item left sidebar, and 9 deeply integrated sections.
- The workspace is **100% backend-driven**, **lifecycle-aware**, and **role-aware**. There is zero hardcoded mock data, zero fake scores, and zero invented deadlines.

---

## 2. Architecture & System Design

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                                 TOP NAVBAR PERSISTENT SHELL                             │
│  HackHub AI ✦ | AI for Bharat 2026       ⏱ Submission closes in 2d 14h 32m  [💬] [🔔] [👤]  │
├─────────────────────────┬──────────────────────────────────────────────────────────────┤
│      LEFT SIDEBAR       │                        MAIN WORKSPACE                        │
│                         │                                                              │
│  🏠 Overview            │  [ Overview / Timeline / Team / Problem / Base / ... ]       │
│  🗓 Timeline & Status   │                                                              │
│  👥 Team Details        │  Dynamic view scoped to activeSection and hackathonId        │
│  🎯 Problem Statement   │                                                              │
│  🚀 Hackathon Base      │  Real-time TanStack React Query synchronization              │
│  📚 Resources           │  Direct integration with MongoDB documents                   │
│  📢 Announcements       │                                                              │
│  ⚖️ Connect with Judges │                                                              │
│  🏆 Results             │                                                              │
└─────────────────────────┴──────────────────────────────────────────────────────────────┘
```

### Technology Stack
- **Frontend**: React 19, TypeScript, Vite, TanStack React Query v5, TailwindCSS / CSS Custom Variables (`var(--hackhub-orange)`, `var(--hackhub-ink)`, `var(--hackhub-cream)`), Lucide React.
- **Backend**: Node.js, Express 4, MongoDB Atlas (Mongoose), JWT authentication middleware.
- **Communications**: In-app Notification System, Conversation Threads (`type: "announcement"` and `type: "judge_team"`), Nodemailer SMTP Email Service.

---

## 3. Routes & Navigation

| Route | View / Component | Access Requirement |
|---|---|---|
| `/student/my-hackathons` | `MyRegistrationsPage` | Student role. Displays registered hackathons with "Open Hackathon →" button. |
| `/student/hackathons/:id` | `StudentHackathonRouter` | Dynamic dispatch: registered students open `StudentHackathonWorkspacePage`; unregistered view public preview. |
| `/student/hackathons/:id/:section` | `StudentHackathonWorkspacePage` | Deep-link to any of the 9 sections (`overview`, `timeline`, `team`, `problem`, `base`, `resources`, `announcements`, `judges`, `results`). |
| `/student/hackathons/:id/workspace` | `StudentHackathonWorkspacePage` | Explicit workspace entry. |
| `/student/hackathons/:id/register` | `RegistrationWizardPage` | Registration wizard for students not yet registered. |

---

## 4. Component Hierarchy

- **`StudentHackathonRouter.tsx`**: Route dispatcher checking student's registration status.
- **`StudentHackathonWorkspacePage.tsx`**: Master shell managing active tab state, URL syncing, and responsive drawers.
  - **`WorkspaceNavbar.tsx`**: Top persistent header displaying HackHub AI branding, hackathon title, live ticking deadline indicator (updating every 1 second), messages shortcut, notification bell, and user initials badge.
  - **`WorkspaceSidebar.tsx`**: Persistent 9-item left navigation with dynamic status badges (team readiness, announcements count, submission status, results live badge).
  - **`OverviewSection.tsx`**: Home dashboard with:
    - Hackathon summary banner and stage badge.
    - **YOUR NEXT ACTION** high-priority dynamic card derived from real state.
    - 4-column status overview (Team, Problem, Submission, AI Screening).
    - **Hackathon Journey**: Stepper of official lifecycle stages.
    - **Submission Readiness**: Live meter of verification items.
    - **Recent Activity**: Chronological stream of real platform events.
  - **`TimelineSection.tsx`**: Stage-by-stage lifecycle schedule with start dates, end dates, deadlines, statuses, and direct action CTAs.
  - **`TeamSection.tsx`**: Roster of members, team leader badge, skills, contact info, join code, and team collaboration history.
  - **`ProblemSection.tsx`**: Assigned problem title, organization, description, requirements, technical constraints, deliverables, criteria, resources, and attachments.
  - **`HackathonBaseSection.tsx`**: Project Command Center:
    - **A. Project Information**: Deliverable fields (title, description, tech stack, GitHub repo, live demo, slide deck, demo video).
    - **B. Submission Status**: Draft vs. Submitted locking mechanism.
    - **C. Originality**: Risk level, originality score %, commit signals, provenance age, advisory scan trigger.
    - **D. AI Technical Screening**: Criterion score breakdown, key strengths, concerns, and summary.
    - **E. Submission Readiness Checklist**: 10 live computed checks.
    - **F. Ask HackHub AI**: Authorized, context-aware student assistant with prompt pills.
    - **G. Evaluation Preview**: Real organizer-configured evaluation criteria and weightings.
  - **`ResourcesSection.tsx`**: Organizer-provided starter repos, datasets, documentation, templates, and problem attachments.
  - **`AnnouncementsSection.tsx`**: Scoped hackathon broadcasts with priority tags (Normal, Urgent, Critical) and timestamps.
  - **`JudgesSection.tsx`**: Assigned judges roster with expertise and "Ask a Question" controlled consultation dialog.
  - **`ResultsSection.tsx`**: Verified rankings, total scores, judge remarks, and verifiable completion certificates.

---

## 5. API Contracts

### 5.1 Workspace Aggregation Endpoint
- **URL**: `GET /api/student-workspace/:hackathonId`
- **Auth**: Bearer JWT (`verifyToken` + `requireRole(["student"])`)
- **Authorization**: Validates that student has an active `Registration` document with `status: "registered"`. Unregistered users receive `403 Forbidden`.
- **Response Structure**:
```json
{
  "hackathon": {
    "_id": "6ac28c4bb1a406cf745f457e",
    "title": "AI for Bharat 2026",
    "status": "ongoing",
    "lifecycleStage": "submission",
    "evaluationCriteria": [
      { "name": "Technical Implementation", "weight": 30 },
      { "name": "Innovation", "weight": 25 },
      { "name": "Impact", "weight": 25 },
      { "name": "UX / Presentation", "weight": 20 }
    ],
    "resources": []
  },
  "registration": { "_id": "...", "status": "registered", "registeredAt": "..." },
  "team": { "_id": "...", "teamName": "Codorithm", "leader": { ... }, "members": [ ... ] },
  "problem": { "_id": "...", "title": "Autonomous Rural Health Fleet", "description": "..." },
  "submission": { "_id": "...", "status": "draft", "projectTitle": "...", "githubLink": "..." },
  "originalityPreCheck": { "riskLevel": "low", "originalityScore": 94, "repositorySignals": [ ... ] },
  "originalityReport": { "riskLevel": "clear", "originalityScore": 92 },
  "aiScreening": { "status": "completed", "technicalScore": 88, "criteriaBreakdown": [ ... ] },
  "judges": [ { "_id": "...", "name": "Dr. Sarah Chen", "expertise": ["AI Systems"] } ],
  "results": { "published": false },
  "announcements": [ { "_id": "...", "title": "Submission Deadline Extended", "message": "..." } ],
  "deadline": {
    "currentStage": "submission",
    "stageName": "Project Submission",
    "deadline": "2026-10-12T18:29:00.000Z",
    "timeRemainingText": "closes in 2d 14h",
    "isUrgent": false,
    "isExpired": false,
    "isResultsPublishingSoon": false,
    "message": "Submission closes in 2d 14h"
  },
  "nextAction": {
    "id": "complete_submission",
    "title": "Complete Project Submission",
    "description": "Your team has formed and your problem is allocated. Finalize deliverables before deadline.",
    "actionText": "Open Hackathon Base",
    "actionSection": "base",
    "priority": "high",
    "completed": false
  },
  "readinessChecklist": {
    "completedCount": 8,
    "totalCount": 10,
    "isReady": false,
    "items": [ ... ]
  },
  "activityStream": [ ... ],
  "lifecycleStages": [ ... ]
}
```

### 5.2 Student Context-Aware Assistant Endpoint
- **URL**: `POST /api/student-workspace/:hackathonId/assistant`
- **Auth**: Bearer JWT (`verifyToken` + `requireRole(["student"])`)
- **Payload**:
```json
{
  "question": "What is our assigned problem and what is still incomplete?"
}
```
- **Response**:
```json
{
  "answer": "Your team (Codorithm) is assigned to 'Autonomous Rural Health Fleet'. Your deliverables currently have 8/10 readiness items complete. You still need to run an Originality Pre-Check and upload your Demo Video URL.",
  "confidence": "high",
  "sourceSections": ["Assigned Problem Statement", "Submission Deliverables", "Readiness Checklist"]
}
```

---

## 6. Dynamic Lifecycle & Deadline Logic

1. **Stage Ordering**:
   - `registration` → `team_formation` → `problem_allocation` → `submission` → `originality_screening` → `ai_technical_screening` → `judge_evaluation` → `results`.
2. **Current Stage Deadline**:
   - If stage is `registration`: uses `hackathon.registrationDeadline`.
   - If stage is `submission`: uses `hackathon.submissionDeadline`.
   - If stage is `judge_evaluation` or `ai_technical_screening`: inspects active `ReviewRound.endDate`.
   - If stage is `results`: checks if results are publishing soon.
3. **Live Ticking**:
   - The frontend `WorkspaceNavbar` receives the exact ISO timestamp from the server.
   - A local timer ticks every 1,000ms calculating `diff = target - Date.now()`.
   - If `diff <= 0`: displays `${stageName} closed` in red.
   - If `diff < 6 hours`: displays `⚠ ${stageName} closes in Xh Ym Zs` with warm amber warning pulse.
   - If `diff >= 6 hours`: displays `⏱ ${stageName} closes in Xd Yh Zm`.

---

## 7. Security, Authorization & Privacy Rules

- **Zero Client Trust**: All data is validated against the authenticated student user ID extracted from the verified JWT.
- **Registration Verification**: Students cannot fetch workspace data for hackathons they are not registered in. Returns `403 Forbidden`.
- **Submission Privacy**: A student can only view and update their own team's submission document.
- **Originality Isolation**: Originality pre-checks and reports are scoped strictly to the student's team ID.
- **Judge Notes & Moderation Protection**: Internal judge notes, private scores from in-progress judging rounds, and organizer moderation comments are filtered out of the API response before delivery.
- **Assistant Boundary**: The "Ask HackHub AI" assistant is provided only with sanitized, student-authorized documents and strictly instructed not to reveal private evaluation data.

---

## 8. Notification & Email System Integration

- **Dual Channel Policy**: High-priority lifecycle milestones trigger both an in-app notification (`models/Notification.js`) and an email dispatch (`services/emailService.js`).
- **Implemented Workspace Events**:
  - `sendAnnouncementEmail(recipientEmail, studentName, hackathonTitle, announcementTitle, announcementMessage, workspaceUrl)`
  - `sendSubmissionConfirmationEmail(recipientEmail, studentName, hackathonTitle, projectTitle, teamName, submittedAt, workspaceUrl)`
  - Registration confirmation, team formation confirmation, and result publication.
- **Action Links**: Email action buttons link directly to `/student/hackathons/:hackathonId/workspace` on the configured client frontend domain.

---

## 9. QA & Validation Scenarios

| Scenario | Condition | Verified Outcome |
|---|---|---|
| **Case 1: Fully Registered Student** | Student Yasasswini in Team Codorithm | Workspace loads all real data; dynamic deadline displays countdown; readiness meter reflects live status. |
| **Case 2: Registered without Team** | Student registered individually | Team section shows empty state with "Form or Join Team" CTA; readiness checklist flags missing team. |
| **Case 3: Problem Pending Allocation** | No assigned problem statement | Problem section shows clear pending banner; "Start Submission" guides student to wait for allocation. |
| **Case 4: Project Draft Saving** | Student edits description & links | Saves to MongoDB via `POST /api/submissions/draft`; toast confirms draft persistence. |
| **Case 5: Pre-Check Scan** | Student triggers originality scan | Real repo signals, commit age, and fork status computed without page refresh. |
| **Case 6: AI Assistant Scoped Query** | Student asks "What is our problem?" | Accurate context-aware answer citing the team's assigned problem statement. |
| **Case 7: Unauthorized Student Access** | Student not registered for hackathon | `GET /api/student-workspace/:id` returns 403 Forbidden with "Please register first" modal. |
| **Case 8: Production Build** | `tsc -b && vite build` | Clean compilation with zero TypeScript errors. |

---

## 10. Known Limitations & Recommendations

1. **Email SMTP Daemon**: In local development environments without an active SMTP server configured in `.env`, email dispatches log an informative fallback warning without interrupting user workflows.
2. **Scheduled Cron Reminders**: Deadline reminder emails (e.g. 24 hours and 6 hours before submission deadline) require a background worker process (e.g. Agenda, Bull, or node-cron) attached to the database to trigger automatically without client presence.
