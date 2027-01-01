# TestFlight uploads

The `testflight` workflow (`.github/workflows/testflight.yml`, MOV-296) builds a commit from `master` on a GitHub-hosted Mac, signs it and uploads it. It then saves What to Test, adds the testing groups and submits the build for beta review. It needs no browser and not the repository owner's Mac. GitHub's standard runners, Macs included, are free for this repository because it is public.

**Every upload needs the repository owner's OK first.** The workflow only ever starts by hand. An OK covers one build.

## Upload a build

1. Pick the commit: a full or short hash that is on `master` and whose checks are green.
2. Write What to Test in [this layout](#what-to-test-layout).
3. Open [Actions → testflight](https://github.com/PelvicSorcerer/moviecal/actions/workflows/testflight.yml) and choose **Run workflow** on `master`. GitHub's form has one-line fields, so type `\n` for a new line. Through GitHub's API, real line breaks work too.
4. Tick **Upload it**. Without the tick, the run is a [check](#check-without-uploading).

| Field | Meaning |
|---|---|
| Commit | What to build. The workflow itself always runs from `master`. |
| What to Test | The notes, up to 4,000 characters. They show in the public run log. |
| Who gets the build | `everyone` is every testing group the app has, with beta review. `internal` is the internal group only, with no review. |
| Upload it | Off by default. |
| Only replace What to Test | Leave empty for an upload. See [Change the text on a live build](#change-the-text-on-a-live-build). |

The build number is chosen for you: one more than the highest number Apple has seen, including uploads that are still processing. The groups are looked up in App Store Connect, so a new group is included without a change here, and their names stay out of this public repository.

## What to Test layout

TestFlight shows plain text in one size, so Markdown does nothing, and only capitals and blank lines set things apart.

- Start with one line on what the build is about.
- Write headings in CAPITALS, with two blank lines before and one after.
- Put a blank line between bullets, too. Without it, long bullets run together.
- One short action per `•` bullet, about two lines on a phone. Keep only the steps that matter.
- No ZIP codes, local theater names or other private details: the run log is public.

```
Save your favorite seats, and see them when you pick a showing.


SAVE YOUR SEATS

• Open Showtimes for a movie and tap "Best Seats" under a theater.

• Add an auditorium and the rows you like.


Something off? Send a screenshot from TestFlight.
```

## Change the text on a live build

This replaces What to Test on a build that is already in TestFlight. It builds and uploads nothing, and leaves the groups and beta review alone.

1. Open **Run workflow** as for an upload, on `master`.
2. Put the new text in What to Test and the build's number, such as `30`, in **Only replace What to Test**. Leave the commit empty and **Upload it** unticked. "Who gets the build" is ignored.
3. The run's "Replace What to Test" job ends by printing the text App Store Connect now holds. It fails if that isn't the text you sent.

Through GitHub's API, the field is `text_only_build`. Testers get no new notification; they see the new text when they open the build in TestFlight.

## Check without uploading

Leave **Upload it** unticked. The run does everything up to the upload: it checks the key, the notes and the groups, builds, signs for the App Store, checks the signed app, and has Apple validate it. Nothing reaches TestFlight, and the build number stays free. Do this after changing the workflow, the key or the Xcode version.

## The key

The workflow signs in with an App Store Connect **team API key with the Admin role**. Only Admin keys can use Apple's cloud signing, which is why no signing certificate is stored anywhere. An Admin key can also manage the team's users and apps, so treat it as the most powerful key this project has.

It is stored in the GitHub environment [`testflight`](https://github.com/PelvicSorcerer/moviecal/settings/environments), which only `master` can use. A workflow on any other branch cannot read it.

| Environment secret | Value |
|---|---|
| `ASC_KEY_ID` | The key's ID |
| `ASC_ISSUER_ID` | The issuer ID shown above the list of keys |
| `ASC_PRIVATE_KEY` | The text of the `.p8` file, as it is or in base64 |

Never store these as repository secrets, and never put the key in a file here, a chat or a log. The job that compiles the app does not get the key, because compiling runs code from the app's packages.

To replace the key, make a new one under [Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api), update the three secrets, run a check without uploading, then revoke the old key on the same page. Apple lets a key be downloaded only once. If a key may have leaked, revoke it first.

## When a run fails

- **Check the request:** nothing was built. The message says whether it was the commit, the key, the notes or the groups.
- **Sign and upload:** if it failed before "Upload to TestFlight", nothing was sent. If the upload itself failed, look for the build in App Store Connect before starting again.
- **Notes, groups and beta review:** the build is already uploaded. Use **Re-run failed jobs**. It skips what is done, and never uploads again. Starting a new run would upload a second build.
- **Replace What to Test:** the message says why. Fix it and start the run again; repeating it is safe.
- **Apple's agreements:** when Apple changes its terms, everything fails until the account holder accepts them in App Store Connect.

## Fallback: upload from the Mac

Use this when GitHub or the key is unavailable. The Mac must be unlocked, with Xcode 27.3 signed in to the team ([Xcode version](ios-manual-testing.md#xcode-version-mov-571)), and App Store Connect signed in in a browser.

1. Check out the commit. Find the highest build number in App Store Connect and add one.
2. Archive and export. `scripts/testflight-export-options.plist` keeps `testFlightInternalTestingOnly` false. If it were true, the outside groups could never get the build.

       export DEVELOPER_DIR=/Applications/Xcode_27.3.app/Contents/Developer
       xcodebuild archive -project ios/Moviecal.xcodeproj -scheme Moviecal \
         -destination 'generic/platform=iOS' -archivePath /tmp/Moviecal.xcarchive \
         -allowProvisioningUpdates CURRENT_PROJECT_VERSION=<number>
       cp scripts/testflight-export-options.plist /tmp/upload.plist
       plutil -replace destination -string upload /tmp/upload.plist
       xcodebuild -exportArchive -archivePath /tmp/Moviecal.xcarchive \
         -exportPath /tmp/export -exportOptionsPlist /tmp/upload.plist -allowProvisioningUpdates

3. When Apple has processed the build, open its page in App Store Connect and save What to Test. In that box, click and type; a browser tool's form fill does nothing.
4. On the same page choose Groups → **+**, tick the outside groups, then **Next** and **Submit for Review**.
