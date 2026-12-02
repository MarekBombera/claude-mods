<h1 align="center">progress</h1>

<p align="center">
  <strong>See what Claude Code is doing.</strong><br>
  A band above the prompt with the current task, and a side panel with two tabs: Agents and Context.
</p>

<p align="center">
  <img src="media/agents.png" alt="The progress panel in VS Code on the Agents tab during /progress-demo: tab buttons with their counts, the Launch kit header with 2 running, 1 done and 1 failed and a segmented task bar, two running subagents as pixel crabs with live activity and a todo bar, an interrupted and a finished agent, and an Up next item" width="420">
</p>

## Contents

- [Why](#why)
- [Quick start](#quick-start)
- [The band](#the-band)
- [Agents](#agents)
- [Context](#context)
- [Commands](#commands)
- [Cost estimates](#cost-estimates)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## Why

In a long session it is hard to tell what Claude is on, which subagents are still running, how full the context window is, and which of its questions you never answered. This plugin keeps all four in view.

- **Current task.** The step Claude is on, and how many are done, above the prompt.
- **Agents.** Every subagent with its live activity, result, time, model, tokens and estimated cost.
- **Context.** How full the window is, what fills it, and how far it is to auto-compact.
- **Local.** No network calls of its own and no extra model calls. It adds nothing to Claude's requests.

## Quick start

1. **Add the marketplace and install** from inside Claude Code:

   ```text
   /plugin marketplace add MarekBombera/claude-mods
   /plugin install progress@claude-mods
   ```

   Or from a shell: `claude plugin marketplace add MarekBombera/claude-mods`, then `claude plugin install progress@claude-mods`.

2. **Start a new session**, or run `/reload-plugins`. In a wide window the panel opens on its own; in a narrow terminal run `/agents-panel`.
3. **Preview it.** In a fresh session, run `/progress-demo`. It fills the band and the Agents tab with fake data (Context always shows real data). The fake agents and todos stay until `/clear`.

**Requirements.** A Claude Code build with plugin hooks modules ("mods"). That API is early access and may change between releases. Last tested on Claude Code 2.1.334.

<details>
<summary><strong>Load from a local folder (development)</strong></summary>

Clone the repo, then point Claude Code at the plugin folder. For one session:

```bash
git clone https://github.com/MarekBombera/claude-mods.git
claude --plugin-dir /path/to/claude-mods/progress
```

For every session, add it to `env` in your Claude Code settings (`~/.claude/settings.json`). `CLAUDE_CODE_PLUGIN_DIRS` takes a list of plugin folders, separated by `:` (`;` on Windows):

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/claude-mods/progress"
  }
}
```

</details>

## The band

<p align="center">
  <img src="media/band.png" alt="The band above the prompt in VS Code: a crab, Building the landing page with a segmented progress bar, 2/5, a 2 running button and a close button" width="700">
</p>

The band shows while the main todo list has open items, or while a subagent runs.

- **What is being done now** leads: the active todo in its "-ing" form, or `Next: …` when none is active.
- **A progress bar** and `done/total`: one segment per todo up to 14, then one proportional bar. The terminal draws a text bar.
- **Buttons:** the agents button (`2 running`) opens the panel, `✕` hides the band until the todo list changes.
- **Follows** `TodoWrite` and the newer `TaskCreate` / `TaskUpdate` tools.

The band draws in the terminal, the desktop and mobile apps, and the VS Code extension.

## Agents

<p align="center">
  <img src="media/agent-detail.png" alt="An agent's detail view: its avatar and status, cost, steps, tokens and context, the result with Copy result, the files it changed, its task, its tool calls with one failure, and its token split" width="420">
</p>

- **One row per subagent.** Running agents first, then finished ones: a failure first, then the newest. Three show, then "Show N more".
- **Each row:** an avatar, the name, a status mark and the elapsed time, what it is doing now (`Editing app/page.tsx`, `Running pnpm test`), its own todo progress, then effort, model and estimated cost. A warning shows past 70% context.
- **Finished rows** show the first line of the answer, or why the agent stopped: Interrupted, Refused, Error, or Ended unobserved.
- **The header** has the session title, a running / done / failed / lost count, the task bar, the session's estimated cost and how long agents have run.
- **Up next** lists the pending todos no agent has taken yet, three at first. A todo written as `Review the kit (after 1, 2) [high]` shows what it waits on (todo positions) and its effort (`low`, `medium`, `high`, `xhigh` or `max`). Claude writes todos this way only if you ask it to, for example in `CLAUDE.md`.

**Detail view.** Click an agent's name (in the terminal, press its number) for its numbers (cost, steps, tokens, context), what it is doing now, its result (with Show full result and Copy result), its todos, its latest tool calls with times and failures (8, then "Show all"), the files it changed (with Copy paths), the task it was given, and a token split: input, output, cache read, cache write.

**Avatars.** Pick a skin with `/agents-skin` or the Avatars picker at the bottom: `crab`, `bot` or `ghost`. Each agent gets its own face from its id, and neighbours get different colours. Its prop follows its role (developer, designer, researcher, reviewer), guessed from the agent's type and name. Its look follows the effort level, and its mood its state: working, done, failed, or asleep when it ended unobserved. The animation stops when your system asks for reduced motion. The terminal shows no avatars.

<p align="center">
  <img src="media/skin-bot.png" alt="The same panel with the bot skin" width="340">
  <img src="media/skin-ghost.png" alt="The panel with the ghost skin, after the demo agents finished" width="340">
</p>

## Context

<p align="center">
  <img src="media/context.png" alt="The Context tab: 8% of a 1M window, a stacked bar by category, the auto-compact distance, what is in the window with each category's share, room left, tools loaded on demand, and the session cost estimate" width="420">
</p>

- **How full:** a percentage, `230k of 1M`, and the model.
- **What fills it:** a stacked bar by category (messages, system prompt, tools, MCP tools, memory files, skills, custom agents), with the auto-compact buffer at the end.
- **Auto-compact distance:** `Auto-compact in 570k · at 800k`. It turns amber at 65% of the threshold and red at 85%.
- **Expand a category** for one line on what it is and what fills it: messages by kind and by tool, MCP tools by server, memory files by path, skills, system prompt sections. The 8 heaviest lines show, the rest are summed.
- **Room left** (free space and the buffer) and **Loaded on demand** (deferred tools, outside the window until first used) have their own sections.
- **Session:** the cost estimate Claude Code reports, and your rate limits (5-hour, weekly, spend) with when they reset.

It updates after each turn of the main conversation. The numbers are estimates, counted the way `/context` counts them, and cost no extra requests.

## Commands

| Command               | What it does                                                         |
| --------------------- | -------------------------------------------------------------------- |
| `/agents-panel`       | Open the panel on the Agents tab                                     |
| `/context-panel`      | Open the panel on the Context tab and measure now                    |
| `/agents-skin <name>` | Set the avatars to `crab`, `bot` or `ghost`. With no name, list them |
| `/progress-demo`      | Preview the band and the Agents tab with fake data                   |

<details>
<summary><strong>Terminal keys</strong></summary>

- Band: `a` opens the panel.
- Panel: `a`, `c` switch to Agents and Context. On the Agents tab, `1`-`9` open the agent in that row, and `b` goes back.

</details>

## Cost estimates

The costs in the Agents tab are estimates. The plugin multiplies each model call's token counts by a price table near the top of [`hooks/register.tsx`](./hooks/register.tsx) (`PRICING`, US dollars per million tokens). It holds list prices as of 2026-10, with cache writes at 1.25× input (the 5-minute cache). A model no row matches is priced like Sonnet. To change it, edit a clone loaded with `--plugin-dir`: an update overwrites a marketplace install.

On a subscription plan these are list-price equivalents, not your bill. The session cost on the Context tab comes from Claude Code itself, so the two can differ.

## Limits

- **Early access API.** Plugin hooks modules may change between Claude Code releases, and an update can break the plugin.
- **Narrow terminals.** The panel opens on its own only in a wide terminal (144 columns). Narrower, open it with `/agents-panel`.
- **Estimates.** Costs come from a fixed price table; long-context price tiers are not modelled. An agent's context percentage assumes a 1M window, or 200k for older models.
- **Todo matching.** An agent is matched to the todo it works on by shared words. Two todos worded alike can swap.
- **30 agent rows.** Past that the oldest finished rows go. Their tokens still count in the totals.
- **Restarts.** An agent that was running when Claude Code restarted or the plugin reloaded shows as Ended unobserved.
- **The demo replaces the Agents tab.** `/progress-demo` swaps the current todos, agent rows and session totals for fake ones until `/clear`.
- **Context categories** are told apart by the labels `/context` uses. A renamed label still shows, in grey, without details.

## Troubleshooting

Nothing shows? Mods do not load when hooks are disabled (`disableAllHooks`), in safe or bare mode, in an untrusted workspace, or where an organization policy blocks them.

## Contributing

The code is in [`hooks/`](./hooks): `register.tsx` (hooks, the band and the Agents tab), `context-*.ts(x)` (the Context tab) and `sprites.ts` (the avatars). From the repo root:

```bash
claude plugin validate progress   # check the manifest and the hooks module
claude plugin test progress       # run the *.test.tsx files; needs nothing else
```

`progress/tsconfig.json` extends `.claude-plugin/types/tsconfig.json`, which is not in git. Claude Code writes it, with the API's types, the first time it loads the plugin from a local folder (`claude --plugin-dir ./progress`). Until then your editor reports a missing `extends`.

Issues and pull requests are welcome.

## License

[MIT](../LICENSE)
