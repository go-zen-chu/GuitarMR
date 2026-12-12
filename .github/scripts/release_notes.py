"""Writes the body of the standing "Release: preview-release -> main" PR.

The body summarizes every PR merged into preview-release since the last
release: grouped into features, fixes and internal changes, each with its
title, link and a short description from the PR's own body, followed by the
device checks those PRs asked for. A summary written by hand between the
summary markers of the previous body is kept.

Usage: release_notes.py --prs prs.json [--previous-body body.md] [--head SHA]
prs.json is a JSON array of {number, title, url, body, labels: [name]}.
"""

import argparse
import json
import re
import sys
from typing import Dict, List, Optional

SUMMARY_START = "<!-- summary:start -->"
SUMMARY_END = "<!-- summary:end -->"
SUMMARY_PLACEHOLDER = (
    "_No summary yet: an agent writes one here in English (3-6 bullets: what the release brings "
    "for the user, notable risks, what to check on a device) before the release is merged. "
    "The workflow keeps whatever is between the summary markers._"
)

FEATURES = "Features"
FIXES = "Fixes"
INTERNAL = "Internal"
CATEGORIES = (FEATURES, FIXES, INTERNAL)

INTERNAL_LABELS = {"internal", "ci", "docs", "chore", "dependencies"}
FIX_LABELS = {"fix", "bug"}
INTERNAL_PREFIXES = {"ci", "docs", "build", "chore", "deps", "test", "tests", "release", "workflow"}
FIX_WORDS = re.compile(r"\b(fix|fixes|fixed|bug|crash|regression)\b", re.IGNORECASE)

DESCRIPTION_HEADINGS = re.compile(r"^(why|summary|概要|背景)\b", re.IGNORECASE)
DEVICE_HEADINGS = re.compile(r"(device|on-device|実機|端末)", re.IGNORECASE)
DESCRIPTION_LIMIT = 280


def sections(body: str) -> Dict[str, List[str]]:
    """Splits a Markdown body into its "## " sections; text before the first heading is under ""."""
    result: Dict[str, List[str]] = {"": []}
    current = ""
    for line in body.splitlines():
        heading = re.match(r"^#{1,3}\s+(.*?)\s*$", line)
        if heading:
            current = heading.group(1)
            result.setdefault(current, [])
            continue
        result[current].append(line)
    return result


def first_paragraph(lines: List[str]) -> str:
    """Returns the first prose paragraph of the lines, joined into one line."""
    paragraph: List[str] = []
    for line in lines:
        text = line.strip()
        if not text:
            if paragraph:
                break
            continue
        if text.startswith(("<!--", "🤖", "```", "|")):
            if paragraph:
                break
            continue
        paragraph.append(re.sub(r"^[-*]\s+", "", text))
    return " ".join(paragraph)


def shorten(text: str, limit: int = DESCRIPTION_LIMIT) -> str:
    """Cuts the text to at most two sentences and the limit, ending with an ellipsis when cut."""
    sentences = re.split(r"(?<=[.!?。])\s+", text)
    short = " ".join(sentences[:2])
    if len(short) > limit:
        short = short[: limit - 1].rstrip() + "…"
    return short


def describe(body: Optional[str]) -> str:
    """Returns a one-to-two sentence description of a PR: its "Why"/"Summary" section, else its first paragraph."""
    parts = sections(body or "")
    for heading, lines in parts.items():
        if heading and DESCRIPTION_HEADINGS.match(heading):
            text = first_paragraph(lines)
            if text:
                return shorten(text)
    for lines in parts.values():
        text = first_paragraph(lines)
        if text:
            return shorten(text)
    return ""


def device_checks(body: Optional[str]) -> List[str]:
    """Returns the unchecked checklist items under the PR's device check headings."""
    checks: List[str] = []
    for heading, lines in sections(body or "").items():
        if not DEVICE_HEADINGS.search(heading):
            continue
        for line in lines:
            item = re.match(r"^\s*[-*]\s+\[ \]\s+(.*\S)", line)
            if item:
                checks.append(item.group(1))
    return checks


def category(pr: dict) -> str:
    """Puts a PR into features, fixes or internal changes by its labels, else by its title."""
    labels = {name.lower() for name in pr.get("labels", [])}
    if labels & FIX_LABELS:
        return FIXES
    if labels & INTERNAL_LABELS:
        return INTERNAL
    title = pr.get("title", "")
    prefix = title.split(":", 1)[0].strip().lower() if ":" in title else ""
    if prefix in INTERNAL_PREFIXES:
        return INTERNAL
    if FIX_WORDS.search(title):
        return FIXES
    return FEATURES


def kept_summary(previous_body: Optional[str]) -> str:
    """Returns the summary written between the markers of the previous body, or the placeholder."""
    if previous_body:
        found = re.search(re.escape(SUMMARY_START) + r"\n?(.*?)\n?" + re.escape(SUMMARY_END), previous_body, re.DOTALL)
        if found and found.group(1).strip():
            return found.group(1).strip()
    return SUMMARY_PLACEHOLDER


def render(prs: List[dict], previous_body: Optional[str], head: Optional[str]) -> str:
    """Renders the release PR body for the PRs, oldest first within each group."""
    ordered = sorted(prs, key=lambda pr: pr["number"])
    lines = [SUMMARY_START, kept_summary(previous_body), SUMMARY_END, ""]
    lines.append(f"## Included PRs ({len(ordered)})")
    for name in CATEGORIES:
        group = [pr for pr in ordered if category(pr) == name]
        if not group:
            continue
        lines += ["", f"### {name}", ""]
        for pr in group:
            lines.append(f"- [#{pr['number']} {pr['title']}]({pr['url']})")
            description = describe(pr.get("body"))
            if description:
                lines.append(f"  {description}")
    checks = [(pr, check) for pr in ordered for check in device_checks(pr.get("body"))]
    lines += ["", "## Check on a device", ""]
    if checks:
        lines += [f"- [ ] {check} (#{pr['number']})" for pr, check in checks]
    else:
        lines.append("Nothing was asked for by the included PRs.")
    lines += [
        "",
        "---",
        "Updated by the release-train workflow on each push to `preview-release`"
        + (f" (at {head[:7]})" if head else "")
        + ". Only the owner merges this PR, with a merge commit.",
    ]
    return "\n".join(lines) + "\n"


def parse_args(argv: List[str]) -> argparse.Namespace:
    """Parses the command line."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--prs", required=True, help="JSON array of the merged PRs")
    parser.add_argument("--previous-body", help="the current body of the release PR, if it is open")
    parser.add_argument("--head", help="the preview-release commit the body describes")
    return parser.parse_args(argv)


def load_prs(path: str) -> List[dict]:
    """Reads and validates the PR list."""
    with open(path, encoding="utf-8") as file:
        prs = json.load(file)
    if not isinstance(prs, list):
        raise ValueError(f"{path}: expected a JSON array of PRs")
    for pr in prs:
        if not isinstance(pr, dict) or not all(key in pr for key in ("number", "title", "url")):
            raise ValueError(f"{path}: every PR needs number, title and url: {pr!r}")
    return prs


def main(argv: List[str]) -> int:
    """Prints the release PR body."""
    args = parse_args(argv)
    try:
        prs = load_prs(args.prs)
        previous = None
        if args.previous_body:
            with open(args.previous_body, encoding="utf-8") as file:
                previous = file.read()
    except (OSError, ValueError) as error:
        print(f"release_notes: {error}", file=sys.stderr)
        return 1
    sys.stdout.write(render(prs, previous, args.head))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
