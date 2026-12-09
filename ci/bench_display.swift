// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import AppKit
import CoreGraphics
import QuartzCore

// Sample the runner's main display before starting the benchmark.
@available(macOS 14, *)
final class DisplaySample: NSObject {
    var timestamps: [CFTimeInterval] = []

    @objc func tick(_ link: CADisplayLink) {
        timestamps.append(link.timestamp)
    }
}

let display = CGMainDisplayID()
if let mode = CGDisplayCopyDisplayMode(display) {
    print("CoreGraphics mode: \(mode.width) x \(mode.height), reported refresh: \(mode.refreshRate) Hz")
}

if #available(macOS 14, *), let screen = NSScreen.screens.first {
    let sample = DisplaySample()
    let link = screen.displayLink(target: sample, selector: #selector(DisplaySample.tick(_:)))
    link.add(to: .main, forMode: .default)
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 2))
    link.invalidate()
    if let first = sample.timestamps.first, let last = sample.timestamps.last, last > first {
        let intervals = sample.timestamps.count - 1
        let hz = Double(intervals) / (last - first)
        print(String(format: "Native display-link cadence: %.3f Hz (%d intervals in %.3f s)", hz, intervals, last - first))
    } else {
        print("Native display-link cadence unavailable: fewer than two distinct timestamps")
    }
}
