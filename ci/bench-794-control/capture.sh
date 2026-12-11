#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Run from a dedicated Mac GUI account. Usage: bash capture.sh LOCAL_REPOSITORY NEW_RAW_DIRECTORY
set -euo pipefail
[[ $# == 2 && $(uname -s) == Darwin ]] || { echo "Usage on macOS: bash capture.sh LOCAL_REPOSITORY NEW_RAW_DIRECTORY" >&2; exit 2; }
kit=$(cd "$(dirname "$0")" && pwd -P)
repo=$(cd "$1" && pwd -P)
raw_parent=$(cd "$(dirname "$2")" && pwd -P)
raw="$raw_parent/$(basename "$2")"
control=71ce65278db46ad3a4e2d8f017e4b3cf1ade0487
case "$raw/" in "$repo/"*|"$kit/"*) echo "Choose a new raw directory outside the checkout and kit" >&2; exit 2;; esac
git -C "$repo" cat-file -e "$control^{commit}"
id=io.github.kkloudtarus.tauminus
profiles=()
for folder in "$HOME/Library/Application Support" "$HOME/Library/WebKit" "$HOME/Library/Caches" "$HOME/Library/Saved Application State"; do
  profiles+=("$folder/$id" "$folder/$id.savedState")
done
for path in "${profiles[@]}"; do
  if [[ -e "$path" || -L "$path" ]]; then
    echo "Existing Tauminus data at $path. Choose a disposable macOS account with a fresh app profile." >&2
    exit 2
  fi
done
mkdir "$raw"
work=$(mktemp -d "${TMPDIR:-/tmp}/tauminus-794.XXXXXXXX")
printf 'Private build and profile directory: %s\n' "$work"
git clone --local --no-checkout "$repo" "$work/source"
src="$work/source"
git -C "$src" checkout --detach "$control"
cp "$kit/control.json" "$kit/control-metrics.patch" "$raw/"
expected_patch=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["overlaySHA256"])' "$raw/control.json")
expected_tree=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["measurementTree"])' "$raw/control.json")
test "$(shasum -a 256 "$raw/control-metrics.patch" | cut -d' ' -f1)" = "$expected_patch"
git -C "$src" apply --index --check "$raw/control-metrics.patch"
git -C "$src" apply --index "$raw/control-metrics.patch"
test "$(git -C "$src" write-tree)" = "$expected_tree"
git -C "$src" diff --cached --name-only "$control" > "$raw/source-delta.txt"
cp "$src/ci/bench_summary.py" "$raw/"
cd "$src"
# Check the native display before compiling. ci/bench.sh repeats this sample before each launch.
{ uname -m; xcrun swift ci/bench_display.swift; } > "$raw/preflight-display.txt"
python3 - "$raw/preflight-display.txt" <<'PY'
import pathlib, re, sys
text = pathlib.Path(sys.argv[1]).read_text()
mode = re.search(r"CoreGraphics mode: \d+ x \d+, reported refresh: ([\d.]+) Hz", text)
clock = re.search(r"Native display-link cadence: ([\d.]+) Hz \((\d+) intervals in ([\d.]+) s\)", text)
if not mode or not clock:
    sys.exit("Missing CoreGraphics mode or native display-link cadence")
hz, intervals, seconds = float(clock[1]), int(clock[2]), float(clock[3])
if (float(mode[1]) != 0 and not 59.5 <= float(mode[1]) <= 60.5) or not 59.5 <= hz <= 60.5 or intervals < 90 or seconds <= 0 or abs(intervals / seconds - hz) >= 0.1:
    sys.exit("Display did not measure 60 Hz")
PY
test "$(pnpm --version)" = 12.14.0
test "$(rustc --version | cut -d' ' -f2)" = 1.99.1
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) process.exit(1)'
{ sw_vers; uname -m; rustc --version; node --version; pnpm --version; } > "$raw/host.txt"
pnpm install --frozen-lockfile
unset VITE_TAUMINUS_BENCH_SESSION_LOAD TAUMINUS_BENCH_PROFILE TAUMINUS_BENCH_ECHO_PAINT TAUMINUS_BENCH_INPUT_PRIORITY
export VITE_TAUMINUS_BENCH=1
mkdir -p "$work/bin/dom" "$work/bin/webgl"
for renderer in dom webgl; do
  export VITE_TAUMINUS_RENDERER=$renderer
  if [[ "$renderer" == webgl ]]; then export VITE_TAUMINUS_RENDERER=auto; fi
  pnpm --filter @tauminus/desktop exec vite build
  # Build roots are separate so that Tauri embeds the correct frontend in both executables.
  export CARGO_TARGET_DIR="$work/target-$renderer"
  cargo build --release --locked -p tauminus-desktop --features tauri/custom-protocol,bench-session-load,bench-terminal-trace
  cp "$CARGO_TARGET_DIR/release/tauminus-desktop" "$work/bin/$renderer/"
  if [[ "$renderer" == dom ]]; then
    cargo build --release --locked -p xtask
    cp "$CARGO_TARGET_DIR/release/xtask" "$work/bin/"
  fi
done
( cd "$work/bin"; shasum -a 256 dom/tauminus-desktop webgl/tauminus-desktop xtask ) > "$raw/packages.sha256"
test "$(git write-tree)" = "$expected_tree"
git diff --exit-code -- .
uuidgen > "$raw/run-id"
batch=$(cat "$raw/run-id")
for order in dom-first webgl-first; do
  renderers=(dom webgl)
  if [[ "$order" == webgl-first ]]; then renderers=(webgl dom); fi
  position=0
  for renderer in "${renderers[@]}"; do
    position=$((position+1))
    folder="$raw/$order/$position-$renderer"
    mkdir -p "$folder"
    ( cd "$work/bin"; shasum -a 256 -c "$raw/packages.sha256" )
    digest=$(shasum -a 256 "$work/bin/$renderer/tauminus-desktop" | cut -d' ' -f1)
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$batch" "$control" "$expected_tree" "$order" "$position" "$renderer" "$digest" > "$folder/launch.tsv"
    code=0
    bash ci/bench.sh "$work/bin/$renderer/tauminus-desktop" "$work/bin" "$folder" || code=$?
    printf '%s\n' "$code" > "$folder/terminal.exit"
    # Move only data created by this isolated run. Private artifacts stay outside the raw results.
    saved="$work/profiles/$order-$position"
    mkdir -p "$saved"
    slot=0
    for path in "${profiles[@]}"; do
      slot=$((slot+1))
      if [[ -e "$path" || -L "$path" ]]; then mv "$path" "$saved/$slot"; fi
    done
  done
done
python3 -B "$kit/replay.py" "$raw" > "$raw/paired.json"
