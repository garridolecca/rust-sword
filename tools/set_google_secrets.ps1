# Stores the Google sign-in client (for Drive sync) as encrypted GitHub
# Actions secrets, so release builds can include it without it being in the code.
# Reads the private file ../rust-sword-signing/google-oauth.json (kept outside the repository).
#   powershell -ExecutionPolicy Bypass -File tools/set_google_secrets.ps1
$ErrorActionPreference = "Stop"
$repo = "garridolecca/rust-sword"
$file = Join-Path (Split-Path (Split-Path $PSScriptRoot)) "rust-sword-signing\google-oauth.json"
$c = Get-Content $file -Raw | ConvertFrom-Json
$c.client_id | gh secret set GOOGLE_CLIENT_ID -R $repo
$c.client_secret | gh secret set GOOGLE_CLIENT_SECRET -R $repo
if ($c.web_client_id) { $c.web_client_id | gh secret set GOOGLE_WEB_CLIENT_ID -R $repo }
Write-Host "Done. GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_WEB_CLIENT_ID stored for $repo."
