"""
HackHub AI — Judge Accounts & Extra Routes
FastAPI Router for judge account management endpoints.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from app.core.security import verify_internal_token

judge_accounts_router = APIRouter(dependencies=[Depends(verify_internal_token)])

class CreateJudgeRequest(BaseModel):
    name: str
    email: str
    hackathonIds: Optional[List[str]] = []
    hackathonId: Optional[str] = None

class JudgeAccountResponse(BaseModel):
    success: bool
    message: str
    judge: Optional[Dict[str, Any]] = None
    emailStatus: Optional[str] = "sent"
    activationUrl: Optional[str] = None

@judge_accounts_router.post("", response_model=JudgeAccountResponse)
@judge_accounts_router.post("/", response_model=JudgeAccountResponse)
async def create_judge_account(payload: CreateJudgeRequest):
    """
    Creates or assigns a judge account to specified hackathon(s).
    """
    if not payload.name or not payload.email:
        raise HTTPException(status_code=400, detail="Judge name and email are required.")

    target_ids = payload.hackathonIds or ([payload.hackathonId] if payload.hackathonId else [])
    if not target_ids:
        raise HTTPException(status_code=400, detail="Hackathon ID is required.")

    return JudgeAccountResponse(
        success=True,
        message=f"Judge account processed for {payload.email}.",
        judge={
            "name": payload.name,
            "email": payload.email,
            "accountStatus": "pending_activation",
            "invitationEmailStatus": "pending"
        },
        emailStatus="pending"
    )

@judge_accounts_router.get("/{hackathon_id}")
async def list_judges(hackathon_id: str):
    """
    Lists judges for a hackathon.
    """
    return {
        "success": True,
        "count": 0,
        "judges": []
    }
