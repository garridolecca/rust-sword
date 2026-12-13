# Publishing Rust-Sword in Google Play and the App Store

Everything that can be prepared in the repository is ready. The steps below are the ones
only the account owner can do (accounts, payments, identity checks, store consoles).

| | Google Play | Apple App Store (iPad / iPhone) |
|---|---|---|
| Account | Google Play Console, one-time **$25** | Apple Developer Program, **$99 / year** |
| Identity check | ID + (for personal accounts) 12 testers for 14 days before production | D-U-N-S not needed for an individual account |
| Build | `android.yml` already builds a signed **.aab** on every `v*` tag (artifact *Rust-Sword-PlayStore-bundle*) | `ios.yml` builds and uploads to TestFlight once the 4 Apple secrets exist |
| Listing text | [`store/listing-en.md`](store/listing-en.md), [`store/listing-es.md`](store/listing-es.md) | same files |
| Privacy policy URL | https://garridolecca.github.io/rust-sword/privacy.html | same |
| Screenshots | take from the app (phone 1080×1920+, tablet 7" and 10") | iPhone 6.7" (1290×2796) and iPad 13" (2064×2752) |

## Google Play

1. Create the developer account at <https://play.google.com/console/signup> (personal account is fine).
2. The release signing key: if you already ran `tools/android/create_signing_key.ps1` and set the
   `ANDROID_KEYSTORE_*` secrets, the CI is signing with it. **Keep `release.jks` and its password
   safe**: Play requires every update to be signed by the same upload key.
3. In Play Console → *Create app*: name **Rust-Sword**, default language English (United States),
   App, Free. Accept the declarations.
4. *Set up your app*:
   - Privacy policy: the URL above.
   - App access: all functionality available without login.
   - Ads: **No ads**.
   - Content rating questionnaire: Reference / Education; no violence, no user-to-user chat → rated *Everyone*.
   - Target audience: 13+ (avoids the Families policy requirements).
   - Data safety: **No data collected, no data shared.** (Drive sync stores data in the user's own Drive
     appdata folder through Google's API; live sharing sends only a verse reference. Neither reaches a
     developer server.) Data is encrypted in transit: yes. Users can request deletion: yes (Disconnect).
   - Category: **Books & Reference**. Tags: Bible, Study.
5. *Main store listing*: copy the text from `store/listing-en.md`; add Spanish (es-419) with
   `store/listing-es.md`. Icon 512×512: export `src-tauri/icons/source.svg`. Feature graphic 1024×500.
6. *Testing → Closed testing*: upload `Rust-Sword-PlayStore.aab` from the latest tag's Actions run
   (artifact *Rust-Sword-PlayStore-bundle*). New personal accounts must run a closed test with at
   least 12 testers for 14 days before applying for production.
7. *Production*: promote the tested release and submit for review (usually 1-7 days).

## Apple App Store (iPad and iPhone)

1. Enroll at <https://developer.apple.com/programs/enroll/> ($99/year, needs your Apple ID with 2FA).
2. App Store Connect → *Users and Access → Integrations → App Store Connect API* → generate a key
   with the *App Manager* role. Download `AuthKey_XXXXXX.p8` (only downloadable once).
3. Add 4 repository secrets (GitHub → Settings → Secrets and variables → Actions):
   - `APPLE_DEVELOPMENT_TEAM` — Team ID (Membership page)
   - `APPLE_API_ISSUER` — Issuer ID shown above the keys list
   - `APPLE_API_KEY` — the key ID
   - `APPLE_API_KEY_P8_B64` — `base64 -i AuthKey_XXXXXX.p8` (PowerShell:
     `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXXXX.p8"))`)
4. App Store Connect → *Apps → +* → New App: platform iOS, name **Rust-Sword**, bundle ID
   `app.rustsword.desktop` (the identifier in `src-tauri/tauri.conf.json`), SKU `rust-sword`.
5. GitHub → Actions → *iPad / iPhone app* → **Run workflow**. It builds the app and uploads it to
   TestFlight. Install TestFlight on the iPad to try it.
6. Fill the listing from `store/listing-en.md` / `listing-es.md`, privacy URL above, *App Privacy*:
   **Data Not Collected**. Category: Reference (secondary: Education). Age rating 4+.
7. Submit for review. Apple reviews in 1-3 days.

Until then, the iPad / iPhone web app (Safari → Share → Add to Home Screen) has every feature.

## What stays manual

- Creating and paying for the two accounts, identity verification, accepting agreements.
- Screenshots and the feature graphic (take them on a real phone/iPad for best results).
- Pressing *Submit for review*.
