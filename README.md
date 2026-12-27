# streamdeck-vibe-coding

Elgato Stream Deck plugins for working with AI coding agents. Plain Node modules: no dependencies, no build step. macOS only.

| Plugin | What it does |
|---|---|
| [`weekly-usage`](weekly-usage/) | One key with the weekly usage of Claude (top) and Codex (below) |

## Install

Needs Stream Deck 7.1 or later and Node.js 20.5.1 or later for Elgato's CLI.

```sh
git clone https://github.com/Fafoooo/streamdeck-vibe-coding.git
cd streamdeck-vibe-coding
npx @elgato/cli link weekly-usage/com.fafoooo.weekly-usage.sdPlugin
```

`link` puts a symlink into the Stream Deck plugin folder, so keep the clone. Quit and reopen the Stream Deck app, then drag the action from the list on the right onto a key.

## weekly-usage

![The key in four states: normal, warning, limit reached, old or missing value](weekly-usage/preview.png)

- The bar is green, yellow from 70 % and red from 90 %.
- Grey: the value is older than 30 minutes. Dash: no value yet, or the week it belongs to has ended.
- Press the key to refresh.

The plugin reads no login token and needs no API key.

**Claude** comes from the status line of [claude-hud](https://github.com/jarrodwatts/claude-hud), which can write the usage to a file. Set this in `~/.claude/plugins/claude-hud/config.json`:

```json
{
  "display": {
    "externalUsageWritePath": "~/.claude/plugins/claude-hud/usage.json"
  }
}
```

The file is only updated while a Claude Code session is open. After you switch to another Claude account, restart the Stream Deck app: within a week the key keeps the highest value it has seen.

**Codex** comes from `codex app-server`, asked every five minutes. The Codex CLI must be signed in and installed in `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`; with a Node version manager, link `codex` into one of them.

## Development

One folder per plugin, with the `<uuid>.sdPlugin` folder and its test inside.

```sh
node --test weekly-usage/usage.test.mjs
npx @elgato/cli validate weekly-usage/com.fafoooo.weekly-usage.sdPlugin
npx @elgato/cli pack weekly-usage/com.fafoooo.weekly-usage.sdPlugin   # installable .streamDeckPlugin file
```

Not affiliated with Elgato, Anthropic or OpenAI.
