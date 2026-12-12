# Creates the Android release signing key for Rust-Sword and stores it as
# encrypted GitHub Actions secrets, so the cloud build can sign the APK.
#
# Run once:   powershell -ExecutionPolicy Bypass -File tools\android\create_signing_key.ps1
#
# Every future Android update must be signed with this same key, so the
# script also keeps a private copy in ..\rust-sword-signing\ (outside the repo).
# Back that folder up somewhere safe.

$ErrorActionPreference = "Stop"
$repo = "garridolecca/rust-sword"
$dir = Join-Path (Split-Path (Split-Path (Split-Path $PSScriptRoot))) "rust-sword-signing"
$jks = Join-Path $dir "rust-sword-release.jks"

$keytool = @(
  (Get-Command keytool -ErrorAction SilentlyContinue).Source,
  "C:\Program Files\ArcGIS\Portal\framework\runtime\jre\bin\keytool.exe",
  "C:\Program Files\ArcGIS\DataStore\framework\runtime\jre21\bin\keytool.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $keytool) { throw "keytool not found: install a Java JDK (e.g. winget install EclipseAdoptium.Temurin.21.JDK)" }

New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path $jks) { throw "A key already exists at $jks. Delete it only if you are sure no released APK uses it." }

$chars = [char[]]"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 32; $rng.GetBytes($bytes)
$pw = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
Set-Content -Path (Join-Path $dir "keystore-password.txt") -Value $pw -NoNewline -Encoding ascii

& $keytool -genkeypair -keystore $jks -storetype JKS -alias rustsword -keyalg RSA -keysize 4096 `
  -validity 36500 -storepass $pw -keypass $pw -dname "CN=Rust-Sword, O=Rust-Sword, C=US" | Out-Null
if (-not (Test-Path $jks)) { throw "keytool failed" }

[Convert]::ToBase64String([IO.File]::ReadAllBytes($jks)) | gh secret set ANDROID_KEYSTORE_B64 -R $repo
$pw | gh secret set ANDROID_KEYSTORE_PASSWORD -R $repo
gh secret set ANDROID_KEY_ALIAS -R $repo --body rustsword

@"
Rust-Sword Android signing key  (KEEP PRIVATE, KEEP A BACKUP)
rust-sword-release.jks = keystore (alias rustsword); keystore-password.txt = its password.
Every Android update must be signed with this key. GitHub has encrypted copies as repo secrets.
"@ | Set-Content (Join-Path $dir "README.txt")

Write-Host "Done. Key saved in $dir and uploaded to GitHub secrets for $repo."
