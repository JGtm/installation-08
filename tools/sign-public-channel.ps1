# SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
<#
.SYNOPSIS
    Writes the public update channel's signed channel.json for a packaged release exe.

.DESCRIPTION
    docs\RELEASING.md, step 4. Signs with the public channel's own key
    (%LOCALAPPDATA%\infinite-theater-3d\update-signing-public-channel.key) and refuses to run when
    that file is missing: `update-manifest` would otherwise make a NEW key pair that no installed
    build trusts. The key file is never read here; the exe reads it.

    The exe is a GUI build and prints nothing to an agent's shell, so the script checks the written
    channel.json itself: version, download URL and the exe's SHA-256.

.EXAMPLE
    tools\sign-public-channel.ps1 -Exe tmp\pkg-0.2.3\hindsight.exe -Version 0.2.3 -Notes "Updates install from inside the app" -Out tmp\pkg-0.2.3\channel.json
#>
param(
    [Parameter(Mandatory = $true)] [string]$Exe,
    [Parameter(Mandatory = $true)] [string]$Version,
    [Parameter(Mandatory = $true)] [string]$Notes,
    [Parameter(Mandatory = $true)] [string]$Out
)
$ErrorActionPreference = 'Stop'

$key = Join-Path $env:LOCALAPPDATA 'infinite-theater-3d\update-signing-public-channel.key'
if (-not (Test-Path $key)) { throw "the public channel's signing key is missing ($key); never sign without it" }
$exePath = (Resolve-Path $Exe).Path
$outPath = [IO.Path]::GetFullPath($Out)
$url = "https://github.com/llampwall/hindsight/releases/download/v$Version/hindsight.exe"
if (Test-Path $outPath) { Remove-Item $outPath }
New-Item -ItemType Directory -Force (Split-Path -Parent $outPath) | Out-Null

# Start-Process joins ArgumentList with spaces and does not quote: quote each value here.
$argLine = @('update-manifest', '--exe', "`"$exePath`"", '--url', $url, '--key', "`"$key`"",
    '--out', "`"$outPath`"", '--notes', "`"$($Notes.Replace('"', "'"))`"") -join ' '
$p = Start-Process -FilePath $exePath -ArgumentList $argLine -Wait -PassThru -WindowStyle Hidden
if ($p.ExitCode -ne 0) { throw "update-manifest failed (exit $($p.ExitCode))" }
if (-not (Test-Path $outPath)) { throw "update-manifest wrote no $outPath" }

$m = Get-Content $outPath -Raw | ConvertFrom-Json
$sha = (Get-FileHash $exePath -Algorithm SHA256).Hash.ToLower()
if ($m.version -ne $Version) { throw "channel.json names version $($m.version), want $Version (was the exe packaged with -Version $Version?)" }
if ($m.url -ne $url) { throw "channel.json url $($m.url), want $url" }
if ($m.sha256 -ne $sha) { throw "channel.json sha256 $($m.sha256) does not match the exe's $sha" }
if ($m.notes -ne $Notes.Replace('"', "'")) { throw "channel.json notes '$($m.notes)' were cut short" }
Write-Host "channel.json: $Version, $url, sha256 $sha"
