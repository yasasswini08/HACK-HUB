from enum import Enum
from pydantic import BaseModel, Field
from typing import Optional

class EvidenceType(str, Enum):
    CLAIMED = "CLAIMED"
    OBSERVED = "OBSERVED"
    VERIFIED = "VERIFIED"
    NOT_FOUND = "NOT_FOUND"
    CONFLICTING = "CONFLICTING"

    @classmethod
    def _missing_(cls, value):
        if isinstance(value, str):
            for member in cls:
                if member.value.lower() == value.lower():
                    return member
        return super()._missing_(value)

class EvidenceItem(BaseModel):
    file: Optional[str] = None
    line: Optional[int] = None
    commit: Optional[str] = None
    excerpt: str = Field(..., description="Evidence excerpt or documentation statement")
    evidenceType: EvidenceType = Field(default=EvidenceType.OBSERVED)
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)
    verificationNote: str = Field(default="", description="Detailed explanation of verification status")

    @classmethod
    def model_validate(cls, obj, **kwargs):
        if isinstance(obj, str):
            obj = {"excerpt": obj, "evidenceType": EvidenceType.OBSERVED}
        return super().model_validate(obj, **kwargs)

