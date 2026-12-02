# claude-mods

Plugins for [Claude Code](https://claude.com/claude-code) that change its interface: bands above the prompt and panes beside the chat that show what Claude is doing. They are Claude Code plugins that draw their own UI ("mods"), and this repo is a plugin marketplace you can add in one command.

## Install

Inside Claude Code:

```text
/plugin marketplace add MarekBombera/claude-mods
/plugin install progress@claude-mods
```

Or from a shell:

```bash
claude plugin marketplace add MarekBombera/claude-mods
claude plugin install progress@claude-mods
```

Then start a new session, or run `/reload-plugins`. The plugins need a Claude Code build with plugin hooks modules, an early-access API that may change between releases.

## Plugins

### [progress](./progress/README.md)

A band above the prompt with the current task, and a panel with three tabs: Agents, Context, and Waiting for your answers. Each running subagent gets its own crab, bot or ghost avatar.

<a href="./progress/README.md"><img src="./progress/media/agents.png" alt="The progress panel's Agents tab: crab avatars for each subagent, with model, status, and token use" width="360"></a>

## License

[MIT](./LICENSE)
