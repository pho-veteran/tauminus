# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Check the exact release executable on this runner before the full workload.
$ErrorActionPreference = 'Stop'
$out = New-Item -ItemType Directory -Force bench-out/preflight
$env:TAUMINUS_GLYPH_DIR = $out.FullName
$env:TAUMINUS_GLYPH_PROBE = '1'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:RUNNER_TEMP native224-probe-profile
$app = Start-Process -FilePath target/release/tauminus-desktop.exe -PassThru -WindowStyle Hidden -RedirectStandardError "$out/app.log"
try {
  $until = (Get-Date).AddSeconds(90)
  while (-not (Test-Path "$out/native-editor-capture.json") -and -not (Test-Path "$out/native-editor-error.txt") -and -not $app.HasExited -and (Get-Date) -lt $until) {
    Start-Sleep -Milliseconds 250
  }
  if (Test-Path "$out/native-editor-error.txt") { throw (Get-Content -Raw "$out/native-editor-error.txt") }
  if (-not (Test-Path "$out/native-editor-capture.json")) { throw 'Native executable never completed the preflight' }
  python -B ci/native_editor_trace.py $out.FullName 8
  if ($LASTEXITCODE) { throw 'Native preflight could not prove the edited glyph and its presentation' }
} finally {
  if (-not $app.HasExited) { Stop-Process -Id $app.Id -Force }
  Remove-Item Env:TAUMINUS_GLYPH_PROBE,Env:WEBVIEW2_USER_DATA_FOLDER,Env:TAUMINUS_GLYPH_DIR -ErrorAction SilentlyContinue
}
