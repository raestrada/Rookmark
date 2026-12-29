#!/usr/bin/env python3
"""Embed editorial illustrations into an HTML dossier and export a PDF via headless Chrome/Edge."""

from __future__ import annotations

import argparse
import base64
import mimetypes
import shutil
# subprocess is only used with fixed argv lists below.
import subprocess  # nosec B404
import sys
from pathlib import Path


def image_to_data_uri(path: Path) -> str:
    if not path.exists():
        raise FileNotFoundError(f"Image not found: {path}")
    mime, _ = mimetypes.guess_type(path.name)
    if not mime:
        mime = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def find_browser() -> str:
    candidates = [
        # Windows
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        # macOS
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        # Linux / WSL
        shutil.which("google-chrome"),
        shutil.which("chromium"),
        shutil.which("chromium-browser"),
        shutil.which("microsoft-edge"),
    ]
    for cand in candidates:
        if cand and Path(cand).exists():
            return str(cand)
    raise RuntimeError("No headless Chrome/Chromium/Edge browser found.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Render an HTML coach dossier to PDF via headless browser.")
    parser.add_argument("--html", required=True, help="Path to filled HTML dossier file")
    parser.add_argument("--cover", help="Optional path to cover illustration image (replaces __COVER_URI__)")
    parser.add_argument("--vignette", help="Optional path to vignette illustration image (replaces __VIGNETTE_URI__)")
    parser.add_argument("--out", required=True, help="Output PDF file path")
    parser.add_argument("--copy", help="Optional second destination path for a backup copy of the PDF")
    args = parser.parse_args()

    html_path = Path(args.html).resolve()
    if not html_path.exists():
        raise FileNotFoundError(f"HTML file not found: {html_path}")

    content = html_path.read_text(encoding="utf-8")
    if args.cover:
        content = content.replace("__COVER_URI__", image_to_data_uri(Path(args.cover).resolve()))
    if args.vignette:
        content = content.replace("__VIGNETTE_URI__", image_to_data_uri(Path(args.vignette).resolve()))

    if "__COVER_URI__" in content or "__VIGNETTE_URI__" in content:
        print("WARNING: Unreplaced __COVER_URI__ or __VIGNETTE_URI__ placeholder remains in HTML.", file=sys.stderr)

    out_pdf = Path(args.out).resolve()
    out_pdf.parent.mkdir(parents=True, exist_ok=True)

    embedded_html = out_pdf.parent / f".{out_pdf.stem}_embedded.html"
    try:
        embedded_html.write_text(content, encoding="utf-8")
        browser = find_browser()
        # Browser comes from a fixed allow-list; argv list, no shell=True.
        res = subprocess.run(  # nosec B603
            [  # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
                browser,
                "--headless=new",
                "--disable-gpu",
                "--no-pdf-header-footer",
                f"--print-to-pdf={out_pdf}",
                embedded_html.as_uri(),
            ],
            capture_output=True,
            text=True,
            timeout=90,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Browser exited with code {res.returncode}: {res.stderr.strip()}")
    finally:
        if embedded_html.exists():
            embedded_html.unlink()

    if not out_pdf.exists() or out_pdf.stat().st_size == 0:
        raise RuntimeError(f"PDF was not generated or is empty: {out_pdf}")

    print(f"PDF created: {out_pdf} ({out_pdf.stat().st_size:,} bytes)")
    if args.copy:
        copy_path = Path(args.copy).resolve()
        copy_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_pdf, copy_path)
        print(f"PDF copied : {copy_path} ({copy_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
