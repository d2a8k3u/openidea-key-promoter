# Contributing

Ask questions in [Discussions](https://github.com/d2a8k3u/openidea-key-promoter/discussions/categories/q-a). Report bugs and request features through the [issue forms](https://github.com/d2a8k3u/openidea-key-promoter/issues/new/choose). Report security problems as [SECURITY.md](SECURITY.md) describes, never in a public issue.

## Set up

You need Rust from [rustup](https://rustup.rs) and Node, tried with version 24. Build the plugin as [README.md](README.md#build-from-source) shows, then load your build into OpenIDEA:

```sh
openidea-plugin link
```

Open Settings › Plugins afterwards and allow the permissions. `openidea-plugin unlink` removes it again.

## Run the CI checks

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo clippy --locked --target wasm32-wasip2 -- -D warnings
cargo test --locked
node --test tests/*.test.js tests/host/shell.test.js
```

CI also builds the plugin and checks the package with the latest OpenIDEA release.

[tests/host/README.md](tests/host/README.md) explains the checks that run the plugin in a real OpenIDEA interface. CI does not run them.

## Where things live

- `src/`: counting, the tip schedule and the messages for the two pages.
- `web/`: the card and the overview.
- `locales/en.json`: the plugin's own texts. `src/texts.rs` compiles in only this file.
- `tests/states.js`, `tests/themes.js`: the sample cards, overviews and theme colours the tests use.

## What a pull request needs

- A bug fix comes with a test that fails without the fix.
- The plugin asks for no further permission.
- A change users notice is described in `README.md` and has a line in `CHANGELOG.md`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`.
