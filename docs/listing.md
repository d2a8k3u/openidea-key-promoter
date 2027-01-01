Click something that has a shortcut and a card shows you its keys. Once you use the keys 5 times in a row, the tips for that shortcut stop. For people who miss Key Promoter X from JetBrains IDEs.

## What it does

- Shows a card on the 1st, 3rd, 10th and every 25th click, at least 30 seconds apart. It stays for 4 seconds and never takes the typing focus.
- Changes the card when you press the keys while it is up.
- Starts the tips again when you click 3 times in a row.
- Lists your missed, learned and muted shortcuts in a tool window, with how often you used the keys in each of the last 8 weeks.
- Mutes one shortcut from its card, from the tool window or with a command.

OpenIDEA's own Presentation Assistant shows the shortcut of every action you run. Key Promoter shows only what you clicked, and stops once you know it.

## Clicks it does not see

- Tool window buttons.
- Toolbar buttons in OpenIDEA 0.1.64 and older.
- Some context menu rows, such as Copy and Find Usages in the Project view.

## Permissions

- Observe keystrokes and editor input: to see which action you ran, and whether by mouse or by keys.
- Store its own data: to keep your counts and muted shortcuts.
- Read files in the open project: only to tell your project windows apart. The plugin reads no files, and OpenIDEA has no smaller permission for this.

No network, telemetry or account. Uninstalling the plugin deletes its data.

[Buy me a coffee](https://buymeacoffee.com/d2a8k3u)
