$root = (Get-Location).Path
$stage = Join-Path $env:TEMP "zs-asar-stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
foreach ($f in @("main.js","preload.js","widget.html","settings.html","assistant.html","panel.html","panel.js","package.json")) {
  Copy-Item (Join-Path $root $f) $stage
}
Copy-Item (Join-Path $root "assets") $stage -Recurse
Copy-Item (Join-Path $root "scripts") $stage -Recurse
New-Item -ItemType Directory -Path (Join-Path $stage "node_modules") | Out-Null
Copy-Item (Join-Path $root "node_modules\ws") (Join-Path $stage "node_modules\ws") -Recurse
npx asar pack $stage (Join-Path $root "dist\win-unpacked\resources\app.asar") --unpack-dir preload.js
Write-Output "asar packed"
Get-Item (Join-Path $root "dist\win-unpacked\resources\app.asar") | Select-Object Length,LastWriteTime
