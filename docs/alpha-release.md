# First playable alpha

The alpha is for one player running Cardfight Lab on their own machine. The
local workspace runs on loopback and opens without signing in. Players can
enter cards, build and version decks, practice hands, and record matches and
review their results.

Hand Lab assists with dealing, mulligans, turn progression, and a limited set
of game rules. The player resolves most card abilities, costs, triggers,
opponent actions, and game outcomes manually. See the
[Hand Lab rules](../frontend-web/src/features/hand-lab/rules/README.md).

## Version and artifacts

The first candidate is `0.1.0-alpha.1`.
Read the release version from [`frontend-web/package.json`](../frontend-web/package.json).
Regenerate the npm lockfile when changing the version.

The [Release candidate workflow](../.github/workflows/release-candidate.yml)
runs on demand for a selected Git ref. Once the workflow is on the default
branch, open **Actions → Alpha release candidate → Run workflow** and select
the reviewed ref. Existing CI checks, including desktop and mobile browser
smoke coverage, gate the candidate. Clean runners verify the extracted source
installation and the loaded image.
[GitHub manual workflow runs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

| File | Use |
| --- | --- |
| `cardfight-<version>-source.zip` | Versioned source for local single-user installation |
| `cardfight-<version>-linux-amd64.tar.gz` | Saved Linux x86-64 Docker image tagged `cardfight:<version>` for hosted rehearsal |
| `SHA256SUMS` | SHA-256 checksums for the candidate files |
| `release-notes.md` | Changes and limitations |
| `build-info.txt` | Version, source commit, and Docker image ID |

Download and extract the `cardfight-<version>` artifact from the successful
workflow run. Run `sha256sum --check SHA256SUMS` from the extracted directory
on Linux. On Windows, use `Get-FileHash -Algorithm SHA256 <file>` and compare
each hash with `SHA256SUMS`.

## Install and verify

1. Extract the source ZIP into a new directory and open the extracted project
   root. Use Python 3.12, Node.js 24, and PostgreSQL 18. The automated clean
   installation runs on Linux x86-64. The
   [Windows launcher](../README.md#quick-start-on-windows) is a separate path to
   verify from the candidate before offering it to Windows testers.
2. Create an empty database for the install. Install dependencies, configure
   `DATABASE_URL`, and start the app following the
   [Linux setup](../README.md#setup-on-macos-or-linux) or
   [Windows quick start](../README.md#quick-start-on-windows). Use the
   extracted directory in place of cloning the repository. Confirm the
   connection targets the new database before initializing its schema.
3. Open the local UI and confirm `/api/ready` returns `200`. Create a card
   and deck version, save a test match, and reload to verify the saved data.
   Use a deck with cards to deal and mulligan in Hand Lab, then reload and
   verify Undo.

For hosted rehearsal, load the image with
`docker load --input cardfight-<version>-linux-amd64.tar.gz` and follow the
[staging runbook](staging.md). Use a separate PostgreSQL database and the
hosted OIDC configuration.

## Upgrade and recover

1. Verify the new candidate in a fresh directory with a copy of your data.
   Keep the previous artifact and a secure copy of its configuration.
2. Stop the app and take a
   [PostgreSQL backup](database-migrations.md#back-up-and-restore-postgresql).
   Restore that backup into an empty scratch database. Verify the schema and
   representative decks, matches, and plans before using the new version with
   your normal database.
3. Install the candidate in a new directory, check the intended database
   connection, and apply the documented PostgreSQL upgrade explicitly.
   Start Cardfight and verify readiness and saved records.
4. To roll back an app-only change, stop the new release and run
   the previous artifact after checking database compatibility. If the schema
   changed or data recovery is needed, restore the pre-upgrade backup into a
   separate database, verify it with the previous artifact, then switch the
   connection. Preserve the upgraded database for recovering any newer saves.

Existing SQLite workspaces follow the
[legacy recovery guide](legacy-sqlite-recovery.md).

## Review before publishing

- [ ] Record the reviewed commit, version, successful run, and checksums.
- [ ] Verify a fresh install from the download on the intended tester's OS
      and record the runtimes, including a clean Windows launcher check if
      offering that path.
- [ ] Rehearse backup, restore, and application rollback with test data.
- [ ] Review these open items and record which limitations the release accepts.
- [ ] Explicitly choose whether to publish the verified candidate.

| Open work | Alpha limitation or scope |
| --- | --- |
| [#48](https://github.com/Trevasaures/cardfight/issues/48) | A route render failure may require refreshing the page to restore navigation. |
| [#49](https://github.com/Trevasaures/cardfight/issues/49) | Use the existing GitHub issue tracker to report alpha bugs. |
| [#50](https://github.com/Trevasaures/cardfight/issues/50) | A stalled API call can leave a page waiting. If a save times out, check for the record before trying it again. |
| [#51](https://github.com/Trevasaures/cardfight/issues/51) | The broader OS and runtime support matrix is pending. |
| [#52](https://github.com/Trevasaures/cardfight/issues/52) | Deck building starts from the saved catalog and uses manual entry. |
| [#53](https://github.com/Trevasaures/cardfight/issues/53) | Enter cards and prepare a deck version before the first solo practice session. |

[Online matches](https://github.com/Trevasaures/cardfight/issues/58) and the
[local Compose workflow](https://github.com/Trevasaures/cardfight/issues/72)
remain follow-ups. Opening the hosted beta requires
[invitation hardening](https://github.com/Trevasaures/cardfight/issues/74)
and the [hosted deployment and recovery checks](staging.md#verify-the-public-service).
