from typing import List, Tuple
from app.schemas.originality import RepositoryMetadata

class ProvenanceAnalyzer:
    """
    Analyzes repository metadata, commit patterns, and provenance anomalies.
    """
    
    def analyze_provenance(self, meta: RepositoryMetadata) -> Tuple[bool, List[str]]:
        anomaly_flags: List[str] = []
        provenance_concern = False
        
        if not meta:
            return (False, [])
            
        # 1. Fork check
        if meta.isFork:
            provenance_concern = True
            parent_info = f" ({meta.forkParent})" if meta.forkParent else ""
            anomaly_flags.append(f"Repository is a public fork of an upstream repository{parent_info}")

        # 2. Bulk single commit check
        if meta.commitCount <= 1 or meta.hasSingleBulkCommit:
            anomaly_flags.append("Entire project committed in a single initial bulk commit without iterative development history")
            
        # 3. Author diversity / single anonymous author
        if meta.authorCount == 0:
            anomaly_flags.append("No authenticated commit author information recorded in repository")

        if len(anomaly_flags) >= 2 or meta.isFork:
            provenance_concern = True
            
        return (provenance_concern, anomaly_flags)

provenance_analyzer = ProvenanceAnalyzer()
