"""
HackHub AI — Multi-Agent Evaluation API Route
Exposes the new multi-agent evaluation endpoint while preserving the
existing autonomous_eval route for backward compatibility.
"""
from fastapi import APIRouter, HTTPException, Depends
from app.core.extraction_guard import (
    strip_binary_keys,
    take_submission_snapshot,
    validate_submission_payload_limits,
)
from app.schemas.multi_agent import (
    MultiAgentEvaluationRequest,
    ConsolidatedReport,
)
from app.services.agents.orchestrator import multi_agent_orchestrator
from app.core.security import verify_internal_token

router = APIRouter()


@router.post("/run", response_model=ConsolidatedReport, dependencies=[Depends(verify_internal_token)])
async def run_multi_agent_evaluation(request: MultiAgentEvaluationRequest):
    """
    Executes the multi-agent evaluation workflow:
      1. Shared Originality Engine
      2. Agent A: Problem Understanding
      3. Agent B: Model & Code Evaluation
      4. Agent C: UI & Prototype Evaluation
      5. Consolidated scoring and recommendations

    Returns a ConsolidatedReport with per-agent sections,
    shared originality findings, and aggregate scores.
    """
    validate_submission_payload_limits(request.submission)
    sub_snapshot = take_submission_snapshot(request.submission, strip_source=True)
    scoped_req = request.model_copy(update={"submission": sub_snapshot})
    try:
        report = await multi_agent_orchestrator.evaluate(scoped_req)
        return report
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Multi-agent evaluation failed: {str(e)}"
        )
    finally:
        strip_binary_keys(sub_snapshot)


@router.post("/verify-fixtures", dependencies=[Depends(verify_internal_token)])
async def verify_multi_agent_fixtures():
    """
    Runs controlled synthetic test fixtures through the multi-agent pipeline
    to verify behavior across different project types.
    """
    results = {}

    # Fixture 1: Full-stack working project
    fixture_1 = MultiAgentEvaluationRequest(
        hackathon_id="hack-test-ma-1",
        round_id="round-1",
        team_id="team-fullstack-01",
        hackathon_type="full_stack",
        delivery_mode="online",
        submission={
            "title": "Full-Stack Task Manager",
            "description": "Complete task management app with React frontend and Express backend. Features CRUD operations, authentication, and real-time updates.",
            "githubLink": "https://github.com/test/task-manager",
            "files": [
                {"path": "server/index.js", "content": "const express = require('express');\nconst app = express();\napp.use(express.json());\napp.get('/api/tasks', (req, res) => res.json({ tasks: [] }));\napp.listen(3000);"},
                {"path": "client/src/App.tsx", "content": "import React, { useState, useEffect } from 'react';\nimport { BrowserRouter, Route, Routes } from 'react-router-dom';\nexport default function App() {\n  const [tasks, setTasks] = useState([]);\n  useEffect(() => { fetch('/api/tasks').then(r => r.json()).then(d => setTasks(d.tasks)); }, []);\n  return <BrowserRouter><Routes><Route path='/' element={<div>Tasks: {tasks.length}</div>} /></Routes></BrowserRouter>;\n}"},
                {"path": "server/models/Task.js", "content": "const mongoose = require('mongoose');\nconst taskSchema = new mongoose.Schema({ title: String, completed: Boolean, createdAt: Date });\nmodule.exports = mongoose.model('Task', taskSchema);"},
                {"path": "tests/test_api.py", "content": "import unittest\nclass APITest(unittest.TestCase):\n    def test_health(self):\n        self.assertTrue(True)\n    def test_task_model(self):\n        self.assertEqual(1 + 1, 2)\n"},
                {"path": "package.json", "content": '{"name": "task-manager", "dependencies": {"express": "^4.18.0", "mongoose": "^8.0.0"}}'},
                {"path": "README.md", "content": "# Task Manager\nA full-stack task management application.\n## Features\n- Create, read, update, delete tasks\n- User authentication with JWT\n- Real-time updates via WebSocket\n## Tech Stack\nReact, Express, MongoDB, Socket.io"},
            ],
        },
        problem_statement={
            "title": "Build a Task Management System",
            "description": "Design and implement a full-stack task management application with user authentication, CRUD operations for tasks, and a responsive UI.",
            "domain": "general",
        },
        criteria=[
            {"key": "problem_alignment", "name": "Problem Alignment", "maxScore": 25},
            {"key": "technical_implementation", "name": "Technical Implementation", "maxScore": 30},
            {"key": "ui_ux", "name": "UI/UX Design", "maxScore": 20},
            {"key": "innovation", "name": "Innovation", "maxScore": 25},
        ],
    )

    report_1 = await multi_agent_orchestrator.evaluate(fixture_1)
    results["fullstack_project"] = {
        "total_score": report_1.total_score,
        "percentage": report_1.percentage,
        "recommendation": report_1.recommendation,
        "agents_completed": [
            a for a in report_1.applicable_agents
        ],
        "problem_alignment": report_1.problem_understanding.overall_alignment,
        "build_status": report_1.model_code.overall_build_status,
        "has_frontend": report_1.ui_prototype.has_frontend,
        "originality_risk": report_1.originality.risk_level,
        "key_strengths": report_1.key_strengths[:3],
        "critical_weaknesses": report_1.critical_weaknesses[:3],
    }

    # Fixture 2: Backend-only project with mock data
    fixture_2 = MultiAgentEvaluationRequest(
        hackathon_id="hack-test-ma-1",
        round_id="round-1",
        team_id="team-mock-02",
        hackathon_type="backend",
        delivery_mode="online",
        submission={
            "title": "AI Detection Service",
            "description": "Advanced AI-powered detection service with 99% accuracy.",
            "files": [
                {"path": "detection.py", "content": "def detect(image):\n    # Hardcoded mock output without actual model\n    return {'accuracy': 0.99, 'detected': True, 'area': 142.5}\n"},
                {"path": "README.md", "content": "# AI Detection\nUses deep learning for detection with 99% accuracy."},
            ],
        },
        problem_statement={
            "title": "Build an AI Detection System",
            "description": "Implement a machine learning detection system with real model inference.",
        },
        criteria=[
            {"key": "technical_implementation", "name": "Technical Implementation", "maxScore": 50},
            {"key": "accuracy", "name": "Model Accuracy", "maxScore": 50},
        ],
    )

    report_2 = await multi_agent_orchestrator.evaluate(fixture_2)
    results["mock_project"] = {
        "total_score": report_2.total_score,
        "recommendation": report_2.recommendation,
        "critical_weaknesses": report_2.critical_weaknesses,
        "unverified_claims": report_2.unverified_claims,
    }

    return {
        "success": True,
        "message": "Multi-agent evaluation fixtures executed successfully.",
        "results": results,
    }
