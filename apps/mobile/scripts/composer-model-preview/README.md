# Composer model labels

The real iOS composer and model sheet run against synthetic Codex and Claude catalogs. The model-loading hook and query cache are real; the room client, connection status and clipboard are mocked. No messages, inference requests or live settings changes are sent. The controls above the composer belong only to this fixture.

From `apps/mobile`, start the isolated Metro on 8099:

```sh
node scripts/composer-model-preview/start.cjs
```

Launch an installed compatible debug client on a booted iOS simulator, passing its UDID and bundle identifier:

```sh
xcrun simctl launch --terminate-running-process SIMULATOR_UDID APP_BUNDLE_ID -RCT_jsLocation localhost:8099
```

With `idb` and `idb_companion` connected to that simulator, run from the repository root:

```sh
python3 apps/mobile/scripts/composer-model-preview/verify-ios.py \
  --udid SIMULATOR_UDID \
  --output .context/composer-label-checks
```

`--idb /path/to/idb` overrides the CLI path. The script checks automatic selections, explicit effort, provider switching, cached labels while disconnected, account isolation, reconnection and a retained Claude session after the global provider changes to Codex. It also checks the model and effort picker labels and rejects any native accessibility label containing “Provider default.” Screenshots and results are written to the output directory. Start from a fresh app launch before repeating the script.

The catalog versions are examples for testing label resolution, not pinned production defaults. The main app uses the connected provider's catalog. Native verification here covers iOS; the Android composer shares the same label helpers but needs its own device check.
