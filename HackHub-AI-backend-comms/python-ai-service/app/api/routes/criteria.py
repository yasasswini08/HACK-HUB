from fastapi import APIRouter, Depends
from app.schemas.criteria import CriteriaApprovalRequest, CriteriaApprovalResponse
from app.core.security import verify_internal_token

router = APIRouter()

@router.post("/validate", response_model=CriteriaApprovalResponse, dependencies=[Depends(verify_internal_token)])
async def validate_criteria_approval(request: CriteriaApprovalRequest):
    """
    Validates organizer criteria configurations before persistence.
    Verifies weights, passing thresholds, and non-empty criteria.
    """
    criteria = request.criteria
    total_weight = sum(c.weight for c in criteria)
    mandatory_count = sum(1 for c in criteria if c.mandatory)
    
    is_valid = True
    messages = []
    
    if len(criteria) == 0:
        is_valid = False
        messages.append("At least one evaluation criterion is required.")
        
    for c in criteria:
        if c.passingScore > c.maxScore:
            is_valid = False
            messages.append(f"Criterion '{c.name}' has passingScore ({c.passingScore}) greater than maxScore ({c.maxScore}).")

    validation_msg = "; ".join(messages) if messages else "Criteria configuration is valid and ready for round activation."

    return CriteriaApprovalResponse(
        hackathonId=request.hackathonId,
        roundId=request.roundId,
        approvedCriteria=criteria,
        totalWeight=total_weight,
        mandatoryCount=mandatory_count,
        isValid=is_valid,
        validationMessage=validation_msg
    )
