# Store packages

Lyceum ships to the GitHub Releases (Windows, Linux, Android) and to these
free stores. Store builds turn the built-in updater off
(`electron/services/distribution-channel.ts`): the store delivers updates.

| Store | Files | Build | Status |
|---|---|---|---|
| Flathub | `flatpak/`, `linux/` | Flathub's own builders (from source) | Source-build manifest ready; user opens the submission PR |
| Snap Store | `snap/` | `.github/workflows/stores.yml` | Ready, needs the `lyceum` name and credentials |
| Microsoft Store | `electron-builder.json5` (`appx`), `build/appx/` | `.github/workflows/stores.yml` | Ready, needs the Partner Center identity |

Shared metadata lives in `linux/` (AppStream metainfo and the .desktop file)
and `screenshots/` (PNG, linked from the metainfo through raw.githubusercontent).

## Every release

Before tagging, add the release to the AppStream metadata:

```sh
node scripts/release/update-store-manifests.mjs 1.20.0 --note "One line about the release"
```

After the GitHub release is published, the release workflow starts "Stores",
which points `snap/snapcraft.yaml` at the new .deb, builds the snap and
uploads it, and builds the MSIX packages. Running the script again locally
updates the Flathub test manifest and snapcraft.yaml to the published .deb.

## Snap Store (one time)

1. Create an Ubuntu One account and sign in at https://snapcraft.io.
2. `snapcraft register lyceum`
3. `snapcraft export-login --snaps=lyceum --acls=package_access,package_push,package_update,package_release -`
   and save the output as the repository secret `SNAPCRAFT_STORE_CREDENTIALS`.
4. Run the "Stores" workflow by hand for the latest tag (or wait for the next release).
5. On the forum (https://forum.snapcraft.io, category "store-requests"), ask for
   auto-connection of `removable-media` (Kindle over USB) and
   `password-manager-service` (keeps the sync session). Until then users can run
   `snap connect lyceum:removable-media`.

Known limit: Kindles that use MTP (gvfs) are not reachable from the snap sandbox;
USB mass-storage Kindles and Send to Kindle by e-mail work.

## Microsoft Store (one time)

1. Register as an individual developer at https://storedeveloper.microsoft.com (free).
2. In Partner Center, create the app and reserve the name "Lyceum".
3. Under Product identity, copy `Package/Identity/Name`, `Package/Identity/Publisher`
   (starts with `CN=`) and `Package/Properties/PublisherDisplayName` into the
   repository variables `MSSTORE_IDENTITY_NAME`, `MSSTORE_PUBLISHER` and
   `MSSTORE_PUBLISHER_DISPLAY_NAME`.
4. Run the "Stores" workflow; download the `store-msstore` artifact and upload the
   `.appx` files to a new submission. The Store signs them.
5. Store listing: privacy policy URL https://higino-neto.github.io/Lyceum/privacy.html,
   screenshots from `screenshots/`, age rating questionnaire.

## Flathub (one time)

App ID: `io.github.Higino_Neto.Lyceum` (Flathub maps the GitHub user
`Higino-Neto` to `Higino_Neto`; ownership is verified through GitHub).

Files:

- `flatpak/io.github.Higino_Neto.Lyceum.yml` — the Flathub manifest. Builds
  from the git tag, offline: `npm ci`, `npm run build`, `electron-builder --linux dir`.
- `flatpak/generated-sources.json` — every npm package (the root and `vendor/pdfjs-*` lockfiles) plus the Electron zip and
  headers. Regenerate it whenever `package-lock.json` changes (every
  lockfile entry needs `resolved` + `integrity`, or the package is skipped):

  ```sh
  pip install "git+https://github.com/flatpak/flatpak-builder-tools.git#subdirectory=node"
  flatpak-node-generator npm package-lock.json -r --electron-node-headers \
    --node-sdk-extension node22 -o packaging/flatpak/generated-sources.json
  ```
- `flatpak/io.github.Higino_Neto.Lyceum.deb.yml` — quick local test that
  repackages the release .deb (not for Flathub).

Local test of the Flathub manifest (builds the current commit):

```sh
flatpak install --user flathub org.flatpak.Builder
packaging/flatpak/test-local.sh --run
```

Before submitting:

- Replace `@SUPABASE_URL@` and `@SUPABASE_ANON_KEY@` in the manifest copy you
  submit (they are public values that ship in every build), and set `tag:` to
  the release plus `commit:` to its hash.
- Flathub's generative-AI policy: AI-assisted packaging must be disclosed in the
  submission, and the submission PR must be opened by a person, not an AI tool.
- Submission: fork https://github.com/flathub/flathub (uncheck "copy the master
  branch only"), branch from `new-pr`, add the manifest, `generated-sources.json`
  and `flathub.json` at the top level, and open the PR against `new-pr` titled
  "Add io.github.Higino_Neto.Lyceum". Explain each permission in the PR (`home`
  and `/run/media` for ebook folders and Kindles, gvfs for MTP Kindles,
  `org.freedesktop.secrets` for safeStorage).
- After acceptance, Flathub creates `flathub/io.github.Higino_Neto.Lyceum`; each
  release then needs a PR there bumping `tag`/`commit` (and
  `generated-sources.json` when the lockfile changed).
