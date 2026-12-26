# Android releases

Choose the next version from the latest stable release using the highest applicable change level.

- Increment the patch version for bug fixes and performance optimisations.
- Increment the minor version for new features or substantial improvements. Reset the patch to zero.
- Increment the major version for major redesigns or breaking changes. Reset the minor and patch to zero.

Keep the version in `app.json`, `package.json` and the root entries of `package-lock.json` in sync. Increment the Android `versionCode` for every release, including minor and major releases.

When delivering a new Signal.ai APK to the user, publish it to GitHub Releases in `Jon8652/Signal.ai` as part of the same task.

1. Build from the committed release source. Verify the signed APK's package, version name, increasing Android version code and signing certificate against the previous release.
2. Create a draft release tagged `v<version>` at the commit used for that build. Upload the signed APK with the exact asset name `Signal.ai.apk` and include its SHA-256 in the release notes.
3. Check the uploaded asset's SHA-256 against the local file before publishing the draft as the latest stable release. On retry, reuse a matching asset. If the bytes differ for a published version, issue a new version so existing release links keep their original contents.
4. Download the APK through the public README link without signing in and verify its SHA-256. Give the user that same link when the release is ready.

Keep the README download URL at `https://github.com/Jon8652/Signal.ai/releases/latest/download/Signal.ai.apk` and its release notes link at `https://github.com/Jon8652/Signal.ai/releases/latest`. Both follow GitHub's latest stable release automatically.
