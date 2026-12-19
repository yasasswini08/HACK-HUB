# =============================================
#      HackHub AI — Python AI Service Tests
# =============================================
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import settings

client = TestClient(app)
TEST_API_KEY = "test-service-api-key-ai-service"
AUTH_HEADERS = {"X-API-Key": TEST_API_KEY}


@pytest.fixture(autouse=True)
def configure_test_api_key(monkeypatch):
    monkeypatch.setattr(settings, "SERVICE_API_KEY", TEST_API_KEY)
    client.headers.update(AUTH_HEADERS)
    yield
    client.headers.pop("X-API-Key", None)

def test_health_check():
    """Verify service health endpoint"""
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert "version" in data

def test_problem_analysis():
    """Verify problem statement analysis and criteria extraction"""
    payload = {
        "title": "Autonomous Drone Surveillance",
        "problemStatement": "Build an edge AI system for drone video feed anomaly detection with low latency.",
        "domain": "Computer Vision",
        "hackathonType": "model"
    }
    response = client.post("/api/v1/problem/analyze", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "domain" in data
    assert len(data["suggestedCriteria"]) > 0
    # Criteria weights should sum reasonably close to 100
    total_weight = sum(c["weight"] for c in data["suggestedCriteria"])
    assert total_weight == 100

def test_criteria_validation():
    """Verify criteria validation endpoint"""
    payload = {
        "hackathonId": "h-test-01",
        "roundId": "r-test-01",
        "criteria": [
            {
                "key": "accuracy",
                "name": "Model Accuracy",
                "description": "F1 score on test set",
                "category": "accuracy",
                "weight": 50,
                "maxScore": 50,
                "passingScore": 30,
                "mandatory": True,
                "evidenceExpected": "Test evaluation logs"
            },
            {
                "key": "latency",
                "name": "Inference Latency",
                "description": "Sub-100ms inference time",
                "category": "performance",
                "weight": 50,
                "maxScore": 50,
                "passingScore": 30,
                "mandatory": False,
                "evidenceExpected": "Benchmark scripts"
            }
        ]
    }
    response = client.post("/api/v1/criteria/validate", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["isValid"] is True

def test_originality_analysis():
    """Verify code similarity and originality detection"""
    payload = {
        "hackathonId": "h-orig-01",
        "teamId": "t-orig-01",
        "submissionId": "s-orig-01",
        "files": [
            {"path": "detector.py", "content": "import cv2\ndef detect_objects(frame):\n    return []\n"},
            {"path": "train.py", "content": "import torch\ndef train_epoch(model, loader):\n    pass\n"}
        ],
        "corpusFiles": [
            {"path": "utils.py", "content": "def helper(): return True"}
        ]
    }
    response = client.post("/api/v1/originality/analyze", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "riskLevel" in data
    assert "maxSimilarityPercentage" in data
    assert data["riskLevel"] in ["LOW", "MEDIUM", "HIGH", "CRITICAL"]

def test_screening_evaluation():
    """Verify evidence-first static screening"""
    payload = {
        "hackathonId": "h-screen-01",
        "roundId": "r-screen-01",
        "teamId": "t-screen-01",
        "submission": {
            "title": "Drone Surveillance AI",
            "description": "Fast PyTorch anomaly detector with FastAPI telemetry endpoint.",
            "githubLink": "https://github.com/hackhub/drone-ai",
            "demoLink": "https://drone-ai-demo.vercel.app",
            "readmeContent": "# Drone AI Anomaly Detector\nReal-time surveillance platform.",
            "files": [
                {"path": "main.py", "content": "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/detect')\ndef d(): return {'status': 'ok'}\n"}
            ]
        },
        "criteria": [
            {
                "key": "code_quality",
                "name": "Code Architecture",
                "description": "Clean modular code with REST endpoints",
                "category": "technical",
                "weight": 50,
                "maxScore": 50,
                "passingScore": 25,
                "mandatory": True,
                "evidenceExpected": "REST routes and dependencies"
            },
            {
                "key": "functionality",
                "name": "Core Functionality",
                "description": "Working API and anomaly detection logic",
                "category": "functional",
                "weight": 50,
                "maxScore": 50,
                "passingScore": 25,
                "mandatory": False,
                "evidenceExpected": "Detection functions"
            }
        ],
        "validationMode": "evaluate_all"
    }
    response = client.post("/api/v1/screening/evaluate", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["status"] in ["PASSED", "FAILED", "MANUAL_REVIEW_REQUIRED"]
    assert "totalScore" in data
    assert "criteriaScores" in data
    assert len(data["criteriaScores"]) == 2

def test_ranking_engine():
    """Verify ranking and Top-N finalist recommendation"""
    payload = {
        "hackathonId": "h-rank-01",
        "roundId": "r-rank-01",
        "finalistCount": 2,
        "candidates": [
            {"teamId": "team-1", "teamName": "Alpha", "aiScore": 85, "judgeScore": 90, "consistency": 0.95, "riskScore": 0.05},
            {"teamId": "team-2", "teamName": "Beta", "aiScore": 75, "judgeScore": 80, "consistency": 0.85, "riskScore": 0.10},
            {"teamId": "team-3", "teamName": "Gamma", "aiScore": 60, "judgeScore": 65, "consistency": 0.75, "riskScore": 0.20}
        ]
    }
    response = client.post("/api/v1/ranking/rank", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert len(data["finalists"]) == 2
    assert len(data["nonFinalists"]) == 1
    assert data["finalists"][0]["rank"] == 1
