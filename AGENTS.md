---
description: Five Cards Android release versioning, root AAB output, and Play Store release notes workflow.
---

# Release & Versioning Conventions

Whenever the user asks to build an `.aab` or bump to the next version:

1. **Version Increment Scheme (`major.minor`, e.g. `1.2` -> `1.3`):**
   - Increment the minor version directly (`1.2` -> `1.3` -> `1.4`), **never** patch-style `1.0.x`.
   - Increment `versionCode` monotonically by `+1`.
   - Keep version values synchronized in all three files:
     - `frontend/android/app/build.gradle` (`versionCode` and `versionName`)
     - `frontend/src/services/updateChecker.ts` (`CURRENT_VERSION` and `CURRENT_VERSION_CODE`)
     - `backend/src/main/java/com/game/tickgame/controller/VersionController.java` (`"version"` and `"versionCode"`)

2. **Root `.aab` Output:**
   - Every release `.aab` must be placed in the workspace root named `fivecards-<version>.aab` (e.g. `fivecards-1.2.aab`, `fivecards-1.3.aab`).
   - `frontend/android/app/build.gradle` configures `copyReleaseBundleToRoot` (`bundleRelease.finalizedBy('copyReleaseBundleToRoot')`), and `.gitignore` ignores `*.aab`.

3. **Release Notes on Every `.aab` Build:**
   - Always include ready-to-paste **Google Play Store release notes** (`<= 500` characters) summarizing changes since the previous release in your response whenever you build an `.aab`.
