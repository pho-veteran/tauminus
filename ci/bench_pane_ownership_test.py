# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
import unittest
from bench_pane_ownership import coverage, intervals

class Intervals(unittest.TestCase):
    def test_nested_delivery_and_parse_count_once(self):
        spans=[["delivery",0,-1,8],["parse",0,1,7],["render",2,6,11],["frame",-1,4,4,2]]
        result=coverage(spans,0,10)
        self.assertEqual(result["observedUnionMs"],10)
        self.assertEqual(result["unobservedMs"],0)
        self.assertEqual(result["parseByPaneMs"],[6,0,0,0])
        self.assertEqual(result["renderByPaneMs"],[0,0,4,0])

    def test_gaps_are_unattributed_and_clipped_at_the_interval(self):
        self.assertEqual(intervals([(-2,1),(9,19)],0,11),3)
        self.assertEqual(coverage([],1,9)["unobservedMs"],8)

if __name__=="__main__":
    unittest.main()
