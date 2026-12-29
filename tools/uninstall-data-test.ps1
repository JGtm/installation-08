#requires -Version 7
# SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
<#
    uninstall-data-test.ps1 - what an uninstall removes and keeps (tools\uninstall-data.iss), run for
    real on a made-up data folder. Two steps, so the second, which deletes, can run with no right to
    write anywhere else:

        tools\uninstall-data-test.ps1 -Scratch <new folder> -Build   compiles one small installer a case
        tools\uninstall-data-test.ps1 -Scratch <that folder> -Run    fills, installs, uninstalls, compares

    Exit 0 when every case left exactly what it should.
#>
param(
    [Parameter(Mandatory)][string]$Scratch,
    [switch]$Build,
    [switch]$Run
)
$ErrorActionPreference = 'Stop'
$Scratch = [IO.Path]::GetFullPath($Scratch)
$marker = Join-Path $Scratch 'uninstall-data-test.txt'

# Everything an uninstall may meet, by who it belongs to. Made up; the contents are never read.
$films = 'data\matches\m1\chunks\0', 'data\matches\m1\camera-scripts\one.json', 'data\matches\m1\exports\one.mp4', 'data\matches\.moved\m2\match.json'
$settings = 'data\auth\sign-in', 'data\saved.json', 'data\settings.json', 'data\held-originals.json', 'data\diagnostics.json',
    'data\assets\sounds\halo_infinite\imported\mine\one.wav', 'webview2\profile', 'window.json'
$unknown = 'data\a-later-builds-notes\one.json', 'data\later.json', 'data\maps of mine\one.txt'
$private = @('some-private.key')  # in the root, beside data: never touched
$built = 'data\assets\sounds\halo_infinite\r12\one.ogg', 'data\assets\sounds\halo_infinite\one.ogg', 'data\assets\sounds\one.txt', 'data\assets\hud\one.png',
    'data\cache\one.json', 'data\ekur\one.json', 'data\ekur.previous\one.json', 'data\ekur.setup-12\one.json', 'data\first-person\r1\one.glb',
    'data\first-person.stale\one.glb', 'data\gamecms\one.json', 'data\locks\one', 'data\logs\server.log', 'data\maps\one.glb', 'data\medals\one.png',
    'data\poses\one.json', 'data\server.addr', 'data\server.lock', 'data\spartan-pieces\r1\one.glb', 'data\spartan-pieces.stale\one.glb',
    'data\static\one.png', 'data\tools\ekur\one', 'data\variant-cache\one\one.glb', 'data\vehicles\one.glb', 'data\weapons\r1\one.glb',
    'data\weapons.stale\one.glb', 'data\weapons-high\one.glb', 'data\first-person-high\one.glb', 'bin\hindsight.exe'
$all = $films + $settings + $unknown + $private + $built

$cases = @(
    @{ Name = 'both-kept'; Films = 1; SignIn = 1; Stays = $films + $settings + $unknown + $private }
    @{ Name = 'films-cleared'; Films = 0; SignIn = 1; Stays = $settings + $unknown + $private }
    @{ Name = 'settings-cleared'; Films = 1; SignIn = 0; Stays = $films + $unknown + $private }
    @{ Name = 'both-cleared'; Films = 0; SignIn = 0; Stays = $private; Gone = 'data' }
    @{ Name = 'nothing-imported'; Films = 1; SignIn = 1; Without = '*\imported\*'; Gone = 'data\assets'
        Stays = $films + ($settings -notlike '*\imported\*') + $unknown + $private }
    # Another build on the PC: only this build's own three items go.
    @{ Name = 'other-build'; Films = 1; SignIn = 1; More = @('data\logs-other\server.log')
        Stays = @($all | Where-Object { $_ -notin 'data\logs\server.log', 'data\server.addr', 'data\server.lock' }) + 'data\logs-other\server.log' }
    # Folders that are links to somewhere else: what they lead to is never deleted.
    @{ Name = 'links'; Films = 0; SignIn = 1; Links = @('data\cache', 'data\matches', 'data\maps'); Stays = $settings + $unknown + $private }
    @{ Name = 'links-both-cleared'; Films = 0; SignIn = 0; Links = @('data\assets', 'data\a-later-builds-notes'); Stays = $private }
    @{ Name = 'link-inside-a-built-folder'; Films = 1; SignIn = 0; Links = @('data\weapons\r1'); Stays = $films + $unknown + $private }
    # A link on the way to the imported sounds stays, as they may be behind it.
    @{ Name = 'link-to-the-imported'; Films = 1; SignIn = 1; Links = @('data\assets\sounds\halo_infinite'); LinkStays = $true
        Stays = $films + $settings + $unknown + $private }
)

function Test-Behind($file, $links) { @($links | Where-Object { $_ -and $file.StartsWith("$_\") }).Count -gt 0 }

if ($Build) {
    if (Test-Path -LiteralPath $Scratch) { throw "The scratch folder must be new: $Scratch" }
    $iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
    foreach ($c in (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'), (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe')) {
        if (-not $iscc -and (Test-Path $c)) { $iscc = $c }
    }
    if (-not $iscc) { throw 'ISCC.exe (Inno Setup 6) was not found.' }
    New-Item -ItemType Directory $Scratch | Out-Null
    foreach ($c in $cases) {
        $out = & $iscc /Q "/DTestDataRoot=$Scratch\$($c.Name)" "/DTestKeepFilms=$($c.Films)" "/DTestKeepSignIn=$($c.SignIn)" "/O$Scratch" "/F$($c.Name)-setup" (Join-Path $PSScriptRoot 'uninstall-data-test.iss') 2>&1
        if ($LASTEXITCODE) { throw "ISCC failed for $($c.Name): $($out -join "`n")" }
    }
    Set-Content -LiteralPath $marker 'made by uninstall-data-test.ps1 -Build'
    Write-Host "$($cases.Count) installers in $Scratch"
}

if ($Run) {
    if (-not (Test-Path -LiteralPath $marker)) { throw "Not a folder of this test (run -Build first): $Scratch" }
    $failed = 0
    foreach ($c in $cases) {
        $root = Join-Path $Scratch $c.Name
        $outside = "$root-outside"
        $links = @($c.Links | Where-Object { $_ })
        foreach ($link in $links) {
            New-Item -ItemType Directory -Force "$outside\$link", (Split-Path "$root\$link") | Out-Null
            Set-Content -LiteralPath "$outside\$link\kept.txt" 'x'
            New-Item -ItemType Junction -Path "$root\$link" -Target "$outside\$link" | Out-Null
        }
        foreach ($f in $all + @($c.More | Where-Object { $_ })) {
            if ($c.Without -and $f -like $c.Without) { continue }
            # A file behind a link is made where the link leads, and must still be there afterwards.
            $at = (Test-Behind $f $links) ? "$outside\$f" : "$root\$f"
            New-Item -ItemType Directory -Force (Split-Path $at) | Out-Null
            Set-Content -LiteralPath $at 'x'
        }
        # Called directly, never through Start-Process: that goes by the shell, which asks the person at
        # the PC before it runs a file from a folder like this one.
        & "$Scratch\$($c.Name)-setup.exe" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART | Out-Null
        if ($LASTEXITCODE) { throw "$($c.Name): the test installer ended with $LASTEXITCODE" }
        # The uninstaller hands over to a copy of itself and returns, so its last step leaves a file.
        $un = "$root-app\unins000.exe"; $done = "$root-done.txt"
        & $un /VERYSILENT /SUPPRESSMSGBOXES /NORESTART | Out-Null
        for ($i = 0; $i -lt 200 -and -not (Test-Path -LiteralPath $done); $i++) { Start-Sleep -Milliseconds 100 }
        if (-not (Test-Path -LiteralPath $done)) { throw "$($c.Name): the uninstaller did not finish" }

        $want = @($c.Stays | Where-Object { -not (Test-Behind $_ $links) } | Sort-Object -Unique)
        # Get-ChildItem -Recurse does not go through links, so this lists the folder's own files only.
        $left = @(if (Test-Path -LiteralPath $root) { Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($root.Length + 1) } }) | Sort-Object -Unique
        $gone = @($want | Where-Object { $_ -notin $left })
        $extra = @($left | Where-Object { $_ -notin $want })
        $lost = @(@($links | ForEach-Object { "$_\kept.txt" }) + @($all | Where-Object { Test-Behind $_ $links }) | Where-Object { -not (Test-Path -LiteralPath "$outside\$_") })
        $wrong = @($links | Where-Object { (Test-Path -LiteralPath "$root\$_") -ne [bool]$c.LinkStays })
        $folder = $c.Gone -and (Test-Path -LiteralPath "$root\$($c.Gone)")
        $ok = -not ($gone.Count + $extra.Count + $lost.Count + $wrong.Count + [int]$folder)
        if (-not $ok) { $failed++ }
        $notes = @(
            if ($gone.Count) { "deleted but should stay: $($gone -join ', ')" }
            if ($extra.Count) { "left behind: $($extra -join ', ')" }
            if ($lost.Count) { "deleted through a link: $($lost -join ', ')" }
            if ($folder) { "folder left: $($c.Gone)" }
            if ($wrong.Count) { "link wrongly $($c.LinkStays ? 'removed' : 'left'): $($wrong -join ', ')" }
        )
        Write-Host "$($ok ? 'PASS' : 'FAIL') $($c.Name): $(@($left).Count) files stay$($notes.Count ? '; ' + ($notes -join '; ') : '')"
    }
    if ($failed) { Write-Host "$failed of $($cases.Count) cases failed"; exit 1 }
    Write-Host "all $($cases.Count) cases left what they should"
}
exit 0
