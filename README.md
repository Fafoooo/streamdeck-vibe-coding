# streamdeck-vibe-coding

Elgato Stream Deck plugins for working with AI coding agents. Plain Node modules: no dependencies, no build step. macOS only.

| Plugin | What it does |
|---|---|
| [`weekly-usage`](weekly-usage/) | **Weekly usage:** one key with the weekly usage of Claude (top) and Codex (below)<br>**Sessions:** one key with the state of all running sessions; answers their questions from the deck<br>**Team:** all open sessions, each with its own creature; sends ready-made texts into any of them<br>**Neue Session:** starts Claude Code in one of your recent projects<br>**Aufnahme:** records a conversation with Vowen; meanwhile the lower row is Pause, Stopp and the running time<br>**Prompts:** pastes a ready-made prompt where your cursor is, in any app |

![Top: the Sessions key: a question, a login, finished, working and at rest. Below: the answer page for a question and for a multiple choice](weekly-usage/sessions.png)

![The Team key, its list of sessions and the texts for one of them](weekly-usage/team.png)

![The key Neue Session, its list of projects and a project that is starting](weekly-usage/start.png)

![The key Aufnahme on your own deck, and the deck during a recording and while it is paused](weekly-usage/record.png)

![The key Prompts, its first page and a prompt that has been pasted](weekly-usage/prompts.png)

> [!NOTE]
> **This is vibe-coded.** AI coding agents wrote the code from my descriptions. It is made for my own desk and used on one setup: a Mac with a Stream Deck Mini. Questions from Codex and the states for a login or an error are so far only tested with sample data. The Sessions and Team keys type into your agents, approvals and “push and merge” included, so have a look at the code before you rely on it.

## The setup

| You need | For | Notes |
|---|---|---|
| Mac with macOS 13 or later | everything | |
| Stream Deck with app 7.1 or later | everything | the pages for answers, sessions, projects, recordings and prompts need a Stream Deck Mini (6 keys); the keys themselves should work on other models too |
| Node.js 20.5.1 or later | installing | only for Elgato's CLI, the plugin itself runs on the Node.js of the Stream Deck app |
| [Herdr](https://herdr.dev) with its commands `hc` and `herdr-app` | Sessions, Team and Neue Session key | the terminal your agents run in, see below |
| [Claude Code](https://code.claude.com) and/or [Codex CLI](https://github.com/openai/codex) | all keys but Aufnahme and Prompts | signed in; one of the two is enough |
| [Vowen](https://vowen.ai) with its command `vowen` | Aufnahme key | takes the notes of your conversations |
| [claude-hud](https://github.com/jarrodwatts/claude-hud) | Claude's bar on the usage key | status line plugin for Claude Code; install it as its README says, then see [Weekly usage](#weekly-usage) |

`hc`, `herdr-app`, `vowen` and `codex` must be in `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`, because the Stream Deck app does not know the `PATH` of your shell. With a Node version manager, link `codex` into one of them.

### The terminal

The Sessions and Team keys only see agents that run in Herdr. Herdr is a terminal app whose sessions live in a small background server (`herdr-core`), so other programs can list them, read their screen and press keys in them. Agents in Terminal, iTerm or an editor do not show up.

1. Install the [Herdr app](https://herdr.dev). Its installer also puts `hc` and `herdr-app` into `~/.local/bin`.
2. Open a terminal in Herdr and start `claude` or `codex` there as usual, or run `hc run --bg claude` in any other terminal.
3. `hc ls` lists the session. If it does, the deck sees it too.

## How it works

```text
Claude Code / Codex ── run in ──> Herdr (herdr-core)
                                     │  hc connect: list, read the screen, press keys
                                     │  hc send, hc interrupt: texts and “Stopp” of the Team key
                                     │  herdr-app: a new session in a project
                                     v
claude-hud ── usage.json ──────> plugin (Node.js) <── codex app-server: weekly limit
                                     ^ │
Vowen <── vowen: start, pause, stop ─┘ │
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

The colors are the same as in the list of the Team key. The most urgent state wins:

1. **Red:** a session needs you. With the squinting eyes it asks something: press to open the answer page. With the tear it needs a login or stopped with an error, which the deck cannot solve: press to open Herdr.
2. **Green with `✓`:** this many sessions have finished since you last looked.
3. **Yellow:** sessions work, nobody needs you.
4. **Gray:** all sessions rest.

In the last three states a press opens Herdr.

The answer page has up to four answers and the question, which fills the rest of the lower row. The bar below it says what a press does: “Herdr ↗” opens Herdr, “Senden ↵” submits a multiple choice, “Zurück” goes back. After an answer the next waiting question follows, and the page closes once nobody asks any more. Answers that need typing are left out; further answers of a longer menu are only in Herdr (“mehr in Herdr”).

The page is made for the Stream Deck Mini. The Stream Deck app asks once whether it may install it. On other devices the key shows the state and opens Herdr.

## Team

Shows how many sessions are open. Press it for the list (Stream Deck Mini only; on other devices the key opens Herdr).

- **List:** one key per session, in the colors of Herdr, except that finished is green. The creature stays with its session, and no page shows the same one twice. The list always shows the current state and stays sorted while it is open:
  1. **Red:** needs you, for a question, a login or after an error.
  2. **Green with `✓`:** has finished since you last looked.
  3. **Yellow:** works.
  4. **Gray:** rests.
- **Up to five sessions** fit on one page. With more there are three per page, and the lower row turns the page (left on the first page leads to the last one). The squares below the arrows show which page you are on. “Zurück” is always the lower right key.
- **Press a session** to get your texts, one key each. A text is typed into the session and submitted; if the session still works, it reads it when it can. After that the first page of the list comes back, with whoever needs you next in front.
- **A session that asks** opens its answer page instead, one that needs a login opens Herdr.
- **“Stopp”** is always the last key and interrupts the session, like Esc.

“nicht gesendet” means that Herdr did not confirm the text, for example because the session has just asked something, or because there is an unfinished draft in its prompt.

### Your own texts

Click the Team key in the Stream Deck app. The field below has one key per line:

```text
Weiter | mach weiter, wo du aufgehört hast
! Push & Merge | push es und merge es nach main
```

Left of the `|` is what the key shows, right of it what the session gets. A `!` in front asks for a second press within three seconds. Changes count from the next press on the Team key. Clear the field to get the default texts back; they show up in it when the key next appears on the deck.

## Neue Session

Starts Claude Code in one of your projects (Stream Deck Mini only; on other devices the key opens Herdr).

- **List:** the projects you last used Claude Code in, up to twelve, the newest first. They come from the transcripts in `~/.claude/projects`, of which the plugin only reads the folder. A subfolder or a worktree counts for its repository. Hidden folders and those outside of your home folder are left out.
- **Pages** work as in the Team list: up to five projects fit on one, with more the lower row turns the page. “Zurück” leads back to your keys.
- **Press a project** to start `claude` there. If Herdr has a space with the name of the project, the session gets a new tab in it, otherwise a new space. Then Herdr comes to the front. If it has no window yet, the plugin opens it first.

“nicht gestartet” means that Herdr did not confirm the start. The plugin does not try again by itself, so that you never get two sessions; look into Herdr before you press again.

## Aufnahme

Records a conversation as a meeting note in [Vowen](https://vowen.ai).

- **Press** to start the note. If Vowen does not run, it is started first.
- **While it records**, a Stream Deck Mini shows Pause (then “Weiter”), “Stopp” and the running time in its lower row. “Stopp” needs a second press within three seconds, so that you do not end a conversation by accident.
- **The upper row stays** as it is, if keys of this plugin are there: you can answer a question or start a session during the recording and come back to it. Keys of other plugins are empty meanwhile, because a plugin can only change its own keys.
- **“Zurück”** leads to your own keys. The recording goes on, the key stays red (gray while paused) with the running time and opens the page again.
- A recording that you start, pause or end in Vowen shows up on the deck too.

On other devices the key starts a recording and shows its time; a press during the recording opens Vowen.

The plugin asks Vowen only whether it records and since when. It does not read your notes.

## Prompts

Pastes a ready-made prompt into the app in front, like Cmd+V (Stream Deck Mini only; on other devices the key shows a warning sign).

- **Press a prompt** and its text appears where your cursor is: in Claude Code, Codex, a browser, any text field. It is not submitted, so you can add something and press Enter yourself. Then your own keys come back.
- **Pages** work as in the Team list: up to five prompts fit on one, with more the lower row turns the page.
- **Your clipboard** is back a second later. A clipboard manager may still list the prompt.
- **Your own prompts:** click the key in the Stream Deck app and edit the field, one key per line as in [Your own texts](#your-own-texts). A `!` in front has no effect here.

macOS only lets apps press keys that you have allowed to. If the key shows “nicht eingefügt”, turn on “Elgato Stream Deck” in System Settings → Privacy & Security → Accessibility. The key presses the V of QWERTY, QWERTZ and AZERTY keyboards; with Dvorak it hits another shortcut.

## Development

One folder per plugin, with the `<uuid>.sdPlugin` folder and its test inside.

```sh
node --test weekly-usage/*.test.mjs
npx @elgato/cli validate weekly-usage/com.fafoooo.weekly-usage.sdPlugin
npx @elgato/cli pack weekly-usage/com.fafoooo.weekly-usage.sdPlugin   # installable .streamDeckPlugin file
```

Not affiliated with Elgato, Anthropic, OpenAI or Herdr.
