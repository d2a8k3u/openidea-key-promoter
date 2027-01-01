# Checks in a real OpenIDEA

The `*.check.js` files run the built plugin in the OpenIDEA 0.1.64 server and interface, in Chromium or Playwright's WebKit. A bridge in this folder stands in for the desktop app, so your installed OpenIDEA is not started or changed. They run on macOS.

## What you need

- `openidea-server` from the OpenIDEA v0.1.64 release.
- The built frontend (`dist/`) of the v0.1.64 source.
- A v0.1.64 source tree of OpenIDEA with its dependencies installed. The bridge loads Playwright and OpenIDEA's test shim from it.
- Chromium and WebKit for the Playwright version of that tree.
- The plugin built with `openidea-plugin build`.

Set these variables:

| Variable | Value |
| --- | --- |
| `OPENIDEA_SERVER` | The `openidea-server` binary |
| `OPENIDEA_HOST_UI` | The built frontend folder |
| `OPENIDEA_HOST_TREE` | The source tree |
| `PLAYWRIGHT_BROWSERS_PATH` | The folder that holds the browsers |
| `OPENIDEA_SERVER_HOME` | A new empty folder for every run, outside `~/.openidea` and `~/Library` |
| `OPENIDEA_HOST_ENGINE` | `chromium` or `webkit` |

## Run

Run one file at a time, from the folder of the plugin:

```sh
node --test tests/host/first-card.check.js
```

A run fails if another server or browser from the same paths is still running.

## Screenshots

This command takes the two pictures in `screenshots/` again, in Chromium, and overwrites them. It needs the same variables, except `OPENIDEA_HOST_ENGINE`.

```sh
node tests/host/screenshots.js
```
