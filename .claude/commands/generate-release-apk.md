---
description: Generate a signed release APK — audit export/backup logic for drift, refresh the Ask Vault knowledge doc with new features, bump the version (minor for features, patch for fixes), commit on a release branch and merge it into main through a pull request (never commit to main directly), build the APK, and publish it as a GitHub Release so installed apps offer the update.
---

You are generating a release APK for SpendVault (a Capacitor Android app). Follow these steps
IN ORDER — don't jump to the build step before the first two are actually done.

## 1. Check whether the export/backup logic needs updating from recent bug fixes

The backup/export format is centralized in `src/services/backupCodec.ts` (`KEY_MAP`,
`minifyPayload`, `expandPayload`) and consumed by `src/components/Settings.tsx` (export, plus
the separate "ultra-compressed" clipboard path) and `src/components/OnboardingScreen.tsx`
(first-run import). `KEY_MAP` is rename-only, not an allowlist — an unmapped field still
round-trips under its full name, so nothing is silently dropped — but any field added, removed,
or renamed on the core data models (`Transaction`, `Account`, `User`, `Debt`, `RecurringBill`,
`SplitEvent`, etc. in `src/types.ts`) during recent work should get a short code so backups stay
compact and consistent.

- Look at what actually changed recently (`git log`/`git diff` since the last release build, or
  over the commits covering "the bug fixes we've done") for edits to `src/types.ts` and any new/
  renamed field on the core models.
- Cross-check each changed field against `KEY_MAP` in `src/services/backupCodec.ts` — flag
  anything missing a short code.
- Separately check the ultra-compressed clipboard path in `Settings.tsx` (search for
  `SV_ULTRA_` / `expandId` — currently around line 1080+): it hand-maintains its own list of
  ID-reference fields to remap (`t.id`, `t.accountId`, `t.linkedTransactionIds`,
  `a.cashbackDestinationAccountId`, `d.transactions[].linkedTxId`, etc.). If a recent fix added a
  new linked-transaction-style ID field, this list needs the same addition — it's a second,
  hand-maintained list separate from `KEY_MAP` and easy to forget.
- If you find a real gap, fix it (add the short code / remap entry) and run `npx tsc -b` to
  confirm it still compiles before moving on. If nothing needs updating, say so briefly — don't
  invent changes just to have something to report.

## 2. Refresh the Ask Vault knowledge doc with any new feature knowledge

The in-app "Ask Vault" assistant answers grounded ONLY from its knowledge doc — the `APP_KNOWLEDGE`
string in `src/knowledge/appKnowledge.ts` — plus the dynamic context assembled by
`src/services/buildVaultContext.ts`. Any user-facing feature, screen, flow, or queryable field added
since the last release must be reflected here, or the assistant returns an out-of-scope fallback (or,
for data it genuinely can't see, an honest "I can't find that") instead of a real answer.

- Review what changed recently (`git log`/`git diff` since the last release build) for NEW
  user-facing features/screens/flows/fields — new Settings toggles, new tabs, new log/entry flows,
  new data on transactions/accounts, etc.
- For each, check BOTH layers:
  - **`appKnowledge.ts`** — does the doc DESCRIBE the feature so "how do I…" / "what is…" questions
    can be answered? Add a concise entry if not.
  - **`buildVaultContext.ts`** — if the feature adds data the user would ask numbers about (e.g.
    tags, a new category/account type, a new balance), does the summary/slice actually SURFACE that
    data? Add it if not — documenting a feature whose data the context never emits still yields
    "I can't see that in your data." (Example: tag-based answers needed a by-tag summary, `#tag`
    query detection, tags on the transaction rows, and a pre-computed filtered total.)
- The `/audit-ask-vault-doc` command performs this coverage audit in depth (it enumerates the whole
  user-facing surface from the code and diffs it against the doc). Run it — or apply its findings —
  whenever the release includes more than a trivial change.
- Fix any real gaps, run `npx tsc -b`, and include the doc/context updates in the release commit
  (step 3). If the doc already covers everything, say so briefly — don't pad it with redundant entries.

## 3. Audit and update App Tour and Feature Tours for recent changes

Check whether recent user-facing UI changes, feature renames, tab additions, or workflow updates require updates to the in-app guided tours (in `src/components/AppTour.tsx` or feature tour definitions):

- Review recent changes (`git log`/`git diff` since the last release build) for renamed tabs, updated button labels, new Hub features, or modified UI layouts.
- Check `src/components/AppTour.tsx` to verify that step titles, descriptions, target CSS selectors, sample mock data, and feature tour titles (e.g. Wealth, Mutual Funds, EPF, Hub cards) accurately match the current UI.
- Fix any stale tour text, target selectors, or broken tour steps, and verify with `npx tsc -b`
  (`tsc --noEmit` is a no-op here: the root tsconfig has `files: []`).

## 4. Bump the version, then merge into `main` through a branch

Every release bumps `APP_VERSION` in `src/utils.ts` (`'vMAJOR.MINOR.PATCH'`). The in-app updater
(`src/services/AppUpdateService.ts`) only offers a GitHub Release whose tag is newer than the
installed `APP_VERSION`, and Android refuses to install an APK whose versionCode isn't higher, so a
release without a bump never reaches anyone. `versionCode`/`versionName` are derived from
`APP_VERSION` by `android/app/build.gradle` (`v2.2.0` → 20200 / `2.2.0`): never hand-edit them.

**Which number goes up** — decide from what actually changed since the previous release tag
(`git describe --tags --abbrev=0 --match 'v*'`; `git log <tag>..HEAD --format=%s`, and the diffs).
This is the user's hard rule (2026-12-08). Judge the CHANGE, not the commit prefix: a commit
labelled `feat(...)` that only reworks how an existing screen looks or behaves is still a PATCH.

| Bump | When | Example |
|---|---|---|
| **MINOR**, PATCH resets to 0 (`v2.3.x` → `v2.4.0`) | ONLY when a genuinely NEW feature ships: something the app could not do before | a new screen or tab, a new account type, a new setting that adds a capability |
| **PATCH** (`v2.3.0` → `v2.3.1`) | everything else: bug fixes and UI/UX fixes, including redesigns or rearrangements of existing screens, alignment, copy, behaviour tweaks to existing flows | a wrong total, a misaligned row, a restyled card, a button removed or turned into an icon, a picker that now starts on Monday |
| **MAJOR**, the rest reset (`v2.x.y` → `v3.0.0`) | very large, app-altering releases: major new features introduced together, a change to the app's architecture, or a change of the app's overall theme and look | a full redesign, a new data/storage architecture, a major new feature set |

- A user's explicit request for this run ("make it v2.4.0", "just a patch") overrides the table.
- When unsure between two levels, take the lower one and say why in the report.
- Uncommitted work going into the release counts too: judge it the way its commit will be prefixed.
- MINOR and PATCH must each stay under 100 (they're packed into versionCode); at 99, bump the
  next number up instead.
- **The first release under these rules is `v2.2.0`** (decided 2026-11-30: it brings the updater,
  the accounts carousel and debit card transactions). No `v*` tag exists before it, so skip the
  table for that one run.
- Say which bump was chosen and why in your report, e.g. "v2.2.0 → v2.3.0: minor (2 feat commits)".
- Commit the bump with the release changes.

Unless told otherwise for this run, `main` is always the target branch for a release. It is the
one permanent branch and the GitHub default, and it is never renamed as the version goes up:
versions are the tags `gh release create` makes (step 6), not branches. (Until 2026-12-05 releases
went to version-named branches, `build-ver-2.1` then `build-ver-2.2`; those are frozen history.)
Work happens on short-lived `feat/…` / `fix/…` branches cut from `main` and merged back.

**Never commit directly to `main`, and never push to it directly.** Everything reaches `main`
through a branch and a pull request, the release commit included (the user's standing rule,
2026-12-08):

- If you start on `main` with uncommitted changes, first cut a branch from it
  (`git switch -c release/<APP_VERSION>`) so nothing is committed on `main` itself. Make sure
  local `main` matches `origin/main` first (`git fetch` and compare); if it is behind, stop and ask.
- If there's pending work on another branch, merge it into `main` with its own pull request, or
  merge it into the release branch so it ships with the release.
- Commit any uncommitted changes needed for the release, plus the version bump, on the release
  branch (ask first if it's unclear whether something should be included).
- Push the release branch (`git push -u origin release/<APP_VERSION>`), open a pull request into
  `main` (`gh pr create --base main --head release/<APP_VERSION> --repo the-3bhu1/spendvault`),
  wait for its checks to pass, and merge it (`gh pr merge --merge`). If a check fails, fix it on the
  branch; never bypass it, and never merge with `--admin`.
- Then `git switch main && git pull --ff-only`, so the build in step 5 runs from the merged `main`.
- Pushing affects the shared remote — confirm with the user before pushing unless they've
  already told you to push as part of this request.
- The repo's pre-commit guard (`.githooks/pre-commit`) blocks keystores, passwords and
  machine-specific paths. If it blocks a commit, fix what it names — never `--no-verify` past it
  without asking the user. Never stage `android/gradle.properties` changes that add
  `org.gradle.java.home`, nor `android/local.properties`, `key.properties` or anything in `release/`.

## 5. Build the release APK

This works the same on macOS and Windows (from any shell, Git Bash included). `docs/RELEASE.md`
covers the machinery and the one-time setup per machine.

1. Run `npm run release:doctor` FIRST. It reports this machine's signing setup, JDK, Android SDK and
   Docker, and which route `release:apk` will take. If neither route is READY, stop and report the
   `[!!]` lines to the user — the fixes (copying in the keystore, `npm run release:setup`, starting
   Docker Desktop) need them, and `release:setup` asks for passwords interactively, so the user must
   run it in their own terminal. Never create, regenerate or download a keystore: a different key
   produces an APK that cannot update an installed SpendVault, and reinstalling wipes localStorage,
   which is where all user data lives.
2. Run `npm run release:apk` (auto-picks: the local toolchain if ready, else Docker). Force a route
   with `npm run release:apk -- --local` or `-- --docker`. The Docker route's first run on a machine
   builds a multi-GB image and is slow (run it in the background); later runs are minutes.
3. Gradle itself refuses to package a release with no signing configured, with the wrong password,
   or with any keystore whose certificate is not SpendVault's — so a finished build is a correctly
   signed one. The output is copied to `release/SpendVault-<APP_VERSION>-<commit>.apk` (a `-dirty`
   suffix means uncommitted changes went in — build from the pushed commit instead).

- Build from the pushed, committed state: the file name must not end in `-dirty`.
- For a Google Play upload, build the App Bundle instead: `npm run release:aab` (same routes, same
  key check, output `release/SpendVault-<APP_VERSION>-<commit>.aab`). A bundle build leaves out
  `REQUEST_INSTALL_PACKAGES`, so Play builds never update themselves. Skip step 6 for a bundle.

## 6. Publish the APK as a GitHub Release

Installed sideloaded apps check `https://api.github.com/repos/the-3bhu1/spendvault/releases/latest`
once a day and offer any newer tag that carries an `.apk` asset. Publishing is part of this command
(the user set it up that way), so no extra confirmation is needed:

```
gh release create <APP_VERSION> release/SpendVault-<APP_VERSION>-<commit>.apk \
  --repo the-3bhu1/spendvault --target main \
  --title "SpendVault <APP_VERSION>" --notes-file <notes.md>
```

- The tag is exactly `APP_VERSION` (e.g. `v2.1.1`). Never mark it draft or prerelease: the app
  only sees the latest full release.
- The notes are shown in the app's update dialog, so write them for the user, not for developers:
  a short bullet list of what changed since the previous release tag (from `git log <prev-tag>..`),
  in plain words, at most about 10 lines. No commit hashes, file names or internal jargon.
- The repo is public, so the APK is downloadable by anyone. It holds no user data.
- Report the final APK path, its size and SHA-256 (all printed by `release:apk`), which route built
  it, and the release URL `gh` prints.
