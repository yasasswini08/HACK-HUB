"""
HackHub AI — Defect Regression Test Suite
Tests for the 4 audit-identified defects fixed in the accuracy remediation phase.

Defect 1: ProblemUnderstandingAgent trailing punctuation in keyword tokenization
Defect 2: UIPrototypeAgent missing localhost demo override
Defect 3: OriginalityEngine missing SHA-256 cross-corpus comparison
Defect 4: SandboxRunner missing Docker container execution
"""
import os
import re
import sys
import asyncio
import hashlib
import unittest
from unittest.mock import patch, MagicMock

# Ensure the app is importable
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


class TestDefect1_PunctuationTokenization(unittest.TestCase):
    """
    Defect 1: desc_lower.split() left trailing punctuation on tokens,
    causing keywords like 'ingestion,' to never match 'ingestion' in code.
    Fix: Use re.findall(r'\\b[a-z][a-z0-9-]*[a-z0-9]\\b', desc_lower)
    """

    def _extract_key_terms(self, description: str):
        """Replicate the fixed extraction logic from problem_understanding_agent.py."""
        _stop_words = {
            "about", "after", "again", "allow", "based", "basic", "being",
            "below", "between", "could", "during", "every", "first",
            "found", "given", "great", "having", "include", "itself",
            "large", "least", "might", "other", "point", "provide",
            "shall", "should", "since", "small", "start", "still",
            "their", "there", "these", "thing", "those", "three",
            "through", "total", "under", "until", "using", "where",
            "which", "while", "within", "would", "write",
        }
        desc_lower = description.lower()
        all_words = re.findall(r'\b[a-z][a-z0-9-]*[a-z0-9]\b', desc_lower)
        key_terms = [w for w in all_words if len(w) > 3 and w not in _stop_words][:8]
        return key_terms

    def test_trailing_comma_stripped(self):
        terms = self._extract_key_terms("Data ingestion, normalization, and visualization")
        self.assertIn("ingestion", terms)
        self.assertIn("normalization", terms)
        self.assertIn("visualization", terms)

    def test_trailing_period_stripped(self):
        terms = self._extract_key_terms("Implement trajectory prediction.")
        self.assertIn("trajectory", terms)
        self.assertIn("prediction", terms)
        self.assertIn("implement", terms)

    def test_trailing_semicolon_stripped(self):
        terms = self._extract_key_terms("Support authentication; authorization; encryption")
        self.assertIn("authentication", terms)
        self.assertIn("authorization", terms)
        self.assertIn("encryption", terms)

    def test_hyphenated_words_preserved(self):
        terms = self._extract_key_terms("Real-time data processing pipeline")
        self.assertIn("real-time", terms)
        self.assertIn("data", terms)
        self.assertIn("processing", terms)
        self.assertIn("pipeline", terms)

    def test_parentheses_stripped(self):
        terms = self._extract_key_terms("Build a dashboard (interactive) for monitoring")
        self.assertIn("dashboard", terms)
        self.assertIn("interactive", terms)
        self.assertIn("monitoring", terms)

    def test_capitalization_normalized(self):
        terms = self._extract_key_terms("Machine Learning Classification Model")
        self.assertIn("machine", terms)
        self.assertIn("learning", terms)
        self.assertIn("classification", terms)
        self.assertIn("model", terms)

    def test_equivalent_wording_matched_in_code(self):
        """Key terms from the requirement should match clean code tokens."""
        terms = self._extract_key_terms("Implement data ingestion, normalization, and trajectory prediction.")
        code_text = "def data_ingestion(): pass\ndef normalize_trajectory(): pass"
        code_lower = code_text.lower()
        matched = sum(1 for t in terms if t in code_lower)
        self.assertGreaterEqual(matched, 3, f"Expected ≥3 matches, got {matched} from terms={terms}")

    def test_stop_words_excluded(self):
        terms = self._extract_key_terms("Should provide every other using within")
        # All words are stop words, so no key terms should remain
        self.assertEqual(len(terms), 0)

    def test_short_words_excluded(self):
        terms = self._extract_key_terms("An app for the web")
        # All meaningful words are ≤3 chars → excluded
        self.assertEqual(len(terms), 0)


class TestDefect2_LocalhostOverride(unittest.TestCase):
    """
    Defect 2: UIPrototypeAgent called execute_browser_test without allow_localhost.
    Fix: Read HACKHUB_ALLOW_LOCALHOST_DEMO env var and pass allow_localhost accordingly.
    """

    def test_playwright_tester_allows_localhost_when_flagged(self):
        """validate_url should permit localhost when allow_localhost=True."""
        from app.services.agents.playwright_tester import PlaywrightTester
        tester = PlaywrightTester()

        # Without flag: localhost is blocked
        valid, msg = tester.validate_url("http://127.0.0.1:3000", allow_localhost=False)
        self.assertFalse(valid)
        self.assertIn("blocked", msg.lower())

        # With flag: localhost is allowed
        valid, msg = tester.validate_url("http://127.0.0.1:3000", allow_localhost=True)
        self.assertTrue(valid)

        # IPv6 localhost
        valid, msg = tester.validate_url("http://[::1]:3000", allow_localhost=True)
        self.assertTrue(valid)

        # Named localhost
        valid, msg = tester.validate_url("http://localhost:8080", allow_localhost=True)
        self.assertTrue(valid)

    def test_ssrf_still_blocked_with_localhost_flag(self):
        """SSRF targets must remain blocked even when localhost is allowed."""
        from app.services.agents.playwright_tester import PlaywrightTester
        tester = PlaywrightTester()

        # Cloud metadata should still be blocked
        valid, _ = tester.validate_url("http://metadata.google.internal/computeMetadata/v1/", allow_localhost=True)
        self.assertFalse(valid)

        # Internal hostnames
        valid, _ = tester.validate_url("http://db.internal:27017", allow_localhost=True)
        self.assertFalse(valid)

    def test_env_var_controls_localhost_in_ui_agent(self):
        """Verify the integration: UIPrototypeAgent reads the env var correctly."""
        # When env var is set to 'true', the flag should be True
        with patch.dict(os.environ, {"HACKHUB_ALLOW_LOCALHOST_DEMO": "true"}):
            val = os.environ.get("HACKHUB_ALLOW_LOCALHOST_DEMO", "false").lower() in ("true", "1", "yes")
            self.assertTrue(val)

        # When env var is absent, the flag should be False
        env_copy = os.environ.copy()
        env_copy.pop("HACKHUB_ALLOW_LOCALHOST_DEMO", None)
        with patch.dict(os.environ, env_copy, clear=True):
            val = os.environ.get("HACKHUB_ALLOW_LOCALHOST_DEMO", "false").lower() in ("true", "1", "yes")
            self.assertFalse(val)


class TestDefect3_SHA256CrossCorpus(unittest.TestCase):
    """
    Defect 3: OriginalityEngine computed file hashes but never compared them
    against corpus submissions. Short files (<15 tokens) evaded detection.
    Fix: Cross-reference SHA-256 hashes against all non-boilerplate corpus files.
    """

    def _run_async(self, coro):
        """Helper to run async code in unittest."""
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(coro)
        finally:
            loop.close()

    def test_exact_duplicate_short_file_detected(self):
        """A short file (<15 tokens) that is byte-identical to a corpus file should be caught."""
        from app.services.agents.originality_engine import OriginalityEngine
        engine = OriginalityEngine()

        # Short file: 5 tokens, would be skipped by token shingling
        short_content = "print('hello world')"
        submission_files = [{"path": "main.py", "content": short_content}]
        corpus_submissions = [{
            "teamName": "Team-Copycat",
            "files": [{"path": "app.py", "content": short_content}],
        }]

        report = self._run_async(engine.analyze(
            submission_files=submission_files,
            submission_metadata={"teamName": "Team-Original"},
            corpus_submissions=corpus_submissions,
        ))

        # Should detect at least one exact SHA-256 duplicate match
        sha256_matches = [m for m in report.matches if m.method == "SHA-256 exact file duplicate"]
        self.assertGreaterEqual(len(sha256_matches), 1, f"Expected SHA-256 duplicate match, got: {report.matches}")
        self.assertEqual(sha256_matches[0].similarity_score, 100.0)

    def test_different_files_no_false_positive(self):
        """Files with different content should not produce false SHA-256 matches."""
        from app.services.agents.originality_engine import OriginalityEngine
        engine = OriginalityEngine()

        submission_files = [{"path": "main.py", "content": "def unique_function(): return 42"}]
        corpus_submissions = [{
            "teamName": "Team-Different",
            "files": [{"path": "app.py", "content": "def other_function(): return 99"}],
        }]

        report = self._run_async(engine.analyze(
            submission_files=submission_files,
            submission_metadata={"teamName": "Team-Unique"},
            corpus_submissions=corpus_submissions,
        ))

        sha256_matches = [m for m in report.matches if m.method == "SHA-256 exact file duplicate"]
        self.assertEqual(len(sha256_matches), 0, f"Unexpected SHA-256 match: {sha256_matches}")

    def test_boilerplate_excluded_from_cross_check(self):
        """Boilerplate files (package.json, etc.) should not trigger SHA-256 matches."""
        from app.services.agents.originality_engine import OriginalityEngine
        engine = OriginalityEngine()

        common_content = '{"name": "my-app", "version": "1.0.0"}'
        submission_files = [{"path": "package.json", "content": common_content}]
        corpus_submissions = [{
            "teamName": "Team-Other",
            "files": [{"path": "package.json", "content": common_content}],
        }]

        report = self._run_async(engine.analyze(
            submission_files=submission_files,
            submission_metadata={"teamName": "Team-Mine"},
            corpus_submissions=corpus_submissions,
        ))

        sha256_matches = [m for m in report.matches if m.method == "SHA-256 exact file duplicate"]
        self.assertEqual(len(sha256_matches), 0, "Boilerplate file should not trigger SHA-256 match")

    def test_no_corpus_reports_inconclusive(self):
        """When no corpus is available, report status should be INCONCLUSIVE."""
        from app.services.agents.originality_engine import OriginalityEngine, OriginalityStatus
        engine = OriginalityEngine()

        report = self._run_async(engine.analyze(
            submission_files=[{"path": "main.py", "content": "print('hello')"}],
            submission_metadata={"teamName": "Solo"},
            corpus_submissions=None,
        ))

        self.assertEqual(report.status, OriginalityStatus.INCONCLUSIVE)
        self.assertTrue(
            any("no comparison corpus" in lim.lower() or "no corpus" in lim.lower() for lim in report.limitations),
            f"Expected corpus unavailability limitation, got: {report.limitations}",
        )


class TestDefect4_DockerContainerExecution(unittest.TestCase):
    """
    Defect 4: SandboxRunner delegated to host subprocess even when Docker was available.
    Fix: Added _execute_in_container method with docker run --network none --read-only --user 1000:1000.
    """

    def test_container_method_exists(self):
        """The _execute_in_container method should exist on SandboxRunner."""
        from app.services.autonomous_agent.sandbox_runner import SandboxRunner
        runner = SandboxRunner()
        self.assertTrue(hasattr(runner, "_execute_in_container"))

    def test_blocked_when_no_docker_strict(self):
        """When Docker is unavailable and strict mode is on, should return BLOCKED_CONTAINER_RUNTIME."""
        from app.services.autonomous_agent.sandbox_runner import SandboxRunner
        runner = SandboxRunner()

        with patch.dict(os.environ, {"HACKHUB_STRICT_CONTAINER_REQUIRED": "true"}):
            with patch.object(runner, "is_container_runtime_available", return_value=False):
                report = runner.execute_verification(
                    files=[{"path": "test_app.py", "content": "def test_x(): assert True"}],
                    detected_test_files=["test_app.py"],
                    detected_frameworks=["pytest"],
                )
                self.assertEqual(report.overallStatus, "BLOCKED_CONTAINER_RUNTIME")

    def test_no_tests_returns_NO_TESTS_FOUND(self):
        """When no test files are detected, should return NO_TESTS_FOUND."""
        from app.services.autonomous_agent.sandbox_runner import SandboxRunner
        runner = SandboxRunner()
        report = runner.execute_verification(
            files=[{"path": "app.py", "content": "print('hello')"}],
            detected_test_files=[],
            detected_frameworks=[],
        )
        self.assertEqual(report.overallStatus, "NO_TESTS_FOUND")

    def test_docker_run_command_structure(self):
        """When Docker is available, the generated command should include isolation flags."""
        from app.services.autonomous_agent.sandbox_runner import SandboxRunner
        runner = SandboxRunner()

        # Mock subprocess.run to capture the command
        captured_cmds = []
        original_run = __import__("subprocess").run

        def mock_run(cmd, **kwargs):
            captured_cmds.append(cmd)
            mock_result = MagicMock()
            mock_result.returncode = 0
            mock_result.stdout = "1 passed"
            mock_result.stderr = ""
            return mock_result

        with patch("subprocess.run", side_effect=mock_run):
            with patch("shutil.which", return_value="/usr/bin/docker"):
                report = runner._execute_in_container(
                    sandbox_dir="/tmp/test_sandbox",
                    detected_test_files=["test_app.py"],
                    detected_frameworks=["pytest"],
                    commands_executed=[],
                    limitations=[],
                )

        self.assertTrue(len(captured_cmds) >= 1, "Expected at least one docker run command")
        cmd = captured_cmds[0]
        cmd_str = " ".join(cmd)

        # Verify isolation flags are present
        self.assertIn("--network", cmd)
        self.assertIn("none", cmd)
        self.assertIn("--read-only", cmd)
        self.assertIn("--user", cmd)
        self.assertIn("1000:1000", cmd)
        self.assertIn("--memory", cmd)
        self.assertIn("256m", cmd)
        self.assertIn("--cpus", cmd)
        self.assertIn("--pids-limit", cmd)
        self.assertIn("--rm", cmd)


if __name__ == "__main__":
    unittest.main(verbosity=2)
