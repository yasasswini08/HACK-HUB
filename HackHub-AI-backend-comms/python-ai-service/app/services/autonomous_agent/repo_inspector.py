import re
from typing import List, Dict, Any, Set, Optional

class RepoInspectionResult:
    def __init__(self):
        self.total_files: int = 0
        self.code_files_count: int = 0
        self.languages_detected: Set[str] = set()
        self.frameworks_detected: List[str] = []
        self.package_managers: Set[str] = set()
        self.lockfiles_found: List[str] = []
        self.entry_points: List[str] = []
        
        # Test detection
        self.test_files: List[str] = []
        self.test_frameworks: List[str] = []
        
        # Model & ML detection
        self.model_artifacts: List[str] = []
        self.model_loading_code: List[Dict[str, Any]] = []
        self.dataset_files: List[str] = []
        self.has_ml_libraries: bool = False
        
        # Quality & Integrity checks
        self.placeholders_found: List[Dict[str, Any]] = []
        self.hardcoded_mock_responses: List[Dict[str, Any]] = []
        self.todos_and_fixmes: List[Dict[str, Any]] = []
        
        # Architectural analysis
        self.api_endpoints_declared: List[str] = []
        self.frontend_api_calls: List[str] = []
        self.disconnected_endpoints: List[str] = []
        self.primary_data_flow_notes: List[str] = []
        
        # Extracted snippets for evidence citing
        self.file_snippets: Dict[str, str] = {}
        self.file_contents: Dict[str, str] = {}

class RepoInspector:
    """
    Autonomous Static Repository Inspector.
    Discovers architecture, dependencies, algorithms, models, test suites,
    and identifies placeholders, mock outputs, and disconnected components.
    """

    def inspect(self, files: List[Dict[str, str]], readme_content: str = "") -> RepoInspectionResult:
        result = RepoInspectionResult()
        
        manifest_files = {}
        for f in files:
            path = f.get("path", "")
            content = f.get("content", "")
            lower_path = path.lower()
            
            # Store content and snippet for evidence citing
            result.file_contents[path] = content
            lines = content.splitlines()
            result.file_snippets[path] = "\n".join(lines[:120])
            
            # 1. Package Managers & Lockfiles
            if lower_path.endswith("package.json"):
                result.package_managers.add("npm/yarn")
                manifest_files["package.json"] = content
                for fw in ["react", "vue", "angular", "next", "express", "fastify", "nest", "svelte"]:
                    if fw in content.lower() and fw not in result.frameworks_detected:
                        result.frameworks_detected.append(fw)
            elif lower_path.endswith("package-lock.json") or lower_path.endswith("yarn.lock") or lower_path.endswith("pnpm-lock.yaml"):
                result.lockfiles_found.append(path)
            elif lower_path.endswith("requirements.txt") or lower_path.endswith("pyproject.toml") or lower_path.endswith("pipfile"):
                result.package_managers.add("pip/poetry")
                manifest_files["requirements.txt"] = content
                for fw in ["fastapi", "flask", "django", "torch", "tensorflow", "keras", "transformers"]:
                    if fw in content.lower():
                        fw_name = "pytorch" if fw == "torch" else fw
                        if fw_name not in result.frameworks_detected:
                            result.frameworks_detected.append(fw_name)
            elif lower_path.endswith("poetry.lock") or lower_path.endswith("pipfile.lock"):
                result.lockfiles_found.append(path)
            elif lower_path.endswith("pom.xml"):
                result.package_managers.add("maven")
            elif lower_path.endswith("cargo.toml"):
                result.package_managers.add("cargo")
                
            # 2. Languages & Extensions
            ext = lower_path.split(".")[-1] if "." in lower_path else ""
            if ext in ["py"]: result.languages_detected.add("python")
            elif ext in ["js", "jsx"]: result.languages_detected.add("javascript")
            elif ext in ["ts", "tsx"]: result.languages_detected.add("typescript")
            elif ext in ["java"]: result.languages_detected.add("java")
            elif ext in ["go"]: result.languages_detected.add("go")
            elif ext in ["rs"]: result.languages_detected.add("rust")
            elif ext in ["html", "css"]: result.languages_detected.add("html/css")
            
            if ext in ["py", "js", "ts", "jsx", "tsx", "java", "go", "rs"]:
                result.code_files_count += 1
                
            # 3. Model Artifacts & Datasets
            if any(lower_path.endswith(m) for m in [".pt", ".pth", ".onnx", ".tflite", ".pkl", ".h5", ".bin", ".safetensors"]):
                result.model_artifacts.append(path)
            if any(lower_path.endswith(d) for d in [".csv", ".tsv", ".jsonl", ".parquet", ".npy", ".npz"]):
                if not any(ign in lower_path for ign in ["package", "tsconfig", "node_modules", "package-lock"]):
                    result.dataset_files.append(path)

            # 4. Entry Points
            if lower_path in ["server.js", "app.js", "index.js", "src/index.ts", "src/main.tsx", "main.py", "app.py", "run.py", "wsgi.py", "manage.py"]:
                result.entry_points.append(path)
                
            # 5. Tests
            if "test" in lower_path or "spec" in lower_path:
                result.test_files.append(path)
                if ext == "py":
                    if "pytest" in content or "def test_" in content:
                        if "pytest" not in result.test_frameworks: result.test_frameworks.append("pytest")
                    if "unittest.TestCase" in content:
                        if "unittest" not in result.test_frameworks: result.test_frameworks.append("unittest")
                elif ext in ["js", "ts", "jsx", "tsx"]:
                    if "describe(" in content or "it(" in content or "expect(" in content:
                        if "jest/vitest" not in result.test_frameworks: result.test_frameworks.append("jest/vitest")
                        
            # 6. Deep Content Inspection (Code Integrity & Placeholders)
            self._inspect_code_content(path, content, ext, result)
            
        result.total_files = len(files)
        
        # 7. Check for Disconnected Endpoints
        declared_set = set(result.api_endpoints_declared)
        for ep in declared_set:
            called = any(ep in c or ep.split("/")[-1] in c for c in result.frontend_api_calls)
            if not called and len(result.frontend_api_calls) > 0:
                result.disconnected_endpoints.append(ep)
                
        return result

    def _inspect_code_content(self, path: str, content: str, ext: str, result: RepoInspectionResult):
        lines = content.splitlines()
        
        # Detect ML imports
        if any(lib in content for lib in ["torch", "tensorflow", "keras", "sklearn", "transformers", "onnxruntime"]):
            result.has_ml_libraries = True
            
        # Detect frameworks from code imports
        for fw_pattern, fw_name in [
            (r"\b(from\s+fastapi|import\s+fastapi)\b", "fastapi"),
            (r"\b(from\s+flask|import\s+flask)\b", "flask"),
            (r"\b(from\s+django|import\s+django)\b", "django"),
            (r"\b(import\s+torch|from\s+torch)\b", "pytorch"),
            (r"\b(import\s+tensorflow|from\s+tensorflow)\b", "tensorflow"),
            (r"from\s+['\"]react['\"]|require\(['\"]react['\"]\)|import\s+React\b", "react"),
            (r"from\s+['\"]express['\"]|require\(['\"]express['\"]\)", "express"),
            (r"from\s+['\"]vue['\"]|require\(['\"]vue['\"]\)", "vue"),
            (r"from\s+['\"]next['\"]|require\(['\"]next['\"]\)", "next.js"),
        ]:
            if re.search(fw_pattern, content) and fw_name not in result.frameworks_detected:
                result.frameworks_detected.append(fw_name)

        # Model loading code detection
        for idx, line in enumerate(lines, 1):
            if re.search(r"\b(torch\.load|load_model|joblib\.load|pickle\.load|InferenceSession|from_pretrained)\b", line):
                result.model_loading_code.append({
                    "file": path,
                    "line": idx,
                    "snippet": line.strip()
                })

            # TODO / FIXME detection
            if re.search(r"\b(TODO|FIXME|HACK|XXX)\b\s*[:\-]?\s*(.*)", line, re.IGNORECASE):
                match = re.search(r"\b(TODO|FIXME|HACK|XXX)\b\s*[:\-]?\s*(.*)", line, re.IGNORECASE)
                result.todos_and_fixmes.append({
                    "file": path,
                    "line": idx,
                    "type": match.group(1).upper(),
                    "text": match.group(2)[:100].strip() or line.strip()
                })
                
            # Placeholder functions (e.g. NotImplementedError, pass with no body)
            if re.search(r"\braise\s+NotImplementedError\b", line):
                result.placeholders_found.append({
                    "file": path,
                    "line": idx,
                    "type": "NotImplementedError",
                    "text": line.strip()
                })
                
            # Hardcoded Mock / Fabricated-looking responses
            # e.g. return {"accuracy": 0.95, "status": "oil_detected", "vessels": [...]}
            if re.search(r"return\s*\{\s*['\"](accuracy|precision|detected|prediction|result)['\"]\s*:\s*(0\.\d+|true|false|\d+)", line, re.IGNORECASE):
                # Check if preceded or surrounded by real model inference
                context_window = "\n".join(lines[max(0, idx-6):min(len(lines), idx+4)])
                if not any(token in context_window for token in [".predict(", ".forward(", "model(", "session.run", "eval("]):
                    result.hardcoded_mock_responses.append({
                        "file": path,
                        "line": idx,
                        "snippet": line.strip(),
                        "reason": "Hardcoded dictionary returned without invoking inference or prediction pipeline"
                    })
                    
            if re.search(r"mock_?\w*\s*=\s*\[|\bfake_?\w*\s*=\s*\[", line, re.IGNORECASE):
                result.hardcoded_mock_responses.append({
                    "file": path,
                    "line": idx,
                    "snippet": line.strip()[:90],
                    "reason": "Static mock/fake data array assigned directly in logic path"
                })

            # API routes declaration
            api_decl_match = re.search(r"['\"](/api/[a-zA-Z0-9_\-/]+)['\"]", line)
            if api_decl_match:
                endpoint = api_decl_match.group(1)
                if any(kw in line for kw in ["get(", "post(", "put(", "delete(", "patch(", "@app", "@router", "router."]):
                    if endpoint not in result.api_endpoints_declared:
                        result.api_endpoints_declared.append(endpoint)
                elif any(kw in line for kw in ["fetch(", "axios.", "apiClient.", "useQuery"]):
                    if endpoint not in result.frontend_api_calls:
                        result.frontend_api_calls.append(endpoint)

repo_inspector = RepoInspector()
