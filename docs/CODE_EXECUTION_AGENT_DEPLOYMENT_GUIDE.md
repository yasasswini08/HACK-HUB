# HackHub AI — Code Execution Agent Deployment & Operations Guide

## 1. Architecture Overview

The HackHub AI Code Execution Agent provides isolated, evidence-based code execution for hackathon submissions directly from the Judge Workspace (optimized for Round 2 — Prototype Development, and adaptable across all review rounds).

```
                                  +───────────────────────────+
                                  |     Judge Workspace       |
                                  |  (React 18 + TS + Vite)   |
                                  +─────────────┬─────────────+
                                                |
                                                | POST /api/judge/submissions/:id/executions
                                                v
                                  +───────────────────────────+
                                  |    Node.js Express API    |
                                  |  - Authenticate Judge     |
                                  |  - Verify Assignment      |
                                  |  - Concurrency Check      |
                                  |  - Persist ExecutionJob   |
                                  +─────────────┬─────────────+
                                                |
                                                | POST /execute (X-Execution-Secret)
                                                v
+─────────────────────────────────────────────────────────────────────────────────────────+
|                           Isolated Execution Worker (Port 5050)                         |
|  1. SSRF Validation  ──> Blocks localhost, private CIDRs (10/8, 172.16/12, 192.168/16)  |
|  2. Source Acquisition ──> Shallow Git clone (--depth 1) or safe ZIP extraction         |
|  3. Archive Security ──> Rejects directory traversal (Zip Slip), bombs, symlink escapes |
|  4. Env Sanitizer    ──> Strips host secrets, tokens, DB credentials                   |
|  5. Runtime Adapter  ──> NodeJsVite | NodeJsExpress | NextJs | Python | StaticHtml      |
|  6. Disposable Box   ──> Temporary workspace (/tmp/hackhub-sandboxes/job_*)            |
|  7. Real Test Run    ──> Captures exit code, total, passed, failed, skipped             |
|  8. App Boot Probe   ──> Binds ephemeral port, probes HTTP health (12s timeout)         |
|  9. Browser Evidence ──> Headless Chromium screenshot capture & console diagnostics     |
| 10. Process Kill     ──> Process group SIGTERM/SIGKILL tree termination                 |
+───────────────────────────────────────────────┬─────────────────────────────────────────+
                                                |
                                                | POST /complete webhook
                                                v
                                  +───────────────────────────+
                                  |    Node.js Express API    |
                                  +─────────────┬─────────────+
                                                |
                                                | POST /api/v1/code-execution/analyze
                                                v
                                  +───────────────────────────+
                                  | Python AI Service (8000)  |
                                  | - Multi-agent heuristics  |
                                  | - Criterion suggestions   |
                                  | - Advisory analysis only  |
                                  +───────────────────────────+
```

---

## 2. Implemented Services & Components

### 2.1 Backend Coordinator (`HackHub-AI-backend-comms/HackHub-AI`)
- **Model**: `models/ExecutionJob.js`
  - 17-state lifecycle machine (`QUEUED`, `PREPARING`, `CLONING_SOURCE`, `VALIDATING_SOURCE`, `DETECTING_RUNTIME`, `INSTALLING_DEPENDENCIES`, `BUILDING`, `RUNNING_TESTS`, `STARTING_APPLICATION`, `CAPTURING_EVIDENCE`, `ANALYZING_RESULTS`, `COMPLETED`, `PARTIAL_SUCCESS`, `FAILED`, `TIMED_OUT`, `CANCELLED`, `UNSUPPORTED`).
  - Strict compound indexing: `{ submission: 1, createdAt: -1 }`, `{ hackathon: 1, round: 1, team: 1 }`.
  - Captures objective evidence: compiler/build output, test framework results, application port and reachability, screenshots, and SHA-256 fingerprint.
- **Service**: `services/executionService.js`
  - Judge assignment validation (`verifyJudgeExecutionAccess`).
  - Duplicate execution prevention (concurrency gate).
  - Bounded paginated logs (up to 500 lines per page).
  - Cancellation via process tree signal dispatch.
  - Controlled retry with attempt tracking.
- **Controller & Routes**: `controllers/executionController.js`, `routes/executionRoutes.js`, `routes/internalExecutionRoutes.js`.

### 2.2 Isolated Execution Worker (`execution-worker/`)
- Independent microservice listening on port 5050.
- **Security Layer**:
  - `security/ssrfValidator.js`: Strict validation blocking `localhost`, `127.0.0.1`, `169.254.169.254` (cloud metadata), private CIDRs, and link-local ranges.
  - `security/archiveValidator.js`: Zip Slip prevention, max file count (2000), decompression bomb guard (250MB limit), depth limits.
  - `security/envSanitizer.js`: Complete environment stripping of `AWS_*`, `MONGODB_*`, `JWT_*`, `SECRET_*`, `KEY_*`, `TOKEN_*`, etc.
  - `security/processManager.js`: POSIX process group detachment, configurable command timeouts, buffer caps (2MB), and two-stage process-tree termination (`SIGTERM` -> `SIGKILL`).
- **Runtime Adapters**:
  - `NodeJsViteAdapter`: Vite + React/Vue, `npm ci`/`install`, `npm run build`, `npm test`, `vite preview --host 127.0.0.1`.
  - `NodeJsExpressAdapter`: Express/Fastify/Koa, entry point detection (`server.js`, `app.js`, `index.js`).
  - `NextJsAdapter`: Next.js applications, `next build`, `next start`.
  - `PythonAdapter`: FastAPI/Flask/scripts, `requirements.txt` resolution, `pytest -q`, `uvicorn`.
  - `StaticHtmlAdapter`: Zero-dependency static sites, built-in sandboxed HTTP server.

### 2.3 Python AI Evaluation Engine (`HackHub-AI-backend-comms/python-ai-service`)
- **Route**: `app/api/routes/code_execution.py` (`POST /api/v1/code-execution/analyze`).
- **Schemas**: `app/schemas/code_execution.py`.
- **Service**: `app/services/code_execution_analyzer.py`.
- **Advisory Guarantee**:
  - AI scores are recommendations; judges maintain absolute authority to enter or edit final scores.
  - Evidence-backed: Does not claim features exist if builds failed or tests were omitted.
  - Explicitly states `NO_TESTS_FOUND` when no tests exist.

### 2.4 Frontend Judge Workspace (`hackhub-ai-frontend-comms`)
- **Component**: `src/components/judge-workspace/ExecutionPanel.tsx`.
- **Tab**: Integrated into `JudgeScoringSection.tsx` under `"Run & Execution"`.
- **Quick Action**: "Run Project" button added to both `JudgeScoringSection` header and `JudgeSubmissionsSection` cards.
- **Live Terminal**: ANSI-safe, searchable, copyable, downloadable, auto-scrolling terminal log viewer.
- **Screenshot Viewer**: Full-size preview dialog for verified visual evidence.

---

## 3. Environment Variables Configuration

### 3.1 Node.js Backend (`HackHub-AI-backend-comms/HackHub-AI`)
| Variable | Description | Example / Production Value |
| :--- | :--- | :--- |
| `EXECUTION_WORKER_URL` | URL of the execution worker | `http://127.0.0.1:5050` (Local) / `https://hackhub-execution-worker.onrender.com` (Render) |
| `EXECUTION_WORKER_SECRET`| Shared secret for internal worker auth | A secure random string |
| `BACKEND_INTERNAL_URL` | Callback URL for worker progress updates | `http://127.0.0.1:5000/api/internal/executions` (Local) / `https://hack-hub-0ort.onrender.com/api/internal/executions` (Render) |
| `PYTHON_AI_SERVICE_URL`| Python FastAPI service URL | `http://127.0.0.1:8000` (Local) / `https://hackhub-python-ai-service.onrender.com` (Render) |

### 3.2 Execution Worker (`execution-worker/`)
| Variable | Description | Example / Production Value |
| :--- | :--- | :--- |
| `PORT` | Listening port | `5050` |
| `EXECUTION_WORKER_SECRET`| Shared secret matching the backend | A secure random string |
| `NODE_ENV` | Environment mode | `production` |

### 3.3 Python AI Service (`HackHub-AI-backend-comms/python-ai-service`)
| Variable | Description | Example / Production Value |
| :--- | :--- | :--- |
| `PORT` | Listening port | `8000` |
| `SERVICE_API_KEY` | Optional internal service key | Secure string or blank |
| `GEMINI_API_KEY` | Google Gemini API Key | Secret key |

---

## 4. Running the Complete System Locally

### Step 1: Start Execution Worker
```bash
cd execution-worker
npm install
node server.js
# Worker runs on http://127.0.0.1:5050
```

### Step 2: Start Python AI Evaluation Service
```bash
cd HackHub-AI-backend-comms/python-ai-service
source venv/bin/activate
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### Step 3: Start Node.js Express Backend
```bash
cd HackHub-AI-backend-comms/HackHub-AI
npm install
npm run dev
# Backend runs on http://localhost:5000
```

### Step 4: Start Frontend
```bash
cd hackhub-ai-frontend-comms
npm install
npm run dev
# Frontend runs on http://localhost:5173
```

---

## 5. Verification & Test Commands

### 1. Execution Worker Tests (SSRF, Archive, Env, Adapters, Sandbox)
```bash
node execution-worker/tests/index.test.js
```

### 2. Backend Unit & Access Control Tests
```bash
node HackHub-AI-backend-comms/HackHub-AI/tests/code_execution_agent.test.js
```

### 3. Python AI Code Execution Analyzer Tests
```bash
cd HackHub-AI-backend-comms/python-ai-service
source venv/bin/activate
pytest tests/test_code_execution_analyzer.py
```

### 4. Frontend Integration Tests & Production Build
```bash
node hackhub-ai-frontend-comms/tests/codeExecutionWorkspaceIntegration.test.mjs
cd hackhub-ai-frontend-comms && npm run build
```

---

## 6. Render Deployment (Blueprint Update)

The `render.yaml` infrastructure-as-code file has been updated with the 3-service deployment blueprint:
1. `hackhub-backend` (Node Express Web Service)
2. `hackhub-python-ai-service` (FastAPI Python Web Service)
3. `hackhub-execution-worker` (Isolated Execution Worker Web Service)

Automated service-to-service discovery binds `EXECUTION_WORKER_URL` and `EXECUTION_WORKER_SECRET` automatically during deployment on Render.
