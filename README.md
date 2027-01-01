# Key Promoter

[![CI status](https://github.com/d2a8k3u/openidea-key-promoter/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/d2a8k3u/openidea-key-promoter/actions/workflows/ci.yml)
[![latest release](https://img.shields.io/github/v/release/d2a8k3u/openidea-key-promoter)](https://github.com/d2a8k3u/openidea-key-promoter/releases/latest)
[![license](https://img.shields.io/github/license/d2a8k3u/openidea-key-promoter)](LICENSE)
[![OpenIDEA 0.1.63 or newer](https://img.shields.io/badge/OpenIDEA-%E2%89%A50.1.63-blue)](#install)

Key Promoter is a plugin for [OpenIDEA](https://github.com/l0ng-ai/openidea) that shows you the keys for what you click and stops once you know them. It is for people who miss Key Promoter X from JetBrains IDEs.

![A card at the bottom of the editor shows the keys for Go to File](screenshots/card.png)

## Install

Open Settings › Plugins in OpenIDEA 0.1.63 or newer, install Key Promoter and allow the [permissions](#permissions-and-your-data) it asks for. Then click something that has a shortcut, for example File › Save All.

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
- Toolbar buttons in OpenIDEA 0.1.64 and older, which do not report these clicks as toolbar clicks. They get no card and are not counted.
- Some context menu rows, such as Copy and Find Usages in the Project view, which report nothing to plugins.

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

## Build from source

You need Rust from [rustup](https://rustup.rs). The plugin has been tried with OpenIDEA 0.1.64, not with 0.1.63.

1. Install the OpenIDEA plugin tool, version 0.1.63 or newer.

   ```sh
   cargo install --locked --git https://github.com/l0ng-ai/openidea --tag v0.1.64 ide-host --bin openidea-plugin
   ```

2. In the folder of this plugin, build and package it.

   ```sh
   openidea-plugin build
   openidea-plugin pack
   ```

3. In OpenIDEA, open Settings › Plugins, choose Install Plugin from Package File… in the gear menu and pick the `.oiplugin` file that step 2 wrote into the folder. Your own package is unsigned, so OpenIDEA warns you about that.

[CONTRIBUTING.md](CONTRIBUTING.md) has the tests and the layout of the repository.

## Credits and licence

Key Promoter is licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).

It is based on the Key Promoter plugin of [OpenIDEA](https://github.com/l0ng-ai/openidea) (`crates/ide-plugin/tests/fixtures/key-promoter`), Copyright 2026 OpenIDEA contributors, licensed under the Apache License, Version 2.0. It has been changed. Taken over: the tip schedule, the manifest skeleton, the release build profile and the test pattern. [NOTICE](NOTICE) also holds the licences of everything compiled into the plugin.

[Buy me a coffee](https://buymeacoffee.com/d2a8k3u)
