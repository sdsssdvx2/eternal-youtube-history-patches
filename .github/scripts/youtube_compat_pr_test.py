#!/usr/bin/env python3
"""Self-test for youtube_compat_pr.py. Run: python3 .github/scripts/youtube_compat_pr_test.py"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import youtube_compat_pr as m  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
PATCH = REPO / "patches/src/main/kotlin/app/eternal/patches/youtube/history/EternalHistoryPatch.kt"
SCRIPT = Path(__file__).resolve().parent / "youtube_compat_pr.py"

MORPHE = """
        targets = listOf(
            AppTarget(
                version = "21.47.483",
                minSdk = 29,
                isExperimental = true
            ),
            AppTarget(
                version = "21.36.100",
                minSdk = 29
            ),
            AppTarget(
                version = "21.23.492", // Last version for Android 9.0
                minSdk = 28
            )
        )
"""


class Tests(unittest.TestCase):
    def test_first_stable_skips_experimental(self):
        self.assertEqual(m.morphe_first_stable(MORPHE), ("21.36.100", 29))

    def test_no_stable_fails(self):
        with self.assertRaises(ValueError):
            m.morphe_first_stable('AppTarget(\n version = "1.2.3",\n minSdk = 29,\n isExperimental = true\n)')

    def test_real_file_parses(self):
        targets = m.eternal_targets(PATCH.read_text(encoding="utf-8"))
        self.assertTrue(targets)

    def test_add_keeps_everything_else(self):
        text = PATCH.read_text(encoding="utf-8")
        before = m.eternal_targets(text)
        updated = m.add_target(text, "99.1.2", 30)
        after = m.eternal_targets(updated)
        self.assertEqual(after[0], ("99.1.2", 30))
        self.assertEqual(sorted(after), sorted(before + [("99.1.2", 30)]))
        start, end = m.block_bounds(text)
        new_start, new_end = m.block_bounds(updated)
        self.assertEqual(updated[:new_start], text[:start])
        self.assertEqual(updated[new_end:], text[end:])

    def test_add_sorts_by_version(self):
        text = PATCH.read_text(encoding="utf-8")
        versions = [v for v, _ in m.eternal_targets(m.add_target(text, "21.29.1", 29))]
        self.assertEqual(versions, sorted(versions, key=m.version_key, reverse=True))

    def test_add_existing_refused(self):
        text = PATCH.read_text(encoding="utf-8")
        existing = m.eternal_targets(text)[0][0]
        with self.assertRaises(ValueError):
            m.add_target(text, existing, 29)

    def test_bad_inputs_refused(self):
        text = PATCH.read_text(encoding="utf-8")
        for version in ("", "21", "21.x.1", '21.1"); evil("'):
            with self.assertRaises(ValueError):
                m.add_target(text, version, 29)
        with self.assertRaises(ValueError):
            m.add_target(text, "99.1.2", 5)
        with self.assertRaises(ValueError):
            m.add_target(text.replace(m.END, ""), "99.1.2", 29)

    def test_cli_failure_leaves_file_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "p.kt"
            original = PATCH.read_text(encoding="utf-8")
            path.write_text(original, encoding="utf-8")
            existing = m.eternal_targets(original)[0][0]
            result = subprocess.run([sys.executable, str(SCRIPT), "add", str(path), existing, "29"],
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(path.read_text(encoding="utf-8"), original)
            result = subprocess.run([sys.executable, str(SCRIPT), "has", str(path), "99.1.2"],
                                    capture_output=True, text=True)
            self.assertEqual(result.stdout.strip(), "missing")
            subprocess.run([sys.executable, str(SCRIPT), "add", str(path), "99.1.2", "29"], check=True,
                           capture_output=True)
            result = subprocess.run([sys.executable, str(SCRIPT), "has", str(path), "99.1.2"],
                                    capture_output=True, text=True)
            self.assertEqual(result.stdout.strip(), "present")


if __name__ == "__main__":
    unittest.main(verbosity=2)
