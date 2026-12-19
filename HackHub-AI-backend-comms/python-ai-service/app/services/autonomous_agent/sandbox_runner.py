import os
import re
import sys
import time
import shutil
import tempfile
import subprocess
from typing import List, Dict, Any, Optional
from app.schemas.autonomous_eval import BuildAndExecutionReport, CommandExecutionRecord

# Blocklist of sensitive environment variables that must NEVER leak to untrusted code
RESTRICTED_ENV_VARS = [
    "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET",
    "JWT_SECRET", "GITHUB_TOKEN",
    "GEMINI_API_KEY", "OPENAI_API_KEY", "GROQ_API_KEY", "ANTHROPIC_API_KEY",
    "GROK_API_KEY", "XAI_API_KEY", "SERVICE_API_KEY",
    "MONGO_URI", "MONGODB_URI", "DATABASE_URL",
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"
]

SAFE_HOST_ENV_KEYS = ("PATH", "LANG", "LC_ALL", "TERM", "SYSTEMROOT", "WINDIR", "TMPDIR", "TEMP", "TMP")
_SECRET_KEY_PATTERN = re.compile(r"(SECRET|KEY|TOKEN|PASSWORD|PASSWD|AUTH|URI|DSN|CREDENTIAL)", re.IGNORECASE)

class SandboxRunner:
    """
    Secure Execution Sandbox for autonomous verification.
    Enforces process isolation, execution timeouts, sanitized environment,
    and safe temporary directory lifecycles.
    """

    def __init__(self, timeout_seconds: int = 15):
        self.timeout_seconds = timeout_seconds

    def is_container_runtime_available(self) -> bool:
        """Checks if Docker daemon is running and accessible."""
        docker_cmd = shutil.which("docker")
        if not docker_cmd:
            return False
        try:
            res = subprocess.run([docker_cmd, "info"], capture_output=True, timeout=3)
            return res.returncode == 0
        except Exception:
            return False

    def execute_verification(
        self,
        files: List[Dict[str, str]],
        detected_test_files: List[str],
        detected_frameworks: List[str],
        force_container_required: bool = False,
    ) -> BuildAndExecutionReport:
        commands_executed: List[CommandExecutionRecord] = []
        limitations: List[str] = []
        
        # If no tests are found, do not run arbitrary commands or pretend tests passed
        if not detected_test_files:
            return BuildAndExecutionReport(
                overallStatus="NO_TESTS_FOUND",
                commandsExecuted=[],
                totalTests=0,
                testsPassed=0,
                testsFailed=0,
                testsSkipped=0,
                detectedFramework=None,
                logsSanitized=True,
                limitations=["No automated test suite was detected in the submitted repository files."]
            )

        container_available = self.is_container_runtime_available()
        is_prod_runtime = (
            os.environ.get("ENVIRONMENT", "").lower() == "production"
            or os.environ.get("NODE_ENV", "").lower() == "production"
            or os.environ.get("RENDER", "").lower() == "true"
        )
        strict_container_mode = (
            is_prod_runtime
            or force_container_required
            or os.environ.get("HACKHUB_STRICT_CONTAINER_REQUIRED", "true").lower() in ("true", "1", "yes")
        )
        allow_host_fallback = (
            not is_prod_runtime
            and not strict_container_mode
            and os.environ.get("HACKHUB_ALLOW_HOST_SANDBOX", "false").lower() in ("true", "1", "yes")
        )

        # When strict container mode is required and Docker is not available, fail safely
        if strict_container_mode and not container_available:
            return BuildAndExecutionReport(
                overallStatus="BLOCKED_CONTAINER_RUNTIME",
                commandsExecuted=[
                    CommandExecutionRecord(
                        command="docker info",
                        exitCode=1,
                        durationMs=0,
                        stdoutSnippet="",
                        stderrSnippet="Container isolation (Docker) is unavailable. Untrusted code execution is blocked by security policy.",
                        status="BLOCKED"
                    )
                ],
                totalTests=0,
                testsPassed=0,
                testsFailed=0,
                testsSkipped=0,
                detectedFramework=detected_frameworks[0] if detected_frameworks else None,
                logsSanitized=True,
                limitations=[
                    "Container isolation (Docker) is not available on the execution host. "
                    "In strict security mode, untrusted student code execution is blocked to prevent host privilege escalation or credential access. "
                    "Start Docker or set HACKHUB_ALLOW_HOST_SANDBOX=true to allow sanitized host execution."
                ]
            )

        if not container_available and not allow_host_fallback:
            return BuildAndExecutionReport(
                overallStatus="BLOCKED_CONTAINER_RUNTIME",
                commandsExecuted=[
                    CommandExecutionRecord(
                        command="docker info",
                        exitCode=1,
                        durationMs=0,
                        stdoutSnippet="",
                        stderrSnippet="Container runtime unavailable and host fallback is disabled.",
                        status="BLOCKED"
                    )
                ],
                totalTests=0,
                testsPassed=0,
                testsFailed=0,
                testsSkipped=0,
                detectedFramework=detected_frameworks[0] if detected_frameworks else None,
                logsSanitized=True,
                limitations=[
                    "Container isolation is required and host fallback is disabled (HACKHUB_ALLOW_HOST_SANDBOX=false)."
                ]
            )

        if not container_available and allow_host_fallback:
            limitations.append(
                "Notice: Executed in host temporary directory sandbox (container runtime unavailable; permitted via HACKHUB_ALLOW_HOST_SANDBOX=true). "
                "Sensitive environment variables were stripped from execution scope."
            )

        # Prepare isolated ephemeral sandbox directory
        temp_dir = tempfile.mkdtemp(prefix="hackhub_sandbox_")
        real_temp_dir = os.path.realpath(temp_dir)
        try:
            # Write repository files safely with strict path traversal protection
            for f in files:
                rel_path = f.get("path", "").replace("\\", "/").lstrip("/")
                if ".." in rel_path or rel_path.startswith("/"):
                    continue
                full_path = os.path.realpath(os.path.join(real_temp_dir, rel_path))
                if not (full_path == real_temp_dir or full_path.startswith(real_temp_dir + os.sep)):
                    continue
                os.makedirs(os.path.dirname(full_path), exist_ok=True)
                with open(full_path, "w", encoding="utf-8", errors="ignore") as fh:
                    fh.write(f.get("content", ""))

            # ── Docker Container Execution Path ──
            if container_available:
                return self._execute_in_container(
                    real_temp_dir, detected_test_files, detected_frameworks,
                    commands_executed, limitations,
                )

            # Prepare strict allowlist environment (host fallback path)
            safe_env = {k: os.environ[k] for k in SAFE_HOST_ENV_KEYS if k in os.environ}
            safe_env["PYTHONPATH"] = real_temp_dir
            safe_env["PYTHONDONTWRITEBYTECODE"] = "1"
            safe_env["CI"] = "true"

            total_tests = 0
            tests_passed = 0
            tests_failed = 0
            tests_skipped = 0
            overall_status = "PASSED"
            framework_used = detected_frameworks[0] if detected_frameworks else "pytest"

            # Execute Python test suites safely
            py_tests = [t for t in detected_test_files if t.endswith(".py")]
            if py_tests:
                for test_file in py_tests[:3]:  # Limit to first 3 test suites to bound execution
                    # Prefer pytest to support both standalone def test_ and unittest.TestCase
                    cmd = [sys.executable, "-m", "pytest", test_file, "-q"]
                    cmd_str = f"python -m pytest {test_file}"
                    t0 = time.time()
                    
                    try:
                        proc = subprocess.run(
                            cmd,
                            cwd=real_temp_dir,
                            env=safe_env,
                            capture_output=True,
                            text=True,
                            timeout=self.timeout_seconds
                        )
                        duration = int((time.time() - t0) * 1000)
                        stdout_clean = self._sanitize_logs(proc.stdout)
                        stderr_clean = self._sanitize_logs(proc.stderr)
                        out_combined = stdout_clean + "\n" + stderr_clean
                        
                        # Parse pytest / unittest output counts
                        file_passed = 0
                        file_failed = 0
                        file_skipped = 0
                        
                        import re
                        m_pass = re.search(r"(\d+)\s+passed", out_combined)
                        m_fail = re.search(r"(\d+)\s+failed", out_combined)
                        m_err = re.search(r"(\d+)\s+error", out_combined)
                        m_skip = re.search(r"(\d+)\s+skipped", out_combined)
                        
                        if m_pass: file_passed = int(m_pass.group(1))
                        if m_fail: file_failed += int(m_fail.group(1))
                        if m_err: file_failed += int(m_err.group(1))
                        if m_skip: file_skipped = int(m_skip.group(1))
                        
                        # Fallback parsing for standard unittest output format
                        if not m_pass and not m_fail and "Ran " in out_combined:
                            m_ran = re.search(r"Ran (\d+) test", out_combined)
                            m_ut_fail = re.search(r"failures=(\d+)", out_combined)
                            m_ut_err = re.search(r"errors=(\d+)", out_combined)
                            ran_c = int(m_ran.group(1)) if m_ran else 0
                            fail_c = (int(m_ut_fail.group(1)) if m_ut_fail else 0) + (int(m_ut_err.group(1)) if m_ut_err else 0)
                            if proc.returncode != 0 and fail_c == 0:
                                fail_c = 1
                            file_passed = max(0, ran_c - fail_c)
                            file_failed = fail_c

                        file_total = file_passed + file_failed + file_skipped
                        if file_total == 0:
                            file_total = 1 if proc.returncode == 0 else 1
                            if proc.returncode == 0:
                                file_passed = 1
                            else:
                                file_failed = 1
                                
                        total_tests += file_total
                        tests_passed += file_passed
                        tests_failed += file_failed
                        tests_skipped += file_skipped
                        
                        if proc.returncode == 0:
                            status = "PASSED"
                        else:
                            overall_status = "FAILED"
                            status = "FAILED"
                            
                        commands_executed.append(CommandExecutionRecord(
                            command=cmd_str,
                            exitCode=proc.returncode,
                            durationMs=duration,
                            stdoutSnippet=stdout_clean[:500],
                            stderrSnippet=stderr_clean[:500],
                            status=status
                        ))
                    except subprocess.TimeoutExpired:
                        overall_status = "FAILED"
                        commands_executed.append(CommandExecutionRecord(
                            command=cmd_str,
                            exitCode=-1,
                            durationMs=self.timeout_seconds * 1000,
                            stdoutSnippet="",
                            stderrSnippet=f"Execution timed out after {self.timeout_seconds} seconds limit.",
                            status="TIMED_OUT"
                        ))
                        limitations.append(f"Test suite '{test_file}' exceeded maximum execution timeout.")
                    except Exception as ex:
                        overall_status = "FAILED"
                        commands_executed.append(CommandExecutionRecord(
                            command=cmd_str,
                            exitCode=1,
                            durationMs=0,
                            stdoutSnippet="",
                            stderrSnippet=f"Execution error: {str(ex)}",
                            status="FAILED"
                        ))

            # Execute Node.js / JavaScript test suites
            js_tests = [t for t in detected_test_files if t.endswith(".js") or t.endswith(".ts")]
            if js_tests:
                framework_used = "jest/vitest" if not py_tests else framework_used
                node_path = shutil.which("node")
                npm_path = shutil.which("npm")

                if not node_path or not npm_path:
                    # Node.js runtime not available — report honestly, never fabricate
                    commands_executed.append(CommandExecutionRecord(
                        command="node --version",
                        exitCode=1,
                        durationMs=0,
                        stdoutSnippet="",
                        stderrSnippet="Node.js runtime is not installed in the evaluation environment.",
                        status="BLOCKED_DEPENDENCIES"
                    ))
                    limitations.append(
                        f"Detected {len(js_tests)} JavaScript/TypeScript test file(s) but Node.js "
                        "runtime is not available. No JS tests were executed."
                    )
                else:
                    # Check if package.json exists for dependency installation
                    pkg_json_path = os.path.join(real_temp_dir, "package.json")
                    has_pkg_json = os.path.isfile(pkg_json_path)
                    deps_installed = False

                    if has_pkg_json:
                        # Install dependencies in isolated sandbox with safety flags
                        install_cmd = [npm_path, "install", "--ignore-scripts", "--no-audit", "--no-fund"]
                        install_str = "npm install --ignore-scripts --no-audit --no-fund"
                        t0 = time.time()
                        try:
                            proc = subprocess.run(
                                install_cmd,
                                cwd=real_temp_dir,
                                env=safe_env,
                                capture_output=True,
                                text=True,
                                timeout=self.timeout_seconds * 2  # Allow more time for install
                            )
                            duration = int((time.time() - t0) * 1000)
                            stdout_clean = self._sanitize_logs(proc.stdout)
                            stderr_clean = self._sanitize_logs(proc.stderr)
                            install_status = "PASSED" if proc.returncode == 0 else "FAILED"
                            if proc.returncode != 0:
                                overall_status = "FAILED"
                            else:
                                deps_installed = True
                            commands_executed.append(CommandExecutionRecord(
                                command=install_str,
                                exitCode=proc.returncode,
                                durationMs=duration,
                                stdoutSnippet=stdout_clean[:500],
                                stderrSnippet=stderr_clean[:500],
                                status=install_status
                            ))
                        except subprocess.TimeoutExpired:
                            overall_status = "FAILED"
                            commands_executed.append(CommandExecutionRecord(
                                command=install_str,
                                exitCode=-1,
                                durationMs=self.timeout_seconds * 2 * 1000,
                                stdoutSnippet="",
                                stderrSnippet=f"npm install timed out after {self.timeout_seconds * 2}s.",
                                status="TIMED_OUT"
                            ))
                            limitations.append("npm install timed out. Dependencies may be too large.")
                        except Exception as ex:
                            overall_status = "FAILED"
                            commands_executed.append(CommandExecutionRecord(
                                command=install_str,
                                exitCode=1,
                                durationMs=0,
                                stdoutSnippet="",
                                stderrSnippet=f"npm install error: {str(ex)}",
                                status="FAILED"
                            ))

                    # Determine the test command from package.json scripts
                    test_cmd_str = None
                    if has_pkg_json:
                        try:
                            import json
                            with open(pkg_json_path, "r") as pf:
                                pkg_data = json.load(pf)
                            scripts = pkg_data.get("scripts", {})
                            if "test" in scripts and scripts["test"] not in (
                                "echo \"Error: no test specified\" && exit 1", ""
                            ):
                                test_cmd_str = "npm test"
                        except Exception:
                            pass

                    # Run npm test if a real test script exists and deps were installed
                    if test_cmd_str and deps_installed:
                        run_cmd = [npm_path, "test", "--", "--no-color"]
                        t0 = time.time()
                        try:
                            proc = subprocess.run(
                                run_cmd,
                                cwd=real_temp_dir,
                                env=safe_env,
                                capture_output=True,
                                text=True,
                                timeout=self.timeout_seconds
                            )
                            duration = int((time.time() - t0) * 1000)
                            stdout_clean = self._sanitize_logs(proc.stdout)
                            stderr_clean = self._sanitize_logs(proc.stderr)
                            out_combined = stdout_clean + "\n" + stderr_clean

                            # Parse Jest/Vitest output
                            import re as re_mod
                            js_passed = 0
                            js_failed = 0
                            js_skipped = 0

                            # Jest format: Tests: X passed, Y failed, Z total
                            m_jest_pass = re_mod.search(r"(\d+)\s+passed", out_combined)
                            m_jest_fail = re_mod.search(r"(\d+)\s+failed", out_combined)
                            m_jest_skip = re_mod.search(r"(\d+)\s+(?:skipped|pending|todo)", out_combined)
                            if m_jest_pass: js_passed = int(m_jest_pass.group(1))
                            if m_jest_fail: js_failed = int(m_jest_fail.group(1))
                            if m_jest_skip: js_skipped = int(m_jest_skip.group(1))

                            js_total = js_passed + js_failed + js_skipped
                            if js_total == 0:
                                # Couldn't parse output — use exit code
                                js_total = 1
                                if proc.returncode == 0:
                                    js_passed = 1
                                else:
                                    js_failed = 1

                            total_tests += js_total
                            tests_passed += js_passed
                            tests_failed += js_failed
                            tests_skipped += js_skipped

                            test_status = "PASSED" if proc.returncode == 0 else "FAILED"
                            if proc.returncode != 0:
                                overall_status = "FAILED"

                            commands_executed.append(CommandExecutionRecord(
                                command="npm test",
                                exitCode=proc.returncode,
                                durationMs=duration,
                                stdoutSnippet=stdout_clean[:500],
                                stderrSnippet=stderr_clean[:500],
                                status=test_status
                            ))
                        except subprocess.TimeoutExpired:
                            overall_status = "FAILED"
                            commands_executed.append(CommandExecutionRecord(
                                command="npm test",
                                exitCode=-1,
                                durationMs=self.timeout_seconds * 1000,
                                stdoutSnippet="",
                                stderrSnippet=f"npm test timed out after {self.timeout_seconds}s.",
                                status="TIMED_OUT"
                            ))
                            limitations.append("npm test timed out.")
                        except Exception as ex:
                            overall_status = "FAILED"
                            commands_executed.append(CommandExecutionRecord(
                                command="npm test",
                                exitCode=1,
                                durationMs=0,
                                stdoutSnippet="",
                                stderrSnippet=f"npm test error: {str(ex)}",
                                status="FAILED"
                            ))
                    elif js_tests and not test_cmd_str:
                        # Test files exist but no test script defined in package.json
                        limitations.append(
                            f"Detected {len(js_tests)} JS/TS test file(s) ({', '.join(js_tests[:3])}) "
                            "but no runnable 'test' script in package.json. No JS tests were executed."
                        )
                    elif js_tests and not deps_installed and has_pkg_json:
                        limitations.append(
                            "JavaScript test files detected but dependency installation failed. "
                            "No JS tests were executed."
                        )
                    elif js_tests and not has_pkg_json:
                        limitations.append(
                            f"Detected {len(js_tests)} JS/TS test file(s) but no package.json found. "
                            "Cannot determine dependencies or test runner."
                        )


            if overall_status == "PASSED" and total_tests == 0:
                overall_status = "NO_TESTS_FOUND"

            return BuildAndExecutionReport(
                overallStatus=overall_status,
                commandsExecuted=commands_executed,
                totalTests=total_tests,
                testsPassed=tests_passed,
                testsFailed=tests_failed,
                testsSkipped=tests_skipped,
                detectedFramework=framework_used,
                logsSanitized=True,
                limitations=limitations
            )
        finally:
            # Clean up sandbox ephemeral directory
            shutil.rmtree(temp_dir, ignore_errors=True)

    def _sanitize_logs(self, text: str) -> str:
        if not text:
            return ""
        sanitized = text
        secret_keys = set(RESTRICTED_ENV_VARS)
        for env_key in os.environ.keys():
            if _SECRET_KEY_PATTERN.search(env_key):
                secret_keys.add(env_key)
        for secret_name in secret_keys:
            val = os.environ.get(secret_name)
            if val and len(val) > 4:
                sanitized = sanitized.replace(val, "[REDACTED_SECRET]")
        return sanitized

    def _execute_in_container(
        self,
        sandbox_dir: str,
        detected_test_files: List[str],
        detected_frameworks: List[str],
        commands_executed: List[CommandExecutionRecord],
        limitations: List[str],
    ) -> BuildAndExecutionReport:
        """
        Execute student test suites inside a Docker container with strict isolation:
          - Non-root user (1000:1000)
          - No network access (--network none)
          - Read-only root filesystem (--read-only)
          - Writable /tmp via tmpfs
          - Memory limit (256 MB), CPU limit (0.5 cores), PID limit (100)
          - Automatic container removal (--rm)
          - Execution timeout enforced by subprocess
        """
        import re

        docker_cmd = shutil.which("docker")
        if not docker_cmd:
            limitations.append("Docker binary disappeared between availability check and execution.")
            return BuildAndExecutionReport(
                overallStatus="BLOCKED_CONTAINER_RUNTIME",
                commandsExecuted=commands_executed,
                totalTests=0, testsPassed=0, testsFailed=0, testsSkipped=0,
                detectedFramework=detected_frameworks[0] if detected_frameworks else None,
                logsSanitized=True,
                limitations=limitations,
            )

        container_image = os.environ.get("HACKHUB_SANDBOX_IMAGE", "python:3.11-slim")
        workspace_mount = "/workspace"

        total_tests = 0
        tests_passed = 0
        tests_failed = 0
        tests_skipped = 0
        overall_status = "PASSED"
        framework_used = detected_frameworks[0] if detected_frameworks else "pytest"

        py_tests = [t for t in detected_test_files if t.endswith(".py")]
        if py_tests:
            for test_file in py_tests[:3]:
                # Assemble isolated docker run command
                run_cmd = [
                    docker_cmd, "run", "--rm",
                    "--user", "1000:1000",
                    "--network", "none",
                    "--read-only",
                    "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
                    "--memory", "256m",
                    "--cpus", "0.5",
                    "--pids-limit", "100",
                    "-v", f"{sandbox_dir}:{workspace_mount}:ro",
                    "-w", workspace_mount,
                    "-e", "CI=true",
                    "-e", "PYTHONDONTWRITEBYTECODE=1",
                    "-e", f"PYTHONPATH={workspace_mount}",
                    container_image,
                    "python", "-m", "pytest", test_file, "-q",
                ]
                cmd_display = f"docker run [isolated] python -m pytest {test_file}"
                t0 = time.time()

                try:
                    proc = subprocess.run(
                        run_cmd,
                        capture_output=True,
                        text=True,
                        timeout=self.timeout_seconds + 5,  # Extra grace for container startup
                    )
                    duration = int((time.time() - t0) * 1000)
                    stdout_clean = self._sanitize_logs(proc.stdout)
                    stderr_clean = self._sanitize_logs(proc.stderr)
                    out_combined = stdout_clean + "\n" + stderr_clean

                    # Parse pytest output counts
                    file_passed = 0
                    file_failed = 0
                    file_skipped = 0

                    m_pass = re.search(r"(\d+)\s+passed", out_combined)
                    m_fail = re.search(r"(\d+)\s+failed", out_combined)
                    m_err = re.search(r"(\d+)\s+error", out_combined)
                    m_skip = re.search(r"(\d+)\s+skipped", out_combined)

                    if m_pass: file_passed = int(m_pass.group(1))
                    if m_fail: file_failed += int(m_fail.group(1))
                    if m_err: file_failed += int(m_err.group(1))
                    if m_skip: file_skipped = int(m_skip.group(1))

                    # Fallback for unittest output
                    if not m_pass and not m_fail and "Ran " in out_combined:
                        m_ran = re.search(r"Ran (\d+) test", out_combined)
                        m_ut_fail = re.search(r"failures=(\d+)", out_combined)
                        m_ut_err = re.search(r"errors=(\d+)", out_combined)
                        ran_c = int(m_ran.group(1)) if m_ran else 0
                        fail_c = (int(m_ut_fail.group(1)) if m_ut_fail else 0) + (int(m_ut_err.group(1)) if m_ut_err else 0)
                        if proc.returncode != 0 and fail_c == 0:
                            fail_c = 1
                        file_passed = max(0, ran_c - fail_c)
                        file_failed = fail_c

                    file_total = file_passed + file_failed + file_skipped
                    if file_total == 0:
                        file_total = 1
                        if proc.returncode == 0:
                            file_passed = 1
                        else:
                            file_failed = 1

                    total_tests += file_total
                    tests_passed += file_passed
                    tests_failed += file_failed
                    tests_skipped += file_skipped

                    status = "PASSED" if proc.returncode == 0 else "FAILED"
                    if proc.returncode != 0:
                        overall_status = "FAILED"

                    commands_executed.append(CommandExecutionRecord(
                        command=cmd_display,
                        exitCode=proc.returncode,
                        durationMs=duration,
                        stdoutSnippet=stdout_clean[:500],
                        stderrSnippet=stderr_clean[:500],
                        status=status,
                    ))
                except subprocess.TimeoutExpired:
                    overall_status = "FAILED"
                    commands_executed.append(CommandExecutionRecord(
                        command=cmd_display,
                        exitCode=-1,
                        durationMs=(self.timeout_seconds + 5) * 1000,
                        stdoutSnippet="",
                        stderrSnippet=f"Container execution timed out after {self.timeout_seconds + 5}s.",
                        status="TIMED_OUT",
                    ))
                    limitations.append(f"Container test '{test_file}' exceeded timeout.")
                except Exception as ex:
                    overall_status = "FAILED"
                    commands_executed.append(CommandExecutionRecord(
                        command=cmd_display,
                        exitCode=1,
                        durationMs=0,
                        stdoutSnippet="",
                        stderrSnippet=f"Container execution error: {str(ex)}",
                        status="FAILED",
                    ))

        if overall_status == "PASSED" and total_tests == 0:
            overall_status = "NO_TESTS_FOUND"

        limitations.append(
            "Executed inside isolated Docker container with --network none, "
            "--read-only, --user 1000:1000, --memory 256m, --cpus 0.5, --pids-limit 100."
        )

        return BuildAndExecutionReport(
            overallStatus=overall_status,
            commandsExecuted=commands_executed,
            totalTests=total_tests,
            testsPassed=tests_passed,
            testsFailed=tests_failed,
            testsSkipped=tests_skipped,
            detectedFramework=framework_used,
            logsSanitized=True,
            limitations=limitations,
        )

sandbox_runner = SandboxRunner(timeout_seconds=15)
