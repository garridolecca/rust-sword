# Removing security warnings (code signing)

Windows SmartScreen, Smart App Control, antivirus programs and macOS Gatekeeper trust a
program when it carries a **digital signature from a verified publisher**. Rust-Sword is not yet
signed, so new versions can trigger "Windows protected your PC", Smart App Control blocks or
"unidentified developer" messages. The app itself is safe and open source; the fix is signing.

Already done (no cost):
- Publisher, description, copyright and homepage are embedded in the program and installer.
- Every release publishes SHA-256 checksums (`SHA256SUMS-*.txt`) so downloads can be verified.
- Updates are cryptographically signed: installed apps accept only genuine Rust-Sword updates.

## Windows: three ways to sign (pick one)

| Option | Cost | Who | Notes |
|---|---|---|---|
| **SignPath Foundation** | Free for open-source projects | Apply at signpath.org (project must be OSS: Rust-Sword is MIT) | Certificate held by SignPath; signing runs in GitHub Actions. Approval takes some days. |
| **Azure Trusted Signing** (Microsoft "Artifact Signing") | About US$10 / month | Individuals in the US/Canada and organisations; identity check with government ID | Best SmartScreen reputation; integrates with Tauri via `signCommand`. |
| **OV/EV code-signing certificate** | US$200–500 / year | Any; from Sectigo, DigiCert, SSL.com | EV gives instant SmartScreen reputation; needs a hardware token or cloud HSM. |

Once a certificate exists, the build signs automatically: add the signing step to
`.github/workflows/release.yml` (Tauri: `bundle.windows.signCommand`) and store the credentials as
GitHub secrets, the same way the Android and updater keys are stored.

Meanwhile, users can help Microsoft learn the app is safe: submit an installer at
<https://www.microsoft.com/en-us/wdsi/filesubmission> (choose "Software developer", "Incorrectly
detected as malware/malicious"). Reputation also builds as more people install it.

## macOS
Requires an **Apple Developer account (US$99 / year)**. With it, the build is signed with a
Developer ID and notarized by Apple, and macOS opens it without warnings. Tauri supports this in
CI with the `APPLE_CERTIFICATE`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` secrets.

## Android
Already signed with the project's release key. Installing outside Google Play always asks the user
to allow "install unknown apps"; publishing on Google Play (US$25 once) removes that step and
lets Play Protect recognise the app.

## iPad / iPhone
The installable web app needs no signing. A native App Store version needs the same Apple
Developer account as macOS.
