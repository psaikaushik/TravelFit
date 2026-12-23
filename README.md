# TravelFit

TravelFit turns steps from Apple Health into progress on a virtual route. The iOS beta includes a selection of routes, landmarks, achievements, trip history, and daily step goals. Routes use bundled virtual waypoints displayed with MapKit. They represent an in-app journey and are unsuitable for real-world navigation.

## Install and verify the JavaScript app

Use the Node version in `.node-version` and the npm version in `package.json`.

```sh
npm ci
npm run lint
npm test -- --runInBand
npm run bundle:ios -- --bundle-output /tmp/travelfit.jsbundle --assets-dest /tmp/travelfit-assets
```

Pushes to `release/testflight` and `master` build the Release app for an iOS 26 simulator. Xcode embeds a simulator keychain group so Firebase Auth can store demo sessions. XCUITest drives two demo accounts through onboarding, signup, Apple Health Skip and reconnect, route replacement and completion, landmarks, statistics, goals, notification denial, trip history, password reset requests, relaunch and account deletion. The test also checks the Firebase emulators for leftover accounts and profiles.

The simulator supplies 1,200 steps on connection, 1,500 after a simulated native step notification reaches JavaScript and 20,000 after the app resumes. The Golden Gate walk finishes at 1,918 steps. All 20,000 count toward the daily goal and statistics. Longer virtual routes in Paris and London allow walkers to earn the 5 km and 10 km badges. The distribution build uses the normal app entry point. Public workflow runs show XCTest counts and screenshots. Private workflow runs can also retain full result bundles and diagnostic attachments.

To run that same check directly on a Mac, use Xcode 26 with the iOS 26 simulator runtime, the repository's Node and Ruby versions, Bundler, and Java 21. The default uses the host architecture. For a Rosetta run, set `TRAVELFIT_SIMULATOR_ROSETTA=1` with a universal simulator runtime that exposes an `x86_64` destination in Xcode.

```sh
bash scripts/run-local-ios-simulator-e2e.sh
```

The command builds committed `HEAD` in a scratch checkout, creates a temporary simulator, and reports the directory containing logs, XCTest results, and screenshots. It uses synthetic accounts and Health samples with loopback Firebase emulators.

To run the backend customer-flow check with Node 22 and Java 21, use the Firebase Local Emulator Suite. This test creates demo users, verifies profile isolation, resets an account password, calls account deletion, and checks that the deleted account no longer works.

```sh
npm ci --prefix functions --engine-strict
npx --yes firebase-tools@15.37.0 emulators:exec --project demo-travelfit-audit --only auth,database,functions 'node scripts/verify-firebase.cjs'
```

## Set up the internal iOS beta

1. Create a separate Firebase project for beta testing with Firebase Authentication, Realtime Database, and Cloud Functions. Enable email/password authentication and configure Sign in with Apple. Register the iOS app as `com.travelfit.app`. Use synthetic accounts and keep customer data in its original project.
2. Enable Realtime Database, then download the iOS Firebase configuration to `ios/GoogleService-Info.local.plist`. The Xcode build checks the bundle ID, database URL, and staging project. The local plist is ignored by Git.
3. Install the Functions dependencies with `npm ci --prefix functions`. Review the explicit staging project ID before deploying. Use the current Firebase CLI with access to that project.

   ```sh
   firebase deploy --only database,functions:beta --project YOUR_STAGING_PROJECT_ID
   ```

   The Functions deployment requires Node.js 22 support, billing enabled in the Firebase project, and permission for the function to delete Firebase Auth users and access the default database. UIDs marked for deletion stay blocked from profile access while an interrupted deletion is retried.
4. On macOS with Xcode 26 or later and the Ruby version in `.ruby-version`, install the locked CocoaPods dependencies.

   ```sh
   bundle install
   (cd ios && bundle exec pod install --deployment)
   ```

   Open `ios/TravelFit.xcworkspace`, configure the Apple signing team, and verify HealthKit and Sign in with Apple in the signed Release archive. Use a test device without an existing production installation of the same bundle ID.
5. Install the Release build from Xcode, or run `bash scripts/install-ios-device.sh DEVICE_UDID` from a Mac with the staging plist, pinned tools, and Apple signing configured. Running the script without an ID lists Xcode destinations. Verify signup, returning login, granting and skipping Apple Health, route start, foreground and resumed sync, route completion, account switching, and account deletion. Check the archive’s required SDK privacy manifests before uploading to internal TestFlight. Use TestFlight crash reports and beta feedback for diagnostics.

Before a public App Store submission, publish the privacy policy at a verified public HTTPS URL and add a monitored contact to the in-app and public policies. Review the App Privacy answers against the signed archive and its SDK privacy report. If Firebase Crashlytics collection is enabled later, verify delivery in staging and update the data disclosures before distributing that build.

Android is a separate release track. Its debug build uses the debug keystore. A signed Release build requires `TRAVELFIT_ANDROID_KEYSTORE`, `TRAVELFIT_ANDROID_STORE_PASSWORD`, `TRAVELFIT_ANDROID_KEY_ALIAS`, and `TRAVELFIT_ANDROID_KEY_PASSWORD`. The native toolchain, Play target SDK, Firebase configuration, and Android step integration still need release verification.

## Release sign-off on iPhone

Run this on the same signed candidate testers will receive, against Firebase staging. Use a fresh install and a returning install, and record the build number and device/OS for each run.

On a paired Mac, use a dedicated test iPhone with Developer Mode enabled and no production TravelFit installation. Set up Apple Development signing for the app and XCUITest runner, select an authorized Firebase staging project, and save its iOS configuration as described above. Start from a signed-out TravelFit installation or a fresh test phone.

```sh
TRAVELFIT_STAGING_PROJECT_ID=your-staging-project bash scripts/run-ios-device-e2e.sh DEVICE_UDID
```

The script builds the checkout's committed `HEAD` in a temporary directory, checks the Firebase configuration inside the signed build, and runs the physical-device lifecycle test. It creates and deletes two synthetic accounts, keeps Health sync off, and saves the Xcode result bundle and logs to the reported path. Password-reset email, Apple sign-in, real HealthKit samples, and background step delivery have separate release checks.

On a Mac with the team's signing certificates and provisioning profiles installed, export the internal TestFlight candidate from committed `HEAD`. Choose an unused build number for this version in App Store Connect first.

```sh
TRAVELFIT_STAGING_PROJECT_ID=your-staging-project bash scripts/archive-ios-beta.sh BUILD_NUMBER
```

The command verifies the signed archive and exported IPA for HealthKit and Sign in with Apple, privacy manifests, the requested build number, and the bundled staging configuration. It saves both files and Xcode logs locally. Validate the archive in Xcode Organizer and upload it from Organizer, or deliver the verified IPA with Transporter. Assign the processed build to the internal TestFlight group in App Store Connect. Internal testers can install it over Wi-Fi.

The Verify TravelFit workflow runs the unsigned iPhone preflight on every push to `release/testflight` and `master`. A manual run can also request `ios_device_archive` on either release branch. It compiles an unsigned iPhoneOS Release archive with a dummy Firebase configuration and checks the bundled JavaScript, version, and privacy manifests. Use the signed archive above for distribution.

### Internal TestFlight using the Mac’s Xcode account

This path needs no USB pairing, exported Apple keys or GitHub signing environment. Use a Mac with the TravelFit team signed into Xcode and the pinned build tools. Sign the Firebase CLI into the isolated staging project if the local plist is absent. After the simulator and unsigned iPhone archive pass on the same commit, an authorized release operator can run

```sh
TRAVELFIT_STAGING_PROJECT_ID=your-staging-project bash scripts/archive-ios.sh internal-upload BUILD_NUMBER
```

The script can obtain the missing staging plist from the registered iOS app. It refuses to replace an existing file. Xcode can update provisioning profiles during this explicit upload. The script verifies a local export, then asks Xcode to upload the same archive with internal testing only enabled. Confirm Apple processing and the intended internal testing group in App Store Connect before calling the build available. The Mac can run the existing archive-only command above without uploading.

### App Store export

Keep staging builds internal. Public distribution requires the production project, a monitored contact and a published policy. The [beta privacy notice](PRIVACY.md) uses TestFlight for feedback. Before the release commit, add the approved public email to both the notice and `src/config/support.json` and update the policy to cover public distribution. The app links to the copy on the public `master` branch. If the repository becomes private, move the policy to a public host and update the link. Confirm the URL is reachable without authentication. The automated contact check validates formats only.

Verify production rules, authentication providers, deletion and billing history before using the approved production Firebase plist in the ignored `ios/GoogleService-Info.production.plist`. The production project is pinned to `travelfit-app`. With distribution signing available on the Mac, run

```sh
bash scripts/archive-ios.sh app-store BUILD_NUMBER
```

This command checks the GitHub results for committed HEAD, builds a separate archive, verifies the distribution IPA and stops before upload. Normal development builds and the TestFlight workflow reject the production project. Review the archive and App Store privacy details before submitting.

### Internal TestFlight on GitHub Actions

In the GitHub repository settings, create the `travelfit-testflight` environment. Restrict deployment to the `release/testflight` branch and add the account owner as a required reviewer. Store the credentials below as environment secrets and variables.

| Environment secret | Value |
|---|---|
| `APPLE_DISTRIBUTION_P12_B64` | Base64-encoded Apple Distribution certificate and private key exported as `.p12` |
| `APPLE_DISTRIBUTION_P12_PASSWORD` | Password chosen when exporting the `.p12` |
| `APPLE_APP_STORE_PROFILE_B64` | Base64-encoded App Store distribution profile for `com.travelfit.app` with HealthKit, background delivery, and Sign in with Apple enabled |
| `TRAVELFIT_STAGING_FIREBASE_PLIST_B64` | Base64-encoded `GoogleService-Info.plist` from the isolated Firebase staging project |
| `APP_STORE_CONNECT_PRIVATE_KEY` | Contents of a dedicated App Store Connect team `.p8` key with the Developer role |

| Environment variable | Value |
|---|---|
| `TRAVELFIT_STAGING_PROJECT_ID` | Project ID from the staging Firebase console |
| `APP_STORE_CONNECT_KEY_ID` | Key ID from App Store Connect |
| `APP_STORE_CONNECT_ISSUER_ID` | Issuer ID from App Store Connect |

Run Verify TravelFit on `release/testflight` with an unused `ios_testflight_build_number` and approve the protected environment. The workflow uses an ephemeral signing keychain, checks the signed IPA, and uploads it to App Store Connect for processing. Its public logs show stage outcomes and its signed artifacts stay on the runner. Assign the processed build to the intended internal group in App Store Connect.

[GitHub signing material setup](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications) · [Apple upload roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)

| Customer flow | Expected behavior |
|---|---|
| Cold start, onboarding, welcome and privacy | Splash clears. Next and Skip reach Welcome. Privacy opens before sign-in and returns correctly. Check large text and VoiceOver on the smallest supported iPhone. |
| Email signup and login | Create an account, sign out, sign back in, and resume the same route. Try incorrect credentials, a duplicate email, and offline recovery. |
| Apple sign-in | Verify first sign-in, returning sign-in, and cancellation on a physical device. |
| Password reset | Request a link, complete the email reset, and sign in with the new password. Verify offline errors and neutral confirmation. |
| Apple Health | Test grant, skip, and revoke. Skipping still lets the user preview a route. Restore access and refresh without returning to onboarding. |
| Routes and landmarks | Start each route, open a landmark, refresh after walking, background and resume, and finish a route. Start another route and verify the previous one remains in history and the new one starts at zero. Cancel a route switch and confirm progress is retained. |
| Progress, achievements and stats | Check badges against actual unlocked landmarks, daily goals before and after completion, and 7- and 30-day totals against known samples. |
| History and notifications | Delete a prior trip. Enable milestone alerts, verify delivery and quiet hours, then disable alerts. Check offline empty states and errors. |
| Sign-out and deletion | Sign out and sign into a second account without seeing the first account's trips or notifications. Delete staged email and Apple accounts, including a stale session retry, and verify profile and authentication removal. |

The JavaScript suite covers the registered fitness entry point, auth screen actions, route changes, and selected walking cases. Run the full checklist on a physical iPhone with staging.

## Payments

The beta is free. The beta Functions codebase deploys account deletion only. The payment screens and checkout endpoints from earlier revisions are outside the beta flow.

The proposed paid rollout uses Stripe-hosted Checkout on the web where storefront rules allow, with StoreKit and Google Play Billing for purchases that require the store’s system. The app should read a server-verified entitlement linked to the Firebase UID. Verify webhook signatures and handle renewals, refunds, expirations, and restoration before activating paid access.

[Stripe iOS guidance](https://support.stripe.com/questions/ios-app-guidelines-for-selling-digital-goods-and-services) · [Apple purchase guidelines](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase) · [Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738)

Earlier payment setup files describe the pre-beta integration. Use this README for the current beta setup.
