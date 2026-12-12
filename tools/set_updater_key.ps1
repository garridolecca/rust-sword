# Creates the key that signs Rust-Sword desktop updates, stores it as encrypted
# GitHub secrets (TAURI_SIGNING_PRIVATE_KEY / _PASSWORD) and writes the PUBLIC
# key into src-tauri/tauri.conf.json, so installed apps accept only updates
# signed with this key. Keeps a private copy in ..\rust-sword-signing\.
#   powershell -ExecutionPolicy Bypass -File tools/set_updater_key.ps1
$ErrorActionPreference = "Stop"
$repo = "garridolecca/rust-sword"
$root = Split-Path $PSScriptRoot
$dir = Join-Path (Split-Path $root) "rust-sword-signing"
$key = Join-Path $dir "rust-sword-updater.key"
New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path $key) { throw "An updater key already exists at $key. Keep using it; a new key would break updates for installed apps." }

$chars = [char[]]"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
$bytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$pw = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
Set-Content -Path (Join-Path $dir "updater-key-password.txt") -Value $pw -NoNewline -Encoding ascii

$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
cargo tauri signer generate -w $key -p $pw --ci | Out-Null
if (-not (Test-Path "$key.pub")) { throw "key generation failed" }

Get-Content $key -Raw | gh secret set TAURI_SIGNING_PRIVATE_KEY -R $repo
$pw | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R $repo

$pub = (Get-Content "$key.pub" -Raw).Trim()
$conf = Join-Path $root "src-tauri\tauri.conf.json"
[IO.File]::WriteAllText($conf, (Get-Content $conf -Raw).Replace("UPDATER_PUBLIC_KEY", $pub))  # UTF-8, no BOM
Write-Host "Done. Updater key saved in $dir, secrets stored for $repo, public key written to tauri.conf.json."
