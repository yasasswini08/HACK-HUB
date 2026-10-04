import os
from typing import Set

IGNORED_DIRECTORIES: Set[str] = {
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".next",
    ".nuxt",
    "target",
    "vendor",
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
    ".vscode",
    ".cache",
}

IGNORED_EXTENSIONS: Set[str] = {
    ".lock",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".ico",
    ".pdf",
    ".zip",
    ".tar",
    ".gz",
    ".exe",
    ".dll",
    ".so",
    ".dylib",
    ".bin",
    ".pyc",
    ".min.js",
    ".min.css",
    ".map",
    ".woff",
    ".woff2",
    ".ttf",
}

MAX_FILE_SIZE_BYTES = 250_000  # 250 KB limit per file to avoid processing huge generated files

def should_process_file(file_path: str, size: int = 0) -> bool:
    """
    Decides whether a file should be analyzed for code evaluation or similarity.
    Filters out dependencies, build artifacts, binaries, and oversized files.
    """
    if not file_path:
        return False
        
    normalized = file_path.replace("\\", "/").lower()
    parts = normalized.split("/")
    
    # Check directory components
    for part in parts[:-1]:
        if part in IGNORED_DIRECTORIES:
            return False
            
    # Check extension
    _, ext = os.path.splitext(normalized)
    if ext in IGNORED_EXTENSIONS:
        return False
        
    # Check size
    if size > MAX_FILE_SIZE_BYTES:
        return False
        
    return True

def detect_language(file_path: str) -> str:
    _, ext = os.path.splitext(file_path.lower())
    mapping = {
        ".py": "python",
        ".js": "javascript",
        ".jsx": "javascript",
        ".ts": "typescript",
        ".tsx": "typescript",
        ".html": "html",
        ".css": "css",
        ".json": "json",
        ".md": "markdown",
        ".go": "go",
        ".rs": "rust",
        ".java": "java",
        ".cpp": "cpp",
        ".c": "c",
    }
    return mapping.get(ext, "text")
