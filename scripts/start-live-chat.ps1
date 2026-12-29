param([ValidateRange(1, 65535)][int]$Port = 4174)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Choose another port with -Port."
}

$privateKey = Read-Host 'Paste your Gemini API key (hidden)' -AsSecureString
if ($privateKey.Length -eq 0) { throw 'Enter a Gemini API key from Google AI Studio.' }
$previousKey = $env:GEMINI_API_KEY
$previousPort = $env:PORT
Push-Location -LiteralPath $project
try {
    $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $privateKey).Password.Trim()
    if (-not $env:GEMINI_API_KEY) { throw 'Enter a Gemini API key from Google AI Studio.' }
    $env:PORT = [string]$Port
    Write-Host "Open http://127.0.0.1:$Port/scanner.html?app=1&sample=1#scanner and select Ask online."
    & node server.mjs
} finally {
    Pop-Location
    $env:GEMINI_API_KEY = $previousKey
    $env:PORT = $previousPort
    $privateKey.Dispose()
}
