import re
from typing import List, Dict, Any, Set
from app.utils.file_filters import should_process_file, detect_language
from app.utils.normalization import normalize_code

class ProjectAnalysisResult:
    def __init__(self):
        self.total_files: int = 0
        self.code_files_count: int = 0
        self.languages_detected: Set[str] = set()
        self.dependencies: Set[str] = set()
        self.has_tests: bool = False
        self.test_frameworks: List[str] = []
        self.has_api_routes: bool = False
        self.api_endpoints_found: List[str] = []
        self.has_models: bool = False
        self.has_responsive_styles: bool = False
        self.has_animations: bool = False
        self.has_database_schemas: bool = False
        self.has_auth_logic: bool = False
        self.observed_metrics: Dict[str, Any] = {}
        self.readme_claims: List[str] = []
        self.file_snippets: Dict[str, str] = {}

class ProjectAnalyzer:
    """
    Performs static AST/token/regex analysis on submission files without code execution.
    """
    
    def analyze_project(self, files: List[Dict[str, str]], readme_content: str = "") -> ProjectAnalysisResult:
        result = ProjectAnalysisResult()
        
        # 1. Analyze README claims if provided
        if readme_content:
            result.readme_claims = self._extract_readme_claims(readme_content)
            
        # 2. Iterate and statically parse files
        for f in files:
            path = f.get("path", "")
            content = f.get("content", "")
            size = len(content.encode("utf-8"))
            
            if not should_process_file(path, size):
                continue
                
            result.total_files += 1
            lang = detect_language(path)
            result.languages_detected.add(lang)
            
            # Store first 100 lines for evidence quoting
            lines = content.splitlines()
            result.file_snippets[path] = "\n".join(lines[:100])
            
            if lang in ["javascript", "typescript", "python", "go", "rust", "java", "css", "html"]:
                result.code_files_count += 1
                self._inspect_file_content(path, content, lang, result)
                
        return result

    def _extract_readme_claims(self, readme: str) -> List[str]:
        claims = []
        lines = readme.splitlines()
        for line in lines:
            line_str = line.strip()
            # Detect bullet points or headers asserting metrics or features
            if re.search(r"\b(\d+%\s*(accuracy|precision|recall|f1|speed|improvement)|jwt|oauth|rest\s*api|responsive|docker|deploy|microservice)\b", line_str, re.IGNORECASE):
                claims.append(line_str)
        return claims[:10]

    def _inspect_file_content(self, path: str, content: str, lang: str, result: ProjectAnalysisResult):
        path_lower = path.lower()
        
        # Check dependencies in manifests
        if path_lower.endswith("package.json"):
            for dep in ["react", "vue", "express", "fastapi", "framer-motion", "tailwind", "prisma", "mongoose", "jest", "vitest"]:
                if f'"{dep}"' in content:
                    result.dependencies.add(dep)
        elif path_lower.endswith("requirements.txt") or path_lower.endswith("pyproject.toml"):
            for dep in ["torch", "tensorflow", "sklearn", "fastapi", "flask", "django", "numpy", "pandas", "pytest"]:
                if re.search(rf"\b{dep}\b", content, re.IGNORECASE):
                    result.dependencies.add(dep)

        # Check Tests
        if "test" in path_lower or "spec" in path_lower:
            result.has_tests = True
            if "jest" in content or "describe(" in content:
                result.test_frameworks.append("jest/mocha")
            elif "def test_" in content or "pytest" in content:
                result.test_frameworks.append("pytest")

        # Check APIs & Routes
        if re.search(r"\b(app\.(get|post|put|delete|patch)|router\.(get|post|put|delete|patch)|@app\.(get|post|put|delete|patch)|@router\.(get|post))\b", content):
            result.has_api_routes = True
            matches = re.findall(r"['\"](/api/[a-zA-Z0-9_\-/]+)['\"]", content)
            result.api_endpoints_found.extend(matches[:5])

        # Check Database / Models
        if re.search(r"\b(mongoose\.model|new\s+Schema|BaseModel|models\.Model|db\.define|createTable)\b", content):
            result.has_database_schemas = True

        # Check Auth
        if re.search(r"\b(jwt\.verify|jwt\.sign|bcrypt|argon2|authenticate|Bearer|access_token)\b", content):
            result.has_auth_logic = True

        # Check Responsive CSS & Animations
        if lang in ["css", "javascript", "typescript"]:
            if "@media" in content or "flex-wrap" in content or "grid-template-columns" in content:
                result.has_responsive_styles = True
            if "keyframes" in content or "framer-motion" in content or "transition:" in content or "animation:" in content:
                result.has_animations = True

        # Check Model Evaluation / Accuracy Metrics
        if re.search(r"\b(accuracy_score|f1_score|precision_score|recall_score|confusion_matrix|roc_auc_score|mean_squared_error)\b", content):
            result.observed_metrics["eval_functions"] = True

project_analyzer = ProjectAnalyzer()
