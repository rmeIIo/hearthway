# Hearthway on Umbrel

Install from the [community app store](#community-app-store). Copying the package
over SSH is only for [development](#development-mode).

Version 1.0.0 was installed in development mode and restarted on umbrelOS 2.1.1
(`amd64`), keeping its data. Installing from the store, app updates and `arm64`
have not been tested.

## Community app store

1. In umbrelOS, open the **App Store**, then its menu, and choose
   **Community App Stores**.
2. Paste `https://github.com/rmeIIo/hearthway-umbrel-store` and click **Add**.
3. Open the Hearthway store and install Hearthway.

**Uninstalling deletes the app data.** Back it up first if you want to keep it.

### Switching from development mode

Do not uninstall the app. Remove only the package copied into the official app
store, which has the same app ID as the one in the community store, then add the
community store:

```sh
ssh umbrel@umbrel.local rm -rf \
  /home/umbrel/umbrel/app-stores/getumbrel-umbrel-apps-github-53f74447/hearthway
```

## Releasing an update

1. Set the new version in `umbrel-app.yml` (`version`) and in both `image` tags
   of `docker-compose.yml`.
2. Merge that change, then tag the merged commit and push the tag:

   ```sh
   git tag v1.0.1
   git push origin v1.0.1
   ```

The `release` workflow runs the checks, publishes
`ghcr.io/rmeiio/hearthway:<version>` for `linux/amd64` and `linux/arm64`, then
copies this folder to the store repository as the commit `Hearthway <version>`.
umbrelOS is set to refresh app stores every five minutes (not yet timed on a
device) and then offers the update in the App Store. A push to a branch releases
nothing.

A pre-release tag, with a hyphen such as `v1.0.1-rc.1`, must match `version` too.
It publishes the image but never reaches the store.

The workflow needs the public repository `rmeIIo/hearthway-umbrel-store`, the
secret `UMBREL_STORE_TOKEN` in this repository (a fine-grained token with
`contents: write` on the store repository only) and a public GHCR package.

## If the release fails

Open the failed run under **Actions** and check which job stopped.

- **`checks`:** nothing was published. If the tag does not match `version`, or a
  check fails, fix it, delete the tag and tag again:

  ```sh
  git tag -d v1.0.1
  git push origin :refs/tags/v1.0.1
  ```

- **`publish`:** the store was not touched. Use **Re-run failed jobs**.
- **`store`:** the image is published but the update is not offered. If the
  secret is missing or the token expired, set a new one. If branch protection on
  the store rejected the push, let the token's owner bypass it. Then use
  **Re-run failed jobs**.

Only re-run the latest release: re-running an older one puts its version back in
the store.

## Development mode

For testing a package before releasing it to the store.

### Before you start

The version in `umbrel-app.yml` must have a published image. The GHCR package
must be public, and the image must list both `linux/amd64` and `linux/arm64`:

```sh
docker buildx imagetools inspect ghcr.io/rmeiio/hearthway:1.0.0
```

### Copy and install

Run from the repository root. This copies the package into the official app store
directory on the device, then installs it (see Umbrel's
[testing guide](https://github.com/getumbrel/umbrel-apps/blob/master/.agents/skills/umbrel-test-app/SKILL.md)).

Run both commands together: when umbrelOS updates the official app store it
replaces that directory, which removes the copied package.

```sh
rsync -av --delete umbrel/hearthway/ \
  umbrel@umbrel.local:/home/umbrel/umbrel/app-stores/getumbrel-umbrel-apps-github-53f74447/hearthway/
ssh -t umbrel@umbrel.local sudo umbreld client apps.install.mutate --appId hearthway
```

## Check

- Opening the app asks for the Umbrel login before showing Hearthway. This also
  applies to `http://umbrel.local:3000`, which is served by `app_proxy`.
- A saved persona item survives an app restart and an app update.
- `hearthway.db` exists in `/home/umbrel/umbrel/app-data/hearthway/data/`.
- The `hearthway` container is reported as healthy.
