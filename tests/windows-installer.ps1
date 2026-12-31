param(
    [Parameter(Mandatory)]
    [ValidateSet('x64', 'arm64')]
    [string] $Architecture
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw (Join-Path $repo 'package.json') | ConvertFrom-Json).version
$installer = Join-Path $repo "artifacts/windows/TigerDuck-Setup-$version-$Architecture.exe"
if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
    throw "Missing installer: $installer"
}
if ((Get-AuthenticodeSignature -LiteralPath $installer).Status -ne 'NotSigned') {
    throw "Expected an unsigned installer: $installer"
}
$hostArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
if ($hostArchitecture -ne $Architecture) {
    throw "Run this test on a native $Architecture host."
}

$installedApps = @(
    'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*'
    'HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*'
    'HKLM:/Software/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall/*'
)
if (Get-ItemProperty -Path $installedApps -ErrorAction SilentlyContinue |
    # The installer registers "TigerDuck <version>". Update test builds are "TigerDuck-Update-Test-*".
    Where-Object DisplayName -Match '^TigerDuck( \d|$)') {
    throw 'Run this test on a clean Windows installation without TigerDuck installed.'
}

$testDir = Join-Path ([System.IO.Path]::GetTempPath()) "tigerduck-smoke-$([guid]::NewGuid())"
$installDir = Join-Path $testDir 'app'
$profileDir = Join-Path $testDir 'profile'
$appExe = Join-Path $installDir 'TigerDuck.exe'
$uninstaller = Join-Path $installDir 'Uninstall TigerDuck.exe'
$appProcess = $null
$runAsNode = $env:ELECTRON_RUN_AS_NODE

try {
    # NSIS requires /D to be last and unquoted, even for a path with spaces.
    $setup = Start-Process -FilePath $installer -ArgumentList "/S /D=$installDir" -PassThru -Wait
    if ($setup.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $appExe)) {
        throw "Installer did not install TigerDuck (exit $($setup.ExitCode))."
    }

    foreach ($notice in @('LICENSE', 'NOTICE')) {
        $expected = (Get-FileHash -LiteralPath (Join-Path $repo $notice)).Hash
        $installed = (Get-FileHash -LiteralPath (Join-Path $installDir "resources/$notice")).Hash
        if ($installed -ne $expected) {
            throw "Installed $notice does not match the desktop source."
        }
    }
    if ((Get-Item -LiteralPath (Join-Path $installDir 'LICENSES.chromium.html')).Length -eq 0) {
        throw 'Installed Chromium notices are empty.'
    }

    $protocol = Get-Item 'HKCU:/Software/Classes/tigerduck'
    $command = (Get-Item 'HKCU:/Software/Classes/tigerduck/shell/open/command').GetValue('')
    if ('URL Protocol' -notin $protocol.GetValueNames() -or $command -ne ('"{0}" -- "%1"' -f $appExe)) {
        throw "Installed protocol handler does not pass the URL to TigerDuck."
    }

    $executable = [System.IO.BinaryReader]::new([System.IO.File]::OpenRead($appExe))
    try {
        $executable.BaseStream.Position = 0x3c
        $executable.BaseStream.Position = $executable.ReadInt32()
        $machine = if ($executable.ReadUInt32() -eq 0x4550) { $executable.ReadUInt16() }
    } finally {
        $executable.Dispose()
    }
    $expectedMachine = @{ x64 = 0x8664; arm64 = 0xaa64 }[$Architecture]
    if ($machine -ne $expectedMachine) {
        throw "Installed TigerDuck.exe is not a native $Architecture executable."
    }
    if ((Get-Item -LiteralPath $appExe).VersionInfo.FileVersion -ne $version) {
        throw "Installed TigerDuck.exe does not report version $version."
    }
    if (-not (Test-Path -LiteralPath $uninstaller -PathType Leaf)) {
        throw 'TigerDuck uninstaller is missing.'
    }

    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    $appProcess = Start-Process -FilePath $appExe -ArgumentList "--user-data-dir=`"$profileDir`"" -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        Start-Sleep -Milliseconds 200
        $appProcess.Refresh()
    } until ($appProcess.HasExited -or $appProcess.MainWindowTitle -eq 'TigerDuck' -or [DateTime]::UtcNow -ge $deadline)
    if ($appProcess.HasExited -or $appProcess.MainWindowTitle -ne 'TigerDuck') {
        throw 'Installed TigerDuck did not open its window.'
    }
    if (-not $appProcess.CloseMainWindow() -or -not $appProcess.WaitForExit(10000) -or $appProcess.ExitCode -ne 0) {
        throw 'Installed TigerDuck did not exit cleanly after closing its window.'
    }
} finally {
    $env:ELECTRON_RUN_AS_NODE = $runAsNode
    if ($appProcess -and -not $appProcess.HasExited) {
        Stop-Process -Id $appProcess.Id
        $appProcess.WaitForExit()
    }
    if (Test-Path -LiteralPath $uninstaller -PathType Leaf) {
        $removal = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait
        if ($removal.ExitCode -ne 0 -or (Test-Path -LiteralPath $appExe)) {
            throw "Uninstaller did not remove TigerDuck (exit $($removal.ExitCode))."
        }
    }
    # Only this test's isolated profile is removed explicitly.
    if (Test-Path -LiteralPath $profileDir) {
        $resolvedProfile = (Resolve-Path -LiteralPath $profileDir).Path
        if ($resolvedProfile -eq $profileDir) {
            Remove-Item -LiteralPath $resolvedProfile -Recurse -Force
        }
    }
    if ((Test-Path -LiteralPath $testDir) -and -not (Get-ChildItem -LiteralPath $testDir -Force)) {
        Remove-Item -LiteralPath $testDir
    }
}

Write-Output "Passed Windows $Architecture install, launch, and uninstall for TigerDuck $version."
