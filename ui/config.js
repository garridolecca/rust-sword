// Google sign-in for Drive sync (desktop and Android).
// The real values are NOT stored in the repository: the release builds write
// them here from the GitHub Actions secrets GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET ("Desktop app" OAuth client of the Google Cloud project
// "rust-sword"; scopes openid, email, drive.appdata). Empty values = sync shows
// "not configured" (e.g. local development builds).
export const GOOGLE = {
  clientId: "",
  clientSecret: "",
  webClientId: "", // "Web application" client for the browser version (GitHub Pages)
};
