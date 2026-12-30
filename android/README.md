# CHIP NG Android App (`com.chipng.app`)

Native Android wrapper for the **CHIP NG** platform (`https://www.chipng.com`).

## Features
- Full-screen dark UI matching CHIP NG branding (`#0A0B0E` / `#16A34A`)
- Persistent authentication cookies (Supabase sessions stay signed in)
- Third-party cookie support for Paystack checkout
- Native NFC (`NDEF_DISCOVERED`) and HTTPS App Link handling for `chipng.com` / `www.chipng.com`
- File picker support for uploading avatars, cover photos, and logos
- Download manager support for vCards (`.vcf`) and exported files
- Pull-to-refresh, hardware back navigation, and offline fallback screen

## Download the APK from GitHub
Every build pushed to `android/**` or triggered manually via **Actions -> Build Android APK** compiles a signed, installable APK and publishes it to the repository's **Releases** page as `CHIP_NG_v2.4.0.apk`.

## Build Locally
1. Open the `android/` directory in **Android Studio** (or install JDK 17, Android SDK 34, and Gradle 8.7).
2. Run:
   ```bash
   cd android
   gradle assembleRelease
   ```
3. Output APK: `android/app/build/outputs/apk/release/app-release.apk`.

### Optional Permanent Release Signing
Add these GitHub repository secrets if you want builds signed with your permanent Play Store/release keystore:
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
