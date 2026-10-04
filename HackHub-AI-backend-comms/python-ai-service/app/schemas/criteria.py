from pydantic import BaseModel, Field
from typing import List
from app.schemas.problem import SuggestedCriterion

class CriteriaApprovalRequest(BaseModel):
    hackathonId: str
    roundId: str
    criteria: List[SuggestedCriterion]

class CriteriaApprovalResponse(BaseModel):
    hackathonId: str
    roundId: str
    approvedCriteria: List[SuggestedCriterion]
    totalWeight: int
    mandatoryCount: int
    isValid: bool
    validationMessage: str
