from typing import List, Dict, Any, Tuple
from app.utils.file_filters import should_process_file
from app.utils.normalization import normalize_code, extract_tokens, generate_shingles
from app.utils.hashing import compute_jaccard_similarity, compute_minhash_signature, estimate_minhash_similarity
from app.schemas.originality import SimilarityMatch, OriginalityRiskLevel

class CodeSimilarityEngine:
    """
    Performs multi-scale token shingling and Jaccard / MinHash similarity detection across submissions.
    """
    
    def compare_submission_against_corpus(
        self,
        submission_files: List[Dict[str, str]],
        corpus_submissions: List[Dict[str, Any]]
    ) -> Tuple[List[SimilarityMatch], float, float]:
        """
        Compares candidate files against all other teams' files in the hackathon corpus.
        Returns: (matches, max_similarity, avg_similarity)
        """
        matches: List[SimilarityMatch] = []
        similarities: List[float] = []
        
        # Pre-process candidate files into shingles
        candidate_file_shingles: Dict[str, Tuple[List[str], set, List[int], str]] = {}
        for f in submission_files:
            path = f.get("path", "")
            content = f.get("content", "")
            if not should_process_file(path, len(content.encode("utf-8"))):
                continue
            tokens = extract_tokens(content)
            if len(tokens) < 15:  # skip trivial files
                continue
            shingles = generate_shingles(tokens, k=5)
            shingle_set = set(shingles)
            sig = compute_minhash_signature(shingles)
            candidate_file_shingles[path] = (shingles, shingle_set, sig, content)

        if not candidate_file_shingles or not corpus_submissions:
            return ([], 0.0, 0.0)

        # Compare against each submission in corpus
        for corpus_sub in corpus_submissions:
            corpus_team_id = corpus_sub.get("teamId", "other_team")
            corpus_team_name = corpus_sub.get("teamName", f"Team {corpus_team_id}")
            corpus_files = corpus_sub.get("files", [])
            
            for cf in corpus_files:
                cpath = cf.get("path", "")
                ccontent = cf.get("content", "")
                if not should_process_file(cpath, len(ccontent.encode("utf-8"))):
                    continue
                ctokens = extract_tokens(ccontent)
                if len(ctokens) < 15:
                    continue
                cshingles = generate_shingles(ctokens, k=5)
                cshingle_set = set(cshingles)
                csig = compute_minhash_signature(cshingles)
                
                # Compare with candidate files
                for cand_path, (cand_shingles, cand_set, cand_sig, cand_raw) in candidate_file_shingles.items():
                    # Fast MinHash screening filter (> 0.25)
                    est_sim = estimate_minhash_similarity(cand_sig, csig)
                    if est_sim < 0.25:
                        continue
                        
                    # Exact Jaccard computation on shingle sets
                    jaccard_sim = compute_jaccard_similarity(cand_set, cshingle_set) * 100.0
                    similarities.append(jaccard_sim)
                    
                    if jaccard_sim >= 35.0:
                        # Extract excerpt
                        sample_lines = cand_raw.splitlines()[:15]
                        excerpt = "\n".join(sample_lines)
                        
                        match = SimilarityMatch(
                            file=cand_path,
                            matchedSource=f"Submission by {corpus_team_name}",
                            matchedFile=cpath,
                            similarityScore=round(jaccard_sim, 1),
                            matchedTokens=len(cand_set.intersection(cshingle_set)),
                            totalTokens=len(cand_set.union(cshingle_set)),
                            evidenceExcerpt=excerpt[:350],
                            confidence=0.88,
                            provenanceNotes=f"Shingle overlap indicates structural code similarity with {cpath}"
                        )
                        matches.append(match)

        max_sim = max(similarities) if similarities else 0.0
        avg_sim = (sum(similarities) / len(similarities)) if similarities else 0.0
        
        # Sort matches by descending similarity score
        matches.sort(key=lambda m: m.similarityScore, reverse=True)
        return (matches[:10], round(max_sim, 1), round(avg_sim, 1))

code_similarity_engine = CodeSimilarityEngine()
