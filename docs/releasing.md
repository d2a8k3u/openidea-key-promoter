# Releasing

Do the steps in order, in the plugin folder. Stop when a command gives another result than the one stated.

## Before the first release

Wait for a stable OpenIDEA release newer than 0.1.64. It has [l0ng-ai/openidea#15987](https://github.com/l0ng-ai/openidea/pull/15987), which reports toolbar clicks to plugins. In that release, click 20 different menu, toolbar and context menu entries that have a shortcut. At least 15 of them are counted in the Key Promoter tool window.

If the release is not 0.1.65, correct the two places that say "0.1.64 and older": `README.md` and `docs/listing.md`.

## Gates

Install the tool once. The registry checks with the latest OpenIDEA release, so when a newer one than the tag below is out, install that one.

```sh
test -x .tools/bin/openidea-plugin || cargo install --locked --git https://github.com/l0ng-ai/openidea --tag v0.1.64 ide-host --bin openidea-plugin --root .tools
```

Run the CI checks in [CONTRIBUTING.md](../CONTRIBUTING.md#run-the-ci-checks). All of them exit 0.

Build and pack an unsigned package. Every command exits 0, the last line is `ok` and the capabilities are `events.input`, `project.read` and `storage`.

```sh
.tools/bin/openidea-plugin build
.tools/bin/openidea-plugin pack . --out dist/key-promoter.oiplugin
.tools/bin/openidea-plugin check dist/key-promoter.oiplugin
```

Run every `*.check.js` file as [tests/host/README.md](../tests/host/README.md) describes, in Chromium and in WebKit. All of them pass.

## Package

Maintainer only. Find the `d2a8k3u` signing key. Its public half is listed in `publishers/d2a8k3u.toml` of [l0ng-ai/openidea-plugins](https://github.com/l0ng-ai/openidea-plugins). If it is lost, follow "New keys" in that repository's README.

In `CHANGELOG.md`, replace `unreleased` with the release date. For a version after 0.1.0, raise `version` in `plugin.toml` and `Cargo.toml` first, and use that number everywhere below.

When `Cargo.lock` or the Rust toolchain changed since the last release, list the libraries linked into `plugin.wasm`. `NOTICE` names every one of them, with wasi-libc, musl and cloudlibc for `libc.a`.

```sh
CARGO_TARGET_DIR=target/linked RUSTFLAGS="-C link-arg=-Map=$PWD/target/link.map" cargo build --release --locked --target wasm32-wasip2
grep -oE 'lib[a-z_0-9]+(-[0-9a-f]{16}\.rlib|\.a)' target/link.map | sed 's/-.*//' | sort -u
```

Build again, sign the package with the key file, check it and note its SHA-256. The check prints `ok`.

```sh
.tools/bin/openidea-plugin build
.tools/bin/openidea-plugin pack . --key <key-file> --publisher d2a8k3u
.tools/bin/openidea-plugin check d2a8k3u.key-promoter-0.1.0.oiplugin
shasum -a 256 d2a8k3u.key-promoter-0.1.0.oiplugin
```

## Publish

Maintainer only. Let `gh` act as `d2a8k3u` in this shell, whichever account is active:

```sh
export GH_TOKEN=$(gh auth token --user d2a8k3u)
```

1. Merge the release into `main`.
2. For the first release, create the repository. It needs the SHA-256 object format of this one, which GitHub cannot change later.

   ```sh
   gh api user/repos -f name=openidea-key-promoter -f hash_algorithm=sha256 -F has_discussions=true -F has_wiki=false -F has_projects=false \
     -f description="Shows the keyboard shortcut for what you click in OpenIDEA and stops once you know it, like Key Promoter X in JetBrains IDEs"
   git remote add origin git@github.com:d2a8k3u/openidea-key-promoter.git
   ```

3. Push `main`. The repository page shows it with the README, and CI passes.

   ```sh
   git push -u origin main
   ```

4. For the first release, add the topics, then turn on "Sponsorships" and "Private vulnerability reporting" in the repository settings.

   ```sh
   gh repo edit d2a8k3u/openidea-key-promoter --add-topic openidea,openidea-plugin,keyboard-shortcuts,shortcuts,key-promoter,productivity
   ```

5. Create the GitHub release. The release page lists the package.

   ```sh
   gh release create v0.1.0 d2a8k3u.key-promoter-0.1.0.oiplugin --title "Key Promoter 0.1.0" --notes-file CHANGELOG.md
   ```

6. Open a pull request in `l0ng-ai/openidea-plugins` that adds `plugins/d2a8k3u.key-promoter.toml`: the content of `release/d2a8k3u.key-promoter.toml` followed by the version below, with the SHA-256 you noted.

   ```toml
   [[versions]]
   version = "0.1.0"
   package = "https://github.com/d2a8k3u/openidea-key-promoter/releases/download/v0.1.0/d2a8k3u.key-promoter-0.1.0.oiplugin"
   sha256 = "<sha-256 of the package file>"
   ```

   In the description, say why the plugin asks for `events.input` and `project.read`, and how it differs from Presentation Assistant. The registry checks pass, and after the merge the plugin appears in Settings › Plugins.

## After release

Watch the releases of [l0ng-ai/openidea](https://github.com/l0ng-ai/openidea) and the issues of the registry and of this repository. When a release breaks the plugin, publish a fix within 30 days, or the registry delists it.

## Roll back

Open a pull request in the registry that removes the newest `[[versions]]` table, so that new installs get the previous version. For the first version, remove the plugin file, which delists the plugin. Installed copies keep working. To reach them, publish a fixed, higher version.
