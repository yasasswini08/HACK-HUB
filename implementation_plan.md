# HackHub Multi-Agent AI Evaluation System — Implementation Plan

## Architecture Audit Summary

### Existing Components Found
| Component | Path | Status |
|---|---|---|
| **Node.js Backend** | `HackHub-AI-backend-comms/HackHub-AI/` | Express + MongoDB, 23 routes, 23 controllers, 27 services |
| **Python AI Service** | `HackHub-AI-backend-comms/python-ai-service/` | FastAPI, orchestrator + 4 sub-agents |
| **Evaluation Agent** | `evaluation-agent/` | Standalone Python FastAPI with semantic evaluator |
| **Frontend** | `hackhub-ai-frontend-comms/` | Vite + React + TypeScript + TailwindCSS v4 |
| **AIReport Model** | `models/AIReport.js` | Already stores agent results with criterion scores |
| **Originality** | `services/originalityService.js` + `similarityEngine.js` | Multi-signal originality with pre-check |
| **Python Orchestrator** | `autonomous_agent/orchestrator.py` | Coordinates problem decomposer, repo inspector, sandbox, algo validator |
| **Sandbox Runner** | `autonomous_agent/sandbox_runner.py` | Real pytest execution in temp dirs |
| **Code Similarity** | `code_similarity.py` | Jaccard/MinHash shingle analysis |
| **Judge Dashboard** | `JudgeAIEvaluationSection.tsx` | 694-line component with 4 tabs |

### Key Findings
1. **Single orchestrator** — currently one monolithic agent, not 3 specialized agents
2. **No UI/Prototype Agent** — browser testing not implemented
3. **Originality engine** exists but not shared across all 3 agents
4. **Frontend has 4 tabs** (matrix, sandbox, model, findings) but missing originality details, live testing, problem understanding, and judge decision panel
5. **Domain routing** exists partially in `aiEvaluationService.js` (lines 513-520) but incomplete
6. **Delivery mode guards** exist in `verifyActiveReviewRound` (lines 249-266)

## Implementation Phases

### Phase 1: Specialized Agent Architecture (Python)
- Split orchestrator into 3 agents: ProblemUnderstandingAgent, ModelCodeAgent, UIPrototypeAgent
- Each produces its own structured report section
- Share originality findings across all agents

### Phase 2: Originality Engine Enhancement
- Add GitHub reference search capability
- Add cross-submission comparison
- Structure shared originality report with sources checked
- Integrate with all 3 agents

### Phase 3: Safe Execution Runner Enhancement
- Add Node.js/npm project support
- Add health-check and API testing
- Add browser testing stub (Playwright integration point)
- Enhanced sandbox security

### Phase 4: Backend API Enhancement
- Add new endpoints for per-agent reports, originality details, test runs
- Add judge review/decision endpoints
- Enforce delivery mode and domain routing

### Phase 5: Database Schema Updates
- Extend AIReport with per-agent sections
- Add EvaluationJob model for tracking
- Add JudgeReview sub-document

### Phase 6: Frontend Judge Dashboard
- Add Problem Understanding tab
- Add full Originality & Provenance section
- Add Live Testing section
- Add Judge Decision panel
- Add Consolidated Report view
- Real-time status updates

### Phase 7: Testing & Validation
- Backend API tests
- Agent unit tests
- Originality fixtures
- Frontend integration verification
