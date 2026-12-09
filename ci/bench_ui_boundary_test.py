# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

import unittest
from bench_ui_boundary import phase_bounds

class PhaseBounds(unittest.TestCase):
    def test_bounds_include_both_queues(self):
        self.assertEqual(phase_bounds(20,30,32,161,(100,101)),{"dispatchToNativeUiMs":[10,12],"nativeUiToWebCallbackMs":[28,31]})

    def test_no_shared_clock_window(self):
        self.assertIsNone(phase_bounds(20,30,32,161,None))

    def test_wide_bracket_can_include_the_web_callback(self):
        self.assertEqual(phase_bounds(20,25,50,145,(100,100))["nativeUiToWebCallbackMs"],[-5,20])

if __name__ == "__main__":
    unittest.main()
