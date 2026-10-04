import re
from typing import List

# Regular expressions for stripping comments
SINGLE_LINE_COMMENT_PATTERN = re.compile(r"//.*?$|#.*?$", re.MULTILINE)
MULTI_LINE_COMMENT_PATTERN = re.compile(r"/\*.*?\*/|'''[\s\S]*?'''|\"\"\"[\s\S]*?\"\"\"", re.DOTALL)
WHITESPACE_PATTERN = re.compile(r"\s+")
IDENTIFIER_PATTERN = re.compile(r"[a-zA-Z_][a-zA-Z0-9_]*")

def strip_comments(code: str) -> str:
    """Removes single-line and multi-line comments from source code."""
    no_multiline = MULTI_LINE_COMMENT_PATTERN.sub(" ", code)
    no_comments = SINGLE_LINE_COMMENT_PATTERN.sub(" ", no_multiline)
    return no_comments

def normalize_code(code: str) -> str:
    """
    Normalizes code by stripping comments and standardizing whitespace.
    """
    clean = strip_comments(code)
    normalized = WHITESPACE_PATTERN.sub(" ", clean).strip()
    return normalized

def extract_tokens(code: str) -> List[str]:
    """
    Extracts lexical tokens (keywords, identifiers, numbers, operators) from normalized code.
    """
    clean = strip_comments(code)
    # Split into words and operators
    tokens = re.findall(r"[a-zA-Z_][a-zA-Z0-9_]*|\d+|[{}()\[\];,\.]|[+\-*/=<>!&|%^]+", clean)
    return tokens

def generate_shingles(tokens: List[str], k: int = 5) -> List[str]:
    """
    Generates k-gram shingles from a list of tokens.
    """
    if len(tokens) < k:
        return [" ".join(tokens)] if tokens else []
    return [" ".join(tokens[i:i+k]) for i in range(len(tokens) - k + 1)]
