"""
HackHub AI — Shared Originality & Provenance Engine
Evidence-based originality investigation, not simplistic plagiarism percentage.

Uses multiple evidence sources:
  - Exact file hashing
  - Token-level similarity (Jaccard/MinHash)
  - Project structure and file-name comparison
  - README and documentation similarity
  - Git history analysis (when available)

Shared across all three agents.
"""
import time
import hashlib
import logging
from typing import List, Dict, Any, Tuple, Optional

from app.schemas.multi_agent import (
    OriginalityReport,
    SimilarityMatch,
    OriginalityStatus,
)
from app.services.code_similarity import code_similarity_engine
from app.utils.file_filters import should_process_file

logger = logging.getLogger(__name__)

# Files to exclude from originality checks
BOILERPLATE_PATTERNS = [
    "package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml",
    "tsconfig.json", "vite.config", "webpack.config", "babel.config",
    ".gitignore", ".eslintrc", ".prettierrc", ".editorconfig",
    "requirements.txt", "setup.py", "pyproject.toml", "Pipfile",
    "Dockerfile", "docker-compose", "Makefile",
    "LICENSE", "CHANGELOG", "CONTRIBUTING",
    "__init__.py", "conftest.py",
]

# Common framework scaffolding
SCAFFOLD_INDICATORS = [
    "create-react-app", "create-next-app", "create-vite",
    "django-admin startproject", "rails new",
    "npx create-", "vue create",
]


class OriginalityEngine:
    """
    Shared Originality & Provenance Engine.
    Runs once per immutable submission version and shares results
    with all three agents.
    """

    async def analyze(
        self,
        submission_files: List[Dict[str, str]],
        submission_metadata: Dict[str, Any],
        corpus_submissions: Optional[List[Dict[str, Any]]] = None,
        github_url: Optional[str] = None,
    ) -> OriginalityReport:
        t0 = time.time()
        report = OriginalityReport(
            status=OriginalityStatus.IN_PROGRESS,
            engine_version="1.0.0",
        )

        try:
            sources_checked = []
            all_matches: List[SimilarityMatch] = []

            # ── 1. Exact File Hashing ──
            file_hashes = self._compute_file_hashes(submission_files)
            report.methods_used.append("SHA-256 exact file hashing")

            # ── 2. Identify and Exclude Boilerplate ──
            boilerplate_files = self._identify_boilerplate(submission_files)
            report.boilerplate_exclusions = boilerplate_files

            # ── 2.5. Cross-Corpus Exact SHA-256 Duplicate Detection ──
            # This catches exact byte duplicates of short files (<15 tokens)
            # that token shingling would skip entirely.
            if corpus_submissions:
                corpus_hash_index: Dict[str, List[Tuple[str, str]]] = {}
                for corpus_sub in corpus_submissions:
                    corpus_team = corpus_sub.get("teamName", "Unknown Team")
                    for cf in corpus_sub.get("files", []):
                        c_path = cf.get("path", "")
                        c_content = cf.get("content", "")
                        if not c_content:
                            continue
                        # Skip known boilerplate in corpus too
                        c_path_lower = c_path.lower()
                        if any(bp.lower() in c_path_lower for bp in BOILERPLATE_PATTERNS):
                            continue
                        c_hash = hashlib.sha256(c_content.encode("utf-8")).hexdigest()
                        corpus_hash_index.setdefault(c_hash, []).append((c_path, corpus_team))

                for f in submission_files:
                    f_path = f.get("path", "")
                    f_content = f.get("content", "")
                    if not f_content or f_path in boilerplate_files:
                        continue
                    f_hash = hashlib.sha256(f_content.encode("utf-8")).hexdigest()
                    if f_hash in corpus_hash_index:
                        for matched_path, matched_team in corpus_hash_index[f_hash]:
                            all_matches.append(SimilarityMatch(
                                source_file=f_path,
                                matched_file=matched_path,
                                matched_source=f"Submission by {matched_team}",
                                similarity_score=100.0,
                                method="SHA-256 exact file duplicate",
                                is_boilerplate=False,
                                evidence_excerpt=f"Exact byte-identical copy: {f_path} ↔ {matched_path} (SHA-256: {f_hash[:16]}…)",
                            ))
                report.methods_used.append("SHA-256 exact cross-corpus duplicate detection")

            # Filter out boilerplate for similarity comparison
            filtered_files = [
                f for f in submission_files
                if f.get("path", "") not in boilerplate_files
                and should_process_file(f.get("path", ""), len(f.get("content", "").encode("utf-8")))
            ]

            # ── 3. Token-level Similarity (Jaccard/MinHash) ──
            if corpus_submissions:
                matches, max_sim, avg_sim = code_similarity_engine.compare_submission_against_corpus(
                    submission_files=filtered_files,
                    corpus_submissions=corpus_submissions,
                )

                for match in matches:
                    all_matches.append(SimilarityMatch(
                        source_file=match.file,
                        matched_file=match.matchedFile,
                        matched_source=match.matchedSource,
                        similarity_score=match.similarityScore,
                        method="AST Shingle Jaccard Similarity",
                        is_boilerplate=match.file in boilerplate_files,
                        evidence_excerpt=match.evidenceExcerpt[:200],
                    ))

                report.max_similarity_score = max_sim
                report.avg_similarity_score = avg_sim
                report.methods_used.append("AST Shingle N-Gram Jaccard/MinHash Similarity")

                sources_checked.append({
                    "type": "hackathon_corpus",
                    "name": "Active Hackathon Submissions",
                    "status": "completed",
                    "submissions_compared": str(len(corpus_submissions)),
                })
            else:
                sources_checked.append({
                    "type": "hackathon_corpus",
                    "name": "Active Hackathon Submissions",
                    "status": "no_corpus_available",
                })

            # ── 4. Project Structure Comparison ──
            if corpus_submissions:
                structure_matches = self._compare_project_structures(
                    submission_files, corpus_submissions
                )
                all_matches.extend(structure_matches)
                report.methods_used.append("Project structure and filename comparison")

            # ── 5. README/Documentation Similarity ──
            readme_content = self._extract_readme(submission_files)
            if readme_content and corpus_submissions:
                readme_matches = self._compare_documentation(
                    readme_content, submission_metadata, corpus_submissions
                )
                all_matches.extend(readme_matches)
                report.methods_used.append("Documentation text similarity")

            # ── 6. Detect Scaffold/Template Usage ──
            scaffold_info = self._detect_scaffold(submission_files)
            if scaffold_info:
                report.licensed_components.append(scaffold_info)

            # ── 7. Git History Analysis ──
            git_observations = self._analyze_git_indicators(submission_metadata)
            report.git_history_observations = git_observations

            # ── 7.5. External GitHub Reference Check ──
            if github_url:
                ext_result = await self._check_github_reference(
                    github_url, readme_content, filtered_files
                )
                if ext_result.get("checked"):
                    sources_checked.append({
                        "type": "github_api",
                        "name": f"GitHub repo: {github_url}",
                        "url": github_url,
                        "status": ext_result.get("status", "completed"),
                    })
                    report.methods_used.append("GitHub API repository metadata check")
                    if ext_result.get("matches"):
                        all_matches.extend(ext_result["matches"])
                    if ext_result.get("observations"):
                        report.git_history_observations.extend(ext_result["observations"])

            # ── 8. Substantive Modifications ──
            if all_matches:
                mods = self._identify_substantive_modifications(
                    submission_files, all_matches
                )
                report.substantive_modifications = mods

            # ── 9. Compile Results ──
            report.sources_checked = sources_checked
            report.matches = all_matches[:15]  # Limit to top 15

            # Risk assessment
            non_boilerplate_matches = [
                m for m in all_matches if not m.is_boilerplate
            ]
            max_non_bp_sim = max(
                (m.similarity_score for m in non_boilerplate_matches),
                default=0.0
            )

            if max_non_bp_sim >= 70.0:
                report.risk_level = "high"
                report.risk_explanation = (
                    f"High structural similarity ({max_non_bp_sim:.1f}%) detected with another "
                    "submission. This warrants investigation but does not automatically prove copying. "
                    "Teams solving similar problems may produce similar solutions."
                )
            elif max_non_bp_sim >= 40.0:
                report.risk_level = "medium"
                report.risk_explanation = (
                    f"Moderate similarity ({max_non_bp_sim:.1f}%) detected. "
                    "Some code overlap exists but may be due to common patterns or frameworks."
                )
            else:
                report.risk_level = "low"
                report.risk_explanation = (
                    "No significant similarity detected in checked sources. "
                    "Note: this does not guarantee originality — only that no match was found "
                    "in the checked corpus."
                )

            # Coverage description
            report.coverage_description = (
                f"Checked against {len(corpus_submissions or [])} submission(s) in the hackathon corpus. "
                f"Analyzed {len(filtered_files)} non-boilerplate files using {len(report.methods_used)} methods."
            )

            # Limitations
            report.limitations = [
                "Originality check is limited to the available hackathon submission corpus.",
                "External GitHub search is limited to the submitted repository URL (public API, rate-limited).",
                "Common frameworks and libraries are partially filtered but may cause false positives.",
                "Similarity alone does not prove plagiarism — human judgment is required.",
                "Git history can be rewritten and is not reliable proof of authorship timeline.",
            ]

            if not corpus_submissions:
                report.limitations.append(
                    "No comparison corpus was available — originality result is inconclusive."
                )
                report.status = OriginalityStatus.INCONCLUSIVE
            elif max_non_bp_sim >= 40.0:
                report.status = OriginalityStatus.POTENTIAL_SIMILARITY
            else:
                report.status = OriginalityStatus.COMPLETED_NO_MATCH

            report.missing_evidence = []
            if not github_url:
                report.missing_evidence.append("No GitHub URL provided — git history analysis limited")
            if not corpus_submissions:
                report.missing_evidence.append("No corpus submissions available for comparison")

            report.judge_questions = self._generate_judge_questions(
                all_matches, report.risk_level
            )

            report.checked_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        except Exception as e:
            logger.error(f"Originality engine error: {e}")
            report.status = OriginalityStatus.FAILED
            report.limitations.append(f"Engine error: {str(e)}")

        report.execution_time_ms = int((time.time() - t0) * 1000)
        return report

    def _compute_file_hashes(self, files: List[Dict]) -> Dict[str, str]:
        """Compute SHA-256 hashes for each file."""
        hashes = {}
        for f in files:
            content = f.get("content", "")
            path = f.get("path", "")
            if content:
                h = hashlib.sha256(content.encode("utf-8")).hexdigest()[:16]
                hashes[path] = h
        return hashes

    def _identify_boilerplate(self, files: List[Dict]) -> List[str]:
        """Identify files that are likely boilerplate."""
        boilerplate = []
        for f in files:
            path = f.get("path", "")
            path_lower = path.lower()
            if any(bp.lower() in path_lower for bp in BOILERPLATE_PATTERNS):
                boilerplate.append(path)
            # Lock files and generated files
            if path_lower.endswith(".lock") or path_lower.endswith(".min.js") or path_lower.endswith(".min.css"):
                boilerplate.append(path)
        return boilerplate

    def _compare_project_structures(
        self,
        submission_files: List[Dict],
        corpus_submissions: List[Dict[str, Any]],
    ) -> List[SimilarityMatch]:
        """Compare project directory structures."""
        matches = []
        sub_paths = set(f.get("path", "") for f in submission_files)

        for corpus_sub in corpus_submissions:
            corpus_team = corpus_sub.get("teamName", "Unknown Team")
            corpus_files = corpus_sub.get("files", [])
            corpus_paths = set(f.get("path", "") for f in corpus_files)

            if not corpus_paths:
                continue

            # Jaccard similarity of file paths
            intersection = sub_paths & corpus_paths
            union = sub_paths | corpus_paths

            if not union:
                continue

            path_similarity = (len(intersection) / len(union)) * 100.0

            if path_similarity >= 50.0 and len(intersection) >= 3:
                matches.append(SimilarityMatch(
                    source_file="project_structure",
                    matched_file="project_structure",
                    matched_source=f"Submission by {corpus_team}",
                    similarity_score=round(path_similarity, 1),
                    method="Project structure Jaccard similarity",
                    evidence_excerpt=f"Matching paths: {', '.join(list(intersection)[:5])}",
                ))

        return matches

    def _extract_readme(self, files: List[Dict]) -> str:
        """Extract README content."""
        for f in files:
            path = f.get("path", "").lower()
            if path in ("readme.md", "readme.txt", "readme", "readme.rst"):
                return f.get("content", "")
        return ""

    def _compare_documentation(
        self,
        readme: str,
        metadata: Dict[str, Any],
        corpus_submissions: List[Dict[str, Any]],
    ) -> List[SimilarityMatch]:
        """Compare README/documentation text while excluding official problem statement shingles."""
        from app.utils.normalization import extract_tokens, generate_shingles
        from app.utils.hashing import compute_jaccard_similarity

        # Extract shingles from official problem statement to exclude common track context
        problem_shingles = set()
        prob_obj = (metadata or {}).get("problemStatement") or (metadata or {}).get("problem_statement")
        if prob_obj:
            if isinstance(prob_obj, dict):
                prob_text = f"{prob_obj.get('title', '')} {prob_obj.get('description', '')}"
            else:
                prob_text = str(prob_obj)
            prob_tokens = extract_tokens(prob_text)
            if len(prob_tokens) >= 5:
                problem_shingles = set(generate_shingles(prob_tokens, k=5))

        matches = []
        if len(readme) < 100:
            return matches

        readme_tokens = extract_tokens(readme)
        if len(readme_tokens) < 20:
            return matches

        readme_shingles = set(generate_shingles(readme_tokens, k=5)) - problem_shingles
        if len(readme_shingles) < 10:
            return matches

        for corpus_sub in corpus_submissions:
            corpus_team = corpus_sub.get("teamName", "Unknown Team")
            corpus_files = corpus_sub.get("files", [])

            for cf in corpus_files:
                if cf.get("path", "").lower() in ("readme.md", "readme.txt", "readme"):
                    corpus_readme = cf.get("content", "")
                    if len(corpus_readme) < 100:
                        continue

                    corpus_tokens = extract_tokens(corpus_readme)
                    if len(corpus_tokens) < 20:
                        continue

                    corpus_shingles = set(generate_shingles(corpus_tokens, k=5)) - problem_shingles
                    if len(corpus_shingles) < 10:
                        continue

                    sim = compute_jaccard_similarity(readme_shingles, corpus_shingles) * 100.0

                    if sim >= 40.0:
                        evidence = corpus_readme[:200]
                        if problem_shingles:
                            evidence += " (Official problem text excluded)"
                        matches.append(SimilarityMatch(
                            source_file="README.md",
                            matched_file="README.md",
                            matched_source=f"Submission by {corpus_team}",
                            similarity_score=round(sim, 1),
                            method="Documentation text Jaccard similarity (excluding official problem context)",
                            evidence_excerpt=evidence,
                        ))

        return matches

    def _detect_scaffold(self, files: List[Dict]) -> Optional[str]:
        """Detect if the project uses a common scaffold/template."""
        combined = " ".join(f.get("content", "")[:500] for f in files[:10])
        for scaffold in SCAFFOLD_INDICATORS:
            if scaffold in combined:
                return f"Project appears to use '{scaffold}' template/scaffold"
        return None

    def _analyze_git_indicators(self, metadata: Dict[str, Any]) -> List[str]:
        """Analyze git history indicators from metadata."""
        observations = []
        commit_sha = metadata.get("commitSha", "")
        if commit_sha and commit_sha != "HEAD":
            observations.append(f"Target commit SHA: {commit_sha}")

        github_link = metadata.get("githubLink", "")
        if github_link:
            observations.append(f"Repository URL: {github_link}")
        else:
            observations.append("No GitHub URL provided — git history unavailable")

        return observations

    def _identify_substantive_modifications(
        self,
        files: List[Dict],
        matches: List[SimilarityMatch],
    ) -> List[str]:
        """Identify substantive modifications beyond superficial changes."""
        modifications = []

        # Count unique non-matched files
        matched_files = set(m.source_file for m in matches)
        all_files = set(f.get("path", "") for f in files)
        unique_files = all_files - matched_files

        if unique_files:
            modifications.append(
                f"{len(unique_files)} files appear to be unique to this submission"
            )

        # Check for custom code beyond matches
        total_lines = sum(
            len(f.get("content", "").splitlines())
            for f in files
            if f.get("path", "") in unique_files
        )
        if total_lines > 100:
            modifications.append(
                f"~{total_lines} lines of code in unique files suggest substantive development"
            )

        return modifications

    def _generate_judge_questions(
        self, matches: List[SimilarityMatch], risk_level: str
    ) -> List[str]:
        """Generate questions for judge follow-up."""
        questions = []
        if risk_level == "high":
            questions.append("What is the team's explanation for the high similarity?")
            questions.append("Are the matching files from a shared starter template?")
            questions.append("Can the team demonstrate independent development history?")
        elif risk_level == "medium":
            questions.append("Were any external code sources used as reference?")

        return questions


    async def _check_github_reference(
        self,
        github_url: str,
        submission_readme: str,
        submission_files: List[Dict],
    ) -> Dict[str, Any]:
        """
        Check the submitted GitHub repo using the public GitHub API.
        Extracts: repo metadata, creation date, fork status, contributor count,
        and compares the repo README against the submission README.
        Rate-limited to public API limits (60 req/hr unauthenticated).
        """
        import urllib.request
        import urllib.error
        import json
        import re

        result: Dict[str, Any] = {"checked": False, "status": "not_checked", "observations": [], "matches": []}

        # Parse owner/repo from URL
        match = re.search(r"github\.com/([^/]+)/([^/\s?#]+)", github_url)
        if not match:
            result["observations"] = [f"Could not parse GitHub owner/repo from URL: {github_url}"]
            return result

        owner = match.group(1)
        repo = match.group(2).rstrip(".git")
        api_url = f"https://api.github.com/repos/{owner}/{repo}"

        try:
            req = urllib.request.Request(
                api_url,
                headers={
                    "Accept": "application/vnd.github.v3+json",
                    "User-Agent": "HackHub-AI-Evaluator/1.0",
                },
            )
            response = urllib.request.urlopen(req, timeout=10)
            repo_data = json.loads(response.read().decode("utf-8"))
            result["checked"] = True
            result["status"] = "completed"

            # Extract metadata
            created_at = repo_data.get("created_at", "unknown")
            is_fork = repo_data.get("fork", False)
            forks_count = repo_data.get("forks_count", 0)
            stargazers = repo_data.get("stargazers_count", 0)
            description = repo_data.get("description", "")
            default_branch = repo_data.get("default_branch", "main")

            result["observations"].append(f"Repository created at: {created_at}")
            result["observations"].append(f"Fork: {is_fork}, Forks count: {forks_count}, Stars: {stargazers}")

            if is_fork:
                parent = repo_data.get("parent", {})
                parent_name = parent.get("full_name", "unknown")
                result["observations"].append(
                    f"⚠ Repository is a fork of {parent_name} — originality may be limited"
                )
                result["matches"].append(SimilarityMatch(
                    source_file="repository",
                    matched_file="repository",
                    matched_source=f"GitHub fork of {parent_name}",
                    matched_source_url=parent.get("html_url", ""),
                    similarity_score=80.0,
                    method="GitHub API fork detection",
                    evidence_excerpt=f"This repository is a fork of {parent_name}",
                ))

            # Fetch README from repo and compare with submission
            if submission_readme and len(submission_readme) > 100:
                try:
                    readme_url = f"https://api.github.com/repos/{owner}/{repo}/readme"
                    readme_req = urllib.request.Request(
                        readme_url,
                        headers={
                            "Accept": "application/vnd.github.v3.raw",
                            "User-Agent": "HackHub-AI-Evaluator/1.0",
                        },
                    )
                    readme_resp = urllib.request.urlopen(readme_req, timeout=10)
                    github_readme = readme_resp.read().decode("utf-8", errors="ignore")

                    if len(github_readme) > 100:
                        from app.utils.normalization import extract_tokens, generate_shingles
                        from app.utils.hashing import compute_jaccard_similarity

                        sub_tokens = extract_tokens(submission_readme)
                        gh_tokens = extract_tokens(github_readme)

                        if len(sub_tokens) >= 20 and len(gh_tokens) >= 20:
                            sub_shingles = set(generate_shingles(sub_tokens, k=5))
                            gh_shingles = set(generate_shingles(gh_tokens, k=5))
                            sim = compute_jaccard_similarity(sub_shingles, gh_shingles) * 100.0

                            if sim < 50.0:
                                result["observations"].append(
                                    f"Submission README differs from GitHub repo README ({sim:.1f}% similarity). "
                                    "The submission may have been updated or customized."
                                )
                except Exception as e:
                    result["observations"].append(f"Could not fetch GitHub README: {str(e)}")

        except urllib.error.HTTPError as e:
            result["checked"] = True
            result["status"] = f"http_error_{e.code}"
            if e.code == 404:
                result["observations"].append(
                    f"GitHub repository not found (404). URL may be private or incorrect: {github_url}"
                )
            elif e.code == 403:
                result["observations"].append(
                    "GitHub API rate limit reached (403). External check skipped."
                )
                result["status"] = "rate_limited"
            else:
                result["observations"].append(f"GitHub API returned HTTP {e.code}")
        except Exception as e:
            result["observations"].append(f"GitHub API check failed: {str(e)}")

        return result


originality_engine = OriginalityEngine()
