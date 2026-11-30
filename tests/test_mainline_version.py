"""The version current firmware reports, on every board and in the installer.

Bump MAINLINE together with include/sqe_build_info.h and the installer
profile. Published releases are guarded by test_public_release_1_*.py.
"""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAINLINE = 'v1.3.0-dev'


class MainlineVersionTests(unittest.TestCase):
    def test_every_board_reports_the_mainline_version(self):
        info = (ROOT/'include/sqe_build_info.h').read_text(encoding='utf-8')
        source = (ROOT/'src/main.cpp').read_text(encoding='utf-8')
        self.assertIn('#define SQE_FIRMWARE_VERSION "%s"' % MAINLINE, info)
        self.assertIn('#include "sqe_build_info.h"', source)
        for board in ('ESP32-C5-Waveshare-2.8', 'ESP32-2432S032R-ST7798', 'ESP32-S3'):
            self.assertIn('"BOOT,SquachEmit," SQE_FIRMWARE_VERSION ",%s' % board, source)
        self.assertEqual(source.count('"BOOT,SquachEmit," SQE_FIRMWARE_VERSION'), 3)

    def test_installer_profile_names_the_mainline_version(self):
        p = json.loads((ROOT/'tools/active_firmware_profile.json').read_text())
        self.assertEqual(p['scenario_count'], 369)
        self.assertEqual(len(json.loads((ROOT/'tests/cases.json').read_text())), 369)
        self.assertEqual(set(p['builds']), {'cyd32-st7798', 'c5-waveshare-28', 's3-devkit'})
        for board, record in p['builds'].items():
            with self.subTest(board=board):
                self.assertIn(MAINLINE, record['title'])
                self.assertIn(MAINLINE, record['version'])
                self.assertIn('369', record['summary'])
                self.assertIn('SHA-256', record['summary'])


if __name__ == '__main__':
    unittest.main()
