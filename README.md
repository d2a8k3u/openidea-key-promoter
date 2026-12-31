# Key Promoter

Key Promoter is a plugin for OpenIDEA that shows you the keys for what you click and stops once you know them. It is for people who miss Key Promoter X from JetBrains IDEs.

## What it does

When you click something that has a shortcut, a card shows its keys. This happens on the 1st, 3rd, 10th and every 25th click on it. Tips are at least 30 seconds apart, a card stays for 4 seconds, and it never takes the typing focus.

Press the keys while the card is up and the card changes to show it. Use them 5 times in a row and the shortcut counts as learned, so its tips stop. Click it 3 times in a row and the tips start again.

To silence one shortcut, choose Don't show again on its card, or run the command Don't Show the Last Shortcut Again.

## Overview

The Key Promoter tool window on the right lists your missed, learned and muted shortcuts. You can mute a missed shortcut and unmute a muted one there.

It also shows, for up to the last 8 weeks, how often you used the keys, for example "14 of 20". Muted shortcuts are left out of these numbers. Weeks start on Monday at 00:00 UTC.

Reset everything… removes all counts, learned and muted shortcuts. It asks first.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Show cards | On | Turn it off to hide the cards. Counting goes on. |
| Reduce motion | Off | Keys on the card do not move. It is always on when your system asks for reduced motion. OpenIDEA's own Reduce motion switch does not reach the plugin. |

## Permissions and your data

OpenIDEA asks you to allow three permissions.

| Permission | Why Key Promoter needs it |
| --- | --- |
| Observe keystrokes and editor input (`events.input`) | To see which action you ran, and whether by mouse or by keys. |
| Store its own data (`storage`) | To keep your counts and muted shortcuts. |
| Read files in the open project (`project.read`) | Only to tell your project windows apart, so each one shows its own card. The plugin reads no files. OpenIDEA has no smaller permission for this. |

Key Promoter uses no network, sends no telemetry and needs no account. OpenIDEA stores its data on the computer that runs the project's plugins, which for a remote project is the remote one. Uninstalling the plugin deletes the data. On a remote computer that happens the next time OpenIDEA connects to it.

## Differences to Presentation Assistant

Presentation Assistant is part of OpenIDEA (Appearance › Presentation Assistant) and is off by default.

- It shows the shortcut of every action you run. Key Promoter gives tips only for what you clicked.
- It keeps showing them. Key Promoter stops once you know the shortcut.

If you turn both on, Presentation Assistant can cover the card.

## What it cannot do

Clicks it does not see:

- Tool window buttons. OpenIDEA reports no click on them.
- Toolbar buttons in OpenIDEA 0.1.64, which does not report these clicks as toolbar clicks. They get no card and are not counted.
- Some context menu rows, which report nothing to plugins.

What gets counted differently:

- Each remote project's computer counts and mutes on its own.
- OpenIDEA reports the mouse's Back and Forward buttons as keys. Key Promoter therefore never counts keys for Back and Forward, and never marks these two as learned.
- In an OpenIDEA that reports toolbar clicks, Enter or Space on a focused toolbar button counts as a click.

What you may notice on screen:

- A card waits while a dialog or popup of OpenIDEA is open. It does not wait for file pickers, for windows of their own such as Settings or New Project, or for dialogs that leave the window usable.
- A tab moved out with Window › Move Tab to New Window has no card in its new window.
- In a 1400 × 900 window, a pinned Find in Files window can cover the keys on a card.
- Keys pressed in about the last 0.7 seconds of a card find it already gone. The 1st and 5th use then bring a new card. The others are only counted.
- OpenIDEA unloads the plugin after 5 idle minutes. The next card then takes about 3 seconds.
- If you change the plugin's Reduce motion setting while the empty overview is open, its Play button keeps the old setting until you hide the overview and show it again.
- If you change the keys of a shortcut in the keymap, the overview shows the new keys after you next use the action.

The plugin's own texts are in English. Action names are the ones OpenIDEA shows, in its language.

In a project in Restricted Mode, OpenIDEA runs no plugin code: there are no cards, nothing is counted and the overview stays blank.

## Build and install

You need an OpenIDEA with plugin API 1.26. The plugin has been tried with OpenIDEA 0.1.64, not with older releases. To build it you need Rust from [rustup](https://rustup.rs).

1. Install the OpenIDEA plugin tool.

   ```sh
   cargo install --locked --git https://github.com/l0ng-ai/openidea --tag v0.1.63 ide-host --bin openidea-plugin
   ```

2. In the folder of this plugin, build and package it.

   ```sh
   openidea-plugin build
   openidea-plugin pack
   ```

3. In OpenIDEA, open Settings › Plugins, choose Install Plugin from Package File… in the gear menu and pick the `.oiplugin` file that step 2 wrote into the folder. The package is unsigned, so OpenIDEA warns you about that.

## Development

Run the tests from the folder of this plugin. The JavaScript tests need Node, tried with version 24.

```sh
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
node --test tests/*.test.js tests/host/shell.test.js
```

`tests/host/README.md` explains the checks that run the plugin in a real OpenIDEA interface.

## Credits and licence

Key Promoter is licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).

It is based on the Key Promoter plugin of [OpenIDEA](https://github.com/l0ng-ai/openidea) (`crates/ide-plugin/tests/fixtures/key-promoter`), Copyright 2026 OpenIDEA contributors, licensed under the Apache License, Version 2.0. It has been changed. Taken over: the tip schedule, the manifest skeleton, the release build profile and the test pattern. See [NOTICE](NOTICE).
