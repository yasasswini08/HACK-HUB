"""
HackHub AI — Real Playwright Headless Browser Testing Engine
Integrates headless Chromium browser testing for UIPrototypeAgent.
Features:
  - SSRF-safe URL validation (blocks private subnets, localhost, cloud metadata)
  - Full headless page rendering verification
  - Interactive element discovery (buttons, forms, inputs, links)
  - Console error and network failure interception
  - Page crash and runtime error detection
  - Base64 screenshot capture for evidence preservation
  - Clean lifecycle management and execution timeouts
"""
import time
import socket
import ipaddress
import logging
import base64
from urllib.parse import urlparse
from typing import Optional, List, Dict, Any, Tuple

from app.schemas.multi_agent import BrowserTestResult

logger = logging.getLogger(__name__)

# Private/Reserved CIDR blocks to prevent SSRF
PRIVATE_SUBNETS = [
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("169.254.0.0/16"),   # Link-local / Cloud metadata (AWS/GCP/Azure)
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
]


class PlaywrightTester:
    """
    Executes automated headless browser tests against submitted demo URLs.
    Enforces SSRF prevention, process timeouts, and structured diagnostics.
    """

    def __init__(self, navigation_timeout_ms: int = 15000):
        self.navigation_timeout_ms = navigation_timeout_ms

    def validate_url(self, url: str, allow_localhost: bool = False) -> Tuple[bool, str]:
        """
        Validates URL format and enforces SSRF security rules.
        Blocks requests targeting private IPs, internal hostnames, and metadata services.
        """
        if not url or not isinstance(url, str):
            return False, "Demo URL is empty or invalid."

        try:
            parsed = urlparse(url.strip())
            if parsed.scheme not in ("http", "https"):
                return False, f"Unsupported URL scheme '{parsed.scheme}'. Only http and https are allowed."

            hostname = parsed.hostname
            if not hostname:
                return False, "URL does not contain a valid hostname."

            # If localhost is specifically permitted (e.g., local mock test fixture)
            if allow_localhost and hostname in ("localhost", "127.0.0.1", "::1"):
                return True, "Authorized local test URL"

            # Check for suspicious internal hostnames
            lower_host = hostname.lower()
            if lower_host in ("localhost", "metadata.google.internal") or lower_host.endswith((".local", ".internal", ".lan")):
                return False, f"Access to internal host '{hostname}' is restricted by security policy."

            # Resolve DNS to check for private IP addresses (prevent DNS rebinding)
            try:
                addr_info = socket.getaddrinfo(hostname, None)
                for entry in addr_info:
                    ip_str = entry[4][0]
                    ip_obj = ipaddress.ip_address(ip_str)
                    for private_net in PRIVATE_SUBNETS:
                        if ip_obj in private_net:
                            return False, f"Hostname '{hostname}' resolves to private address {ip_str}, blocked by SSRF policy."
            except socket.gaierror as dns_err:
                return False, f"DNS resolution failed for hostname '{hostname}': {dns_err}"

            return True, "URL is valid"

        except Exception as e:
            return False, f"URL validation error: {str(e)}"

    async def execute_browser_test(
        self,
        demo_url: str,
        allow_localhost: bool = False,
        capture_screenshot: bool = True
    ) -> BrowserTestResult:
        """
        Launches headless Chromium, visits the demo URL, records rendering,
        interaction capability, console errors, network failures, and a screenshot.
        """
        t0 = time.time()

        # 1. SSRF & URL Validation
        is_valid, validation_msg = self.validate_url(demo_url, allow_localhost=allow_localhost)
        if not is_valid:
            duration = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Playwright Headless Browser Verification",
                status="blocked",
                url_tested=demo_url or "",
                duration_ms=duration,
                details=f"URL validation blocked: {validation_msg}",
            )

        # 2. Check Playwright availability
        try:
            from playwright.async_api import async_playwright
        except ImportError:
            duration = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Playwright Headless Browser Verification",
                status="blocked",
                url_tested=demo_url,
                duration_ms=duration,
                details="Playwright package is not installed in the Python environment. Run 'pip install playwright && playwright install chromium'.",
            )

        # 3. Execute Headless Browser Testing
        console_errors: List[str] = []
        network_errors: List[str] = []
        screenshot_ref: Optional[str] = None
        details_notes: List[str] = []

        try:
            async with async_playwright() as p:
                try:
                    browser = await p.chromium.launch(
                        headless=True,
                        args=["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
                    )
                except Exception as launch_err:
                    duration = int((time.time() - t0) * 1000)
                    return BrowserTestResult(
                        test_name="Playwright Headless Browser Verification",
                        status="blocked",
                        url_tested=demo_url,
                        duration_ms=duration,
                        details=f"Failed to launch Chromium headless browser: {str(launch_err)}. Ensure 'playwright install chromium' has completed.",
                    )

                context = await browser.new_context(
                    viewport={"width": 1280, "height": 720},
                    user_agent="HackHub-AI-Evaluator/2.0 (Headless Chromium)"
                )
                page = await context.new_page()

                # Event listeners for errors
                page.on("console", lambda msg: console_errors.append(f"[{msg.type.upper()}] {msg.text[:200]}") if msg.type in ("error", "warning") else None)
                page.on("requestfailed", lambda req: network_errors.append(f"FAILED {req.method} {req.url[:120]} ({req.failure or 'network error'})"))
                page.on("response", lambda res: network_errors.append(f"HTTP {res.status} {res.url[:120]}") if res.status >= 400 else None)

                # Navigate
                try:
                    response = await page.goto(
                        demo_url,
                        wait_until="domcontentloaded",
                        timeout=self.navigation_timeout_ms
                    )
                    status_code = response.status if response else 0
                    details_notes.append(f"HTTP status code: {status_code}")
                except Exception as nav_err:
                    duration = int((time.time() - t0) * 1000)
                    await context.close()
                    await browser.close()
                    return BrowserTestResult(
                        test_name="Playwright Headless Browser Verification",
                        status="failed",
                        url_tested=demo_url,
                        duration_ms=duration,
                        details=f"Page navigation failed: {str(nav_err)[:250]}",
                        console_errors=console_errors[:5],
                        network_errors=network_errors[:5],
                    )

                # Wait slightly for client-side JavaScript / SPAs (React, Vue, etc.) to mount
                try:
                    await page.wait_for_timeout(1000)
                except Exception:
                    pass

                # Inspect DOM structure & essential interactions
                page_title = await page.title()
                details_notes.append(f"Page title: '{page_title[:60]}'")

                is_body_visible = await page.locator("body").is_visible()
                if not is_body_visible:
                    details_notes.append("Page body element is not visible.")

                # Count interactive UI elements
                button_count = await page.locator("button, input[type='button'], input[type='submit']").count()
                input_count = await page.locator("input, textarea, select").count()
                link_count = await page.locator("a[href]").count()
                nav_count = await page.locator("nav, header, [role='navigation']").count()
                details_notes.append(f"UI elements discovered: {button_count} button(s), {input_count} input(s), {link_count} link(s), {nav_count} nav component(s)")

                # Check for runtime crash indicators in DOM text
                body_text = await page.locator("body").inner_text()
                body_lower = body_text.lower()
                has_runtime_crash = False
                for crash_indicator in ["uncaught exception", "react error boundary", "internal server error", "cannot get /"]:
                    if crash_indicator in body_lower:
                        has_runtime_crash = True
                        details_notes.append(f"Potential runtime error indicator detected in DOM: '{crash_indicator}'")
                        break

                # Capture screenshot
                if capture_screenshot:
                    try:
                        png_bytes = await page.screenshot(type="png", full_page=False)
                        b64_img = base64.b64encode(png_bytes).decode("ascii")
                        screenshot_ref = f"data:image/png;base64,{b64_img[:300]}...[truncated {len(b64_img)} chars]"
                        details_notes.append("Screenshot captured successfully.")
                    except Exception as ss_err:
                        details_notes.append(f"Screenshot capture skipped: {ss_err}")

                await context.close()
                await browser.close()

                duration = int((time.time() - t0) * 1000)

                # Determine overall pass/fail status
                is_success = (
                    response is not None
                    and 200 <= response.status < 400
                    and is_body_visible
                    and not has_runtime_crash
                )

                test_status = "passed" if is_success else "failed"

                return BrowserTestResult(
                    test_name="Playwright Headless Browser Verification",
                    status=test_status,
                    url_tested=demo_url,
                    duration_ms=duration,
                    details="; ".join(details_notes),
                    console_errors=console_errors[:5],
                    network_errors=network_errors[:5],
                    screenshot_ref=screenshot_ref,
                )

        except Exception as ex:
            duration = int((time.time() - t0) * 1000)
            return BrowserTestResult(
                test_name="Playwright Headless Browser Verification",
                status="failed",
                url_tested=demo_url,
                duration_ms=duration,
                details=f"Unexpected browser evaluation error: {str(ex)[:250]}",
                console_errors=console_errors[:5],
                network_errors=network_errors[:5],
            )


playwright_tester = PlaywrightTester()
