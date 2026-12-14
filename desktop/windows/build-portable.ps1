param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (Test-Path -LiteralPath $Destination) { throw 'Destination already exists; choose a fresh directory.' }
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$version = & $node --version
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v24\.') { throw 'Node.js 24 build runtime required.' }
New-Item -ItemType Directory -Path $Destination | Out-Null
$dest = (Resolve-Path $Destination).Path
New-Item -ItemType Directory -Path (Join-Path $dest 'scripts'),(Join-Path $dest 'runtime') | Out-Null
# Use the same explicit runtime file allowlist as the tested Docker workspace.
foreach ($line in Get-Content -LiteralPath (Join-Path $root '.dockerignore')) {
  if ($line -match '^!scripts/([A-Za-z0-9._-]+\.(mjs|js|css|py))$') {
    $name = $Matches[1]
    Copy-Item -LiteralPath (Join-Path $root "scripts/$name") -Destination (Join-Path $dest "scripts/$name")
  }
}
foreach ($name in @('start-native.mjs','start-content-os.cmd','README.md')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dest
}
Copy-Item -LiteralPath $node -Destination (Join-Path $dest 'runtime/node.exe')
$license = Join-Path (Split-Path $node -Parent) 'LICENSE'
if (!(Test-Path -LiteralPath $license)) { throw 'Node runtime distribution license is missing.' }
Copy-Item -LiteralPath $license -Destination (Join-Path $dest 'runtime/LICENSE')
Set-Content -LiteralPath (Join-Path $dest 'runtime/VERSION.txt') -Value $version -Encoding ascii
# Never copy developer data, provider keys, existing session files or environments.
$manifest = Get-ChildItem -LiteralPath $dest -File -Recurse | Sort-Object FullName | ForEach-Object {
  $rel = $_.FullName.Substring($dest.Length + 1).Replace('\','/')
  '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(),$rel
}
Set-Content -LiteralPath (Join-Path $dest 'SHA256SUMS.txt') -Value $manifest -Encoding ascii
Write-Host "Prepared Windows x64 workspace preview with Node $version"
