# streamdeck-vibe-coding

Elgato Stream Deck plugins for working with AI coding agents. Plain Node modules: no dependencies, no build step. macOS only.

| Plugin | What it does |
|---|---|
| [`weekly-usage`](weekly-usage/) | **Weekly usage:** one key with the weekly usage of Claude (top) and Codex (below)<br>**Sessions:** one key with the state of all running sessions; answers their questions from the deck |

![Top: the Sessions key in its three states. Below: the answer page for a question and for a multiple choice](weekly-usage/sessions.png)

> [!NOTE]
> **This is vibe-coded.** AI coding agents wrote the code from my descriptions. It is made for my own desk and used on one setup: a Mac with a Stream Deck Mini. Questions from Codex and the red state are so far only tested with sample data. The Sessions key types answers into your agents, approvals included, so have a look at the code before you rely on it.

## The setup

| You need | For | Notes |
|---|---|---|
| Mac with macOS 13 or later | everything | |
| Stream Deck with app 7.1 or later | everything | the answer page needs a Stream Deck Mini (6 keys); the two keys should work on other models too |
| Node.js 20.5.1 or later | installing | only for Elgato's CLI, the plugin itself runs on the Node.js of the Stream Deck app |
| [Herdr](https://herdr.dev) with its `hc` command | Sessions key | the terminal your agents run in, see below |
| [Claude Code](https://code.claude.com) and/or [Codex CLI](https://github.com/openai/codex) | both keys | signed in; one of the two is enough |
| [claude-hud](https://github.com/jarrodwatts/claude-hud) | Claude's bar on the usage key | status line plugin for Claude Code; install it as its README says, then see [Weekly usage](#weekly-usage) |

`hc` and `codex` must be in `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`, because the Stream Deck app does not know the `PATH` of your shell. With a Node version manager, link `codex` into one of them.

### The terminal

The Sessions key only sees agents that run in Herdr. Herdr is a terminal app whose sessions live in a small background server (`herdr-core`), so other programs can list them, read their screen and press keys in them. Agents in Terminal, iTerm or an editor do not show up.

1. Install the [Herdr app](https://herdr.dev). Its installer also puts `hc` into `~/.local/bin`.
2. Open a terminal in Herdr and start `claude` or `codex` there as usual, or run `hc run --bg claude` in any other terminal.
3. `hc ls` lists the session. If it does, the deck sees it too.

## How it works

```text
Claude Code / Codex ── run in ──> Herdr (herdr-core)
                                     │  hc connect: list, read the screen, press keys
                                     v
claude-hud ── usage.json ──────> plugin (Node.js) <── codex app-server: weekly limit
                                     │  local WebSocket
                                     v
                              Stream Deck app ──> keys
```

- **State:** the plugin asks Herdr once a second for all sessions and draws the key from their state.
- **Question:** if a session waits, the plugin reads its screen, finds the menu in it and puts the answers on the keys.
- **Answer:** a press reads the screen again and types the answer only if the session still asks the same thing. So a late press does not answer the next question (only the few milliseconds between that check and the key press are not covered).

The plugin reads no login token, needs no API key and opens no connection to the internet itself. `codex app-server` asks OpenAI for your limit, with the login of the Codex CLI.

## Install

```sh
git clone https://github.com/Fafoooo/streamdeck-vibe-coding.git
cd streamdeck-vibe-coding
npx @elgato/cli link weekly-usage/com.fafoooo.weekly-usage.sdPlugin
```

`link` puts a symlink into the Stream Deck plugin folder, so keep the clone. Quit and reopen the Stream Deck app, then drag an action from the “Vibe Coding” category on the right onto a key.

## Weekly usage

![The key in four states: normal, warning, limit reached, old or missing value](weekly-usage/preview.png)

- The bar is green, yellow from 70 % and red from 90 %.
- Grey: the value is older than 30 minutes. Dash: no value yet, or the week it belongs to has ended.
- Press the key to refresh.

**Claude** comes from the status line of [claude-hud](https://github.com/jarrodwatts/claude-hud), which can write the usage to a file. Set this in `~/.claude/plugins/claude-hud/config.json`:

```json
{
  "display": {
    "externalUsageWritePath": "~/.claude/plugins/claude-hud/usage.json"
  }
}
```

The file is only updated while a Claude Code session is open. After you switch to another Claude account, restart the Stream Deck app: within a week the key keeps the highest value it has seen.

**Codex** comes from `codex app-server`, asked every five minutes.

## Sessions

Shows every Claude Code and Codex session that runs in Herdr (the texts on the keys are in German).

- **Green:** nobody needs you. Shows how many sessions work, and with `✓` how many have finished since you last looked. Press to open Herdr.
- **Orange:** a session asks something. Shows its project. Press to open the answer page.
- **Red:** a session needs a login or stopped with an error. The deck cannot solve that: press to open Herdr.

The answer page has up to four answers and the question, which fills the rest of the lower row. The bar below it says what a press does: “Herdr ↗” opens Herdr, “Senden ↵” submits a multiple choice, “Zurück” goes back. After an answer the next waiting question follows, and the page closes once nobody asks any more. Answers that need typing are left out; further answers of a longer menu are only in Herdr (“mehr in Herdr”).

The page is made for the Stream Deck Mini. The Stream Deck app asks once whether it may install it. On other devices the key shows the state and opens Herdr.

## Development

One folder per plugin, with the `<uuid>.sdPlugin` folder and its test inside.

```sh
node --test weekly-usage/*.test.mjs
npx @elgato/cli validate weekly-usage/com.fafoooo.weekly-usage.sdPlugin
npx @elgato/cli pack weekly-usage/com.fafoooo.weekly-usage.sdPlugin   # installable .streamDeckPlugin file
```

Not affiliated with Elgato, Anthropic, OpenAI or Herdr.
