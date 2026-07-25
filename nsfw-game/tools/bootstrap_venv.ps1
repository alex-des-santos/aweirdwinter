[CmdletBinding()]
param(
    [switch]$Recreate
)

$ErrorActionPreference = "Stop"
$gameRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$venvRoot = Join-Path $gameRoot ".venv"
$venvPython = Join-Path $venvRoot "Scripts\python.exe"

if ($Recreate -and (Test-Path $venvRoot)) {
    Remove-Item -Recurse -Force $venvRoot
}

if (-not (Test-Path $venvPython)) {
    Write-Host "Creating isolated Python 3.13 environment at $venvRoot"
    & py -3.13 -m venv $venvRoot
    if ($LASTEXITCODE -ne 0) {
        throw "Unable to create .venv with Python 3.13. Install Python 3.13 and retry."
    }
}

$version = & $venvPython -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"
if ($LASTEXITCODE -ne 0 -or $version.Trim() -ne "3.13") {
    throw "Expected .venv to use Python 3.13, found '$version'. Run with -Recreate."
}

Write-Host "Installing exact Python tooling dependencies from requirements.lock"
& $venvPython -m pip install --disable-pip-version-check --requirement (Join-Path $gameRoot "requirements.lock")
if ($LASTEXITCODE -ne 0) {
    throw "Unable to install the locked Python tooling dependencies."
}

Write-Host "Installing the Chromium browser matching locked Playwright"
& $venvPython -m playwright install chromium
if ($LASTEXITCODE -ne 0) {
    throw "Unable to install the Chromium browser required by Playwright."
}

Write-Host "Ready: $venvPython (Python $version; requirements.lock installed)"
