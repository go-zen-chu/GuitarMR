"""Tests for release_notes.py (run: python3 -m unittest discover -s .github/scripts)."""

import io
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout

import release_notes

TESTDATA = os.path.join(os.path.dirname(__file__), "testdata")


def testdata(name: str) -> str:
    """Returns the path of a file under testdata/."""
    return os.path.join(TESTDATA, name)


def pr(title: str, labels=None) -> dict:
    """Builds a minimal PR for the category tests."""
    return {"number": 1, "title": title, "url": "https://example.invalid/1", "labels": labels or []}


class MainTest(unittest.TestCase):
    def test_merged_prs_given_it_should_print_the_grouped_body_and_keep_the_summary(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = release_notes.main(
                ["--prs", testdata("prs.json"), "--previous-body", testdata("previous-body.md"), "--head", "0123456789abcdef"]
            )
        self.assertEqual(code, 0)
        with open(testdata("expected-body.md"), encoding="utf-8") as file:
            self.assertEqual(out.getvalue(), file.read())

    def test_a_file_that_is_not_a_pr_list_given_it_should_fail(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(release_notes.main(["--prs", testdata("previous-body.md")]), 1)

    def test_a_pr_without_a_url_given_it_should_fail(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(release_notes.main(["--prs", testdata("pr-without-url.json")]), 1)


class DescribeTest(unittest.TestCase):
    def test_a_body_with_a_why_section_given_it_should_describe_with_its_first_two_sentences(self):
        body = "## What\n\nChanged things.\n\n## Why\n\nOne. Two. Three.\n"
        self.assertEqual(release_notes.describe(body), "One. Two.")

    def test_a_body_without_headings_given_it_should_use_the_first_paragraph(self):
        self.assertEqual(release_notes.describe("Adds a script.\nIt runs.\n\nMore."), "Adds a script. It runs.")

    def test_no_body_given_it_should_describe_nothing(self):
        self.assertEqual(release_notes.describe(None), "")

    def test_a_long_paragraph_given_it_should_cut_it_with_an_ellipsis(self):
        text = release_notes.describe("x" * 1000)
        self.assertEqual(len(text), release_notes.DESCRIPTION_LIMIT)
        self.assertTrue(text.endswith("…"))


class DeviceChecksTest(unittest.TestCase):
    def test_a_device_check_section_given_it_should_return_only_its_unchecked_items(self):
        body = "## Tests\n\n- [ ] not a device item\n\n## 実機確認\n\n- [ ] open a score\n- [x] done already\n"
        self.assertEqual(release_notes.device_checks(body), ["open a score"])


class CategoryTest(unittest.TestCase):
    def test_a_fix_label_given_it_should_be_a_fix(self):
        self.assertEqual(release_notes.category(pr("tky: something", ["bug"])), release_notes.FIXES)

    def test_an_internal_label_given_it_should_be_internal(self):
        self.assertEqual(release_notes.category(pr("tky: something", ["internal"])), release_notes.INTERNAL)

    def test_a_ci_prefix_given_it_should_be_internal(self):
        self.assertEqual(release_notes.category(pr("ci: release train")), release_notes.INTERNAL)

    def test_a_title_naming_a_fix_given_it_should_be_a_fix(self):
        self.assertEqual(release_notes.category(pr("tky: fix the crash on undo")), release_notes.FIXES)

    def test_any_other_title_given_it_should_be_a_feature(self):
        self.assertEqual(release_notes.category(pr("Reading: tab one system at a time")), release_notes.FEATURES)


class KeptSummaryTest(unittest.TestCase):
    def test_no_previous_body_given_it_should_return_the_placeholder(self):
        self.assertEqual(release_notes.kept_summary(None), release_notes.SUMMARY_PLACEHOLDER)

    def test_an_empty_summary_given_it_should_return_the_placeholder(self):
        body = f"{release_notes.SUMMARY_START}\n\n{release_notes.SUMMARY_END}\n"
        self.assertEqual(release_notes.kept_summary(body), release_notes.SUMMARY_PLACEHOLDER)


if __name__ == "__main__":
    unittest.main()
