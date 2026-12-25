"""Guard the published v1.2.0 release workflow, notes and README links.

The version current firmware reports is checked in test_mainline_version.py."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = 'v1.2.0'
TAGS = ('CYD32-ST7798', 'WAVESHARE-C5-28', 'ESP32-S3')


class PublicReleaseV12Tests(unittest.TestCase):
    def test_release_ci_gate_and_board_archives(self):
        f = (ROOT/'.github/workflows/release-v1.2.yml').read_text()
        self.assertIn('Publish SquachEmit v1.2.0', f)
        self.assertIn("github.event.workflow_run.conclusion == 'success'", f)
        self.assertIn("github.event.workflow_run.event == 'push'", f)
        self.assertIn("github.event.workflow_run.head_branch == 'main'", f)
        self.assertIn('head_repository.full_name == github.repository', f)
        self.assertIn('if gh release view v1.2.0', f)
        self.assertIn('test "$SOURCE_SHA" = "$(gh api repos/$REPO/commits/main --jq .sha)"', f)
        self.assertIn('grep -q \'#define SQE_FIRMWARE_VERSION "v1.2.0"\' include/sqe_build_info.h', f)
        self.assertIn('--target "$SOURCE_SHA"', f)
        self.assertIn('gh release create v1.2.0', f)
        self.assertIn('--latest', f)
        self.assertIn('--notes-file docs/RELEASE_V1.2.0.md', f)
        self.assertIn('SquachEmit-v1.2.0-SHA256SUMS.txt', f)
        self.assertNotIn('v1.1.0', f)
        for tag in TAGS:
            self.assertIn('SquachEmit-v1.2.0-369Cases-', f)
            self.assertIn(tag, f)
        for artifact in ('squachemit-cyd32-st7798-firmware-unverified',
                         'squachemit-waveshare-c5-28-firmware-unverified',
                         'squachemit-esp32s3-firmware-unverified'):
            self.assertIn(artifact, f)

    def test_release_notes_and_readme_are_current(self):
        notes = (ROOT/'docs/RELEASE_V1.2.0.md').read_text()
        readme = (ROOT/'README.md').read_text()
        for text in ('v1.2.0', '369', 'What Changed', 'SHA256SUMS', 'change once',
                     'not physically verified'):
            self.assertIn(text, notes)
        for name in TAGS:
            self.assertIn('SquachEmit-v1.2.0-369Cases-%s.zip' % name, notes)
        self.assertIn('v1.2.0 Public Release', readme)
        self.assertIn('releases/tag/v1.2.0', readme)
        self.assertIn('docs/RELEASE_V1.2.0.md', readme)
        self.assertIn('**VERSION** and **WHAT CHANGED**', readme)
        self.assertNotIn('v1.2.0-dev', readme)


if __name__ == '__main__':
    unittest.main()
