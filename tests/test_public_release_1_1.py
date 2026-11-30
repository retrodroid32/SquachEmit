"""Guard the published v1.1.0 release workflow and notes (kept for history)."""
import re
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
VERSION='v1.1.0'          # last public release (tag, workflow, notes)
TAGS=('CYD32-ST7798','WAVESHARE-C5-28','ESP32-S3')


class PublicReleaseTests(unittest.TestCase):
    def test_release_ci_gate_and_board_archives(self):
        f=(ROOT/'.github/workflows/release-v1.1.yml').read_text()
        self.assertIn('Publish SquachEmit v1.1.0',f)
        self.assertIn("github.event.workflow_run.conclusion == 'success'",f)
        self.assertIn("github.event.workflow_run.event == 'push'",f)
        self.assertIn("github.event.workflow_run.head_branch == 'main'",f)
        self.assertIn('head_repository.full_name == github.repository',f)
        self.assertIn('test "$SOURCE_SHA" = "$(gh api repos/$REPO/commits/main --jq .sha)"',f)
        self.assertIn('--target "$SOURCE_SHA"',f)
        self.assertIn('gh release create v1.1.0',f)
        self.assertIn('--latest',f)
        self.assertIn('--notes-file docs/RELEASE_V1.1.0.md',f)
        self.assertIn('SquachEmit-v1.1.0-SHA256SUMS.txt',f)
        for tag in TAGS:
            self.assertIn(tag,f)
        for artifact in ('squachemit-cyd32-st7798-firmware-unverified',
                         'squachemit-waveshare-c5-28-firmware-unverified',
                         'squachemit-esp32s3-firmware-unverified'):
            self.assertIn(artifact,f)

    def test_release_notes_are_kept_and_linked(self):
        notes=(ROOT/'docs/RELEASE_V1.1.0.md').read_text()
        readme=(ROOT/'README.md').read_text()
        self.assertIn('v1.1.0',notes)
        self.assertIn('172',notes)
        self.assertIn('What Changed',notes)
        self.assertIn('SHA256SUMS',notes)
        self.assertIn('3–30',notes)
        self.assertIn('docs/RELEASE_V1.1.0.md',readme)

if __name__=='__main__':
    unittest.main()
