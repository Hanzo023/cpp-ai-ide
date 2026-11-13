import os
import sys
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
from google import genai
from google.genai import types

TARGET_URL = os.getenv("TARGET_URL", "https://cpp-ai-ide.onrender.com")
REPORT_FILE = "bug_report.md"

IGNORE_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}


def get_repo_files() -> list[str]:
    """Collects repository file paths so Gemini can map bugs to real files."""
    files = []
    for root, dirs, filenames in os.walk("."):
        dirs[:] = [d for d in dirs if d not in IGNORE_DIRS]
        for f in filenames:
            rel_path = os.path.relpath(os.path.join(root, f), ".")
            files.append(rel_path)
    return sorted(files)[:200]


def run_browser_audit(url: str) -> list[dict]:
    """Runs headless Chromium to capture runtime, console, network, and DOM bugs."""
    captured_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        # a) Uncaught page exceptions
        page.on(
            "pageerror",
            lambda exc: captured_errors.append({
                "type": "uncaught_page_exception",
                "message": str(exc),
                "url": page.url,
            }),
        )

        # b) Console errors
        def handle_console(msg):
            if msg.type == "error":
                captured_errors.append({
                    "type": "console_error",
                    "message": msg.text,
                    "location": str(msg.location),
                    "url": page.url,
                })

        page.on("console", handle_console)

        # c) Failed network responses (status >= 400)
        def handle_response(res):
            if res.status >= 400:
                captured_errors.append({
                    "type": "network_failure",
                    "status": res.status,
                    "method": res.request.method,
                    "request_url": res.url,
                    "page_url": page.url,
                })

        page.on("response", handle_response)

        try:
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(3000)
        except Exception as e:
            captured_errors.append({
                "type": "navigation_failure",
                "message": f"Failed to load {url}: {str(e)}",
            })
            browser.close()
            return captured_errors

        # Check for broken or empty links
        links = page.locator("a:visible").all()
        for link in links:
            href = link.get_attribute("href")
            text = (link.inner_text() or "").strip()[:40]
            if href in (None, "", "#", "javascript:void(0)"):
                captured_errors.append({
                    "type": "dead_link",
                    "element_text": text,
                    "href": href,
                    "url": page.url,
                })

        # Check for mobile horizontal overflow bug
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(500)
        has_overflow = page.evaluate(
            "document.documentElement.scrollWidth > document.documentElement.clientWidth"
        )
        if has_overflow:
            captured_errors.append({
                "type": "mobile_layout_overflow",
                "viewport": "390x844",
                "message": "Horizontal scroll overflow detected on mobile viewport.",
                "url": page.url,
            })

        browser.close()

    return captured_errors


def generate_bug_report(errors: list[dict], repo_files: list[str]) -> str:
    """Calls Gemini to generate bug_report.md with a copy-paste prompt for the coding agent."""
    if not os.environ.get("GEMINI_API_KEY"):
        raise RuntimeError("GEMINI_API_KEY environment variable is missing.")

    client = genai.Client()

    prompt = f"""
You are a Principal QA & Debugging Architect. Analyze the following live failures captured on `{TARGET_URL}` and output a clean Markdown report.

### REPOSITORY FILE TREE
{json.dumps(repo_files, indent=2)}

### CAPTURED LIVE FAILURES
{json.dumps(errors, indent=2)}

### OUTPUT FORMAT REQUIREMENTS
Output ONLY valid Markdown containing these exact two sections:

## Bug Summary
Provide a concise, plain-English breakdown of each bug, the affected URLs/elements, and its severity (Critical / High / Medium / Low).

## Copy-Paste Fix Prompt
Provide a SINGLE fenced markdown code block (```text ... ```) containing a ready-to-paste prompt engineered for an AI coding agent. Inside that code block, include:
1. Exact console errors, stack traces, and failing network URLs/status codes.
2. Suspected files from the repository file tree above.
3. Likely root cause analysis.
4. Strict instructions to locate the offending code, fix the root cause without breaking existing features, and verify the fix.
"""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            temperature=0.2,
        ),
    )
    return response.text


def main():
    print(f"🔍 Auditing {TARGET_URL}...")
    errors = run_browser_audit(TARGET_URL)

    if not errors:
        print("✅ No bugs detected.")
        sys.exit(0)

    print(f"⚠️ Detected {len(errors)} issue(s). Generating AI bug report...")
    repo_files = get_repo_files()
    report_md = generate_bug_report(errors, repo_files)

    Path(REPORT_FILE).write_text(report_md, encoding="utf-8")
    print(f"📄 Saved report to {REPORT_FILE}")

    # Also write to GitHub Actions Job Summary for instant 1-click copy-paste
    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a", encoding="utf-8") as f:
            f.write(report_md + "\n")

    # Exit non-zero so GitHub Actions notifies you that a bug was caught
    sys.exit(1)


if __name__ == "__main__":
    main()
