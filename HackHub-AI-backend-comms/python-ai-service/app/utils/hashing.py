import hashlib
from typing import List, Set

def compute_jaccard_similarity(set_a: Set[str], set_b: Set[str]) -> float:
    """Computes exact Jaccard similarity between two token/shingle sets."""
    if not set_a and not set_b:
        return 0.0
    intersection = len(set_a.intersection(set_b))
    union = len(set_a.union(set_b))
    if union == 0:
        return 0.0
    return float(intersection) / float(union)

def hash_shingle(shingle: str) -> int:
    """Hashes a shingle to a 64-bit integer."""
    return int(hashlib.md5(shingle.encode("utf-8")).hexdigest()[:16], 16)

def compute_minhash_signature(shingles: List[str], num_hashes: int = 64) -> List[int]:
    """
    Computes a MinHash signature vector for fast pairwise similarity estimation.
    """
    if not shingles:
        return [0] * num_hashes
        
    hashed_shingles = [hash_shingle(s) for s in shingles]
    signature = []
    
    # Simple linear hash family: h_i(x) = (a*x + b) % M
    m = (1 << 61) - 1  # Mersenne prime
    for i in range(num_hashes):
        a = (i * 2654435761 + 1) % m
        b = (i * 805459861 + 13) % m
        min_val = min(((a * val + b) % m) for val in hashed_shingles)
        signature.append(min_val)
        
    return signature

def estimate_minhash_similarity(sig_a: List[int], sig_b: List[int]) -> float:
    """Estimates similarity between two MinHash signatures."""
    if not sig_a or not sig_b or len(sig_a) != len(sig_b):
        return 0.0
    matches = sum(1 for a, b in zip(sig_a, sig_b) if a == b)
    return float(matches) / float(len(sig_a))
