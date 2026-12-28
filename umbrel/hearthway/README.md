# Installing on Umbrel in development mode

For testing this package before it is in any app store. Version 1.0.0 was
installed and restarted on umbrelOS 2.1.1 (`amd64`), keeping its data. `arm64`
and app updates have not been tested.

## Before you start

The version in `umbrel-app.yml` must be released: pushing the tag `v<version>`
publishes `ghcr.io/rmeiio/hearthway:<version>`. The GHCR package must be public,
and the image must list both `linux/amd64` and `linux/arm64`:

```sh
docker buildx imagetools inspect ghcr.io/rmeiio/hearthway:1.0.0
```

## Install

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

**Uninstalling deletes the app data.** Back it up first if you want to keep it.

## Check

- Opening the app asks for the Umbrel login before showing Hearthway. This also
  applies to `http://umbrel.local:3000`, which is served by `app_proxy`.
- A saved persona item survives an app restart and an app update.
- `hearthway.db` exists in `/home/umbrel/umbrel/app-data/hearthway/data/`.
- The `hearthway` container is reported as healthy.
