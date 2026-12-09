# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later

# Preserve the real release gates and their exit codes for every comparison.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'This comparison moves only the disposable GitHub runner profiles.'
}
$states = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP 'native-224-fixed-grid-profiles')
$results = New-Item -ItemType Directory -Force -Path bench-out
$executable = (Resolve-Path target/release/tauminus-desktop.exe).Path
$tools = (Resolve-Path target/release).Path
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $executable).Hash
$statuses = @()
function Save-Profile([string]$trial) {
  $saved = New-Item -ItemType Directory -Path (Join-Path $states $trial)
  foreach ($base in @($env:APPDATA, $env:LOCALAPPDATA)) {
    $root = (Resolve-Path -LiteralPath $base).Path
    $source = Join-Path $root 'io.github.kkloudtarus.tauminus'
    if (Test-Path -LiteralPath $source) {
      $absolute = (Resolve-Path -LiteralPath $source).Path
      if ($absolute -ne $source -or (Split-Path $absolute -Parent) -ne $root) {
        throw "Unexpected application profile location: $absolute"
      }
      Move-Item -LiteralPath $absolute -Destination (Join-Path $saved (Split-Path $root -Leaf))
    }
  }
}

Save-Profile 'preflight'
foreach ($trial in @('1-auto','2-dom','3-scoped','4-scoped','5-dom','6-auto')) {
  $kind = $trial.Split('-')[1]
  $out = New-Item -ItemType Directory -Path (Join-Path $results $trial)
  $env:TAUMINUS_GLYPH_RENDERER = $kind
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $executable).Hash -ne $hash) { throw "The release binary changed" }
  $env:TAUMINUS_GLYPH_DIR = $out.FullName
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $states "webview-$trial"
  $hash | Set-Content -Encoding utf8 "$out/binary.txt"
  git rev-parse HEAD | Set-Content -Encoding utf8 "$out/revisions.txt"
  pwsh ci/bench.ps1 $executable $tools $out.FullName
  $native = $LASTEXITCODE
  python -B ci/bench_editor.py $out.FullName
  $editor = $LASTEXITCODE
  python -B ci/native_editor_trace.py $out.FullName 100
  $sameRefresh = $LASTEXITCODE
  $trace = 1
  if (Test-Path -LiteralPath "$out/native-editor-frames.json") {
    python -B ci/native_editor_renderer_trace.py $out.FullName
    $trace = $LASTEXITCODE
  }
  if ($trace -eq 0) {
    node apps/desktop/scripts/native-editor-sources.mjs $out.FullName 'apps/desktop/dist/assets'
    $trace = $LASTEXITCODE
  }
  $status = [pscustomobject]@{trial=$trial;native=$native;editor=$editor;trace=$trace;sameRefresh=$sameRefresh}
  $statuses += $status
  $status | ConvertTo-Json | Set-Content -Encoding utf8 "$out/status.json"
  Save-Profile $trial
}
$statuses | ConvertTo-Json | Set-Content -Encoding utf8 "$results/comparison.json"
$statuses | Format-Table
python -B ci/native_editor_renderer_pair.py $results.FullName $env:GITHUB_SHA
if ($LASTEXITCODE) { exit $LASTEXITCODE }
if ($statuses | Where-Object { $_.native -ne 0 -or $_.editor -ne 0 -or $_.trace -ne 0 }) {
  exit 1
}
