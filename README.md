# Herald

A Discord bot with almost no features of its own. You (the **monarch**) mention it with a plain-English decree, Claude writes discord.js code for it, and Herald runs that code live.

```
@herald make a role called monarch, make it black, and give it to me
@herald rename everyone in the server to peasant
@herald kick Z from the server
@herald delete the next 10 messages from Colden
@herald summarize the last 3 hours of messages
@herald react to all of Z's future messages with a bell
@herald count how often Z says "bro" and tell me when I ask
```

## How it works

- **One-shot decrees** (`run_code`): Claude writes a snippet, Herald runs it and shows Claude the result or error, and Claude retries until it's done. Up to 8 rounds per decree.
- **Ongoing decrees** (`create_task`): anything that reacts to future events or happens later becomes a *task*. A task is a setup script stored in SQLite and run again on every boot. It registers listeners and timers through `task.on`, `task.every` and `task.at`, and keeps its progress in `task.state`. Tasks therefore **survive restarts**: a "delete the next 10" task that has already deleted 4 deletes exactly 6 more after a restart.
- **Memory**: generated code gets `ctx.db` (SQLite) and `ctx.kv`, so decrees can build on each other (tallies, quotes, scores). Its own tables use the `x_` prefix.
- Generated code also gets helpers: `ctx.findMember`, `ctx.ai` (a tool-less Claude call for heckles and summaries) and `ctx.fetchMessages`. The full list is in the system prompt in `src/agent.ts`.
- **Quiet by design**: Herald never chats in the channel about its work. Your decree gets ⏳ while it runs, then ✅ on success or ❌ on failure, and failures are explained to you **by DM**. Anything a decree is *meant* to say in the channel (a summary, an answer, a heckle) is posted by the generated code itself.

| File | Role |
|---|---|
| `src/index.ts` | Discord client, monarch gate, boot-time task restore |
| `src/agent.ts` | System prompt, tools, Claude tool-runner loop |
| `src/tasks.ts` | Persistent task runtime |
| `src/sandbox.ts` | Runs generated code and captures its output and errors |
| `src/ctx.ts` | The `ctx` object handed to generated code |
| `src/db.ts` | SQLite schema, migrations, store |
| `src/builtins.ts` | Commands that skip the AI |

## Talking to Herald by DM

DM Herald and skip the @: every message you send there is a decree or a built-in command (`history`, `help`, ...). It acts on your server, reacts ✅ or ❌ in the DM, and replies there only when something fails. Anything a decree is meant to say (an answer or a summary) comes back in the DM. Only the monarch's DMs are read.

DM decrees act on `HERALD_GUILD_ID` if set. Otherwise they act on the only server Herald is in, or on the server of your most recent in-server decree.

## Built-in commands (no AI; in a server they're answered by DM with a 📬 reaction)

- `help` (also `commands` or `?`; a bare `@herald` works too)
- `tasks`: list active tasks
- `stop <task id>` / `stop all`
- `code [#]`: show the code a decree ran (default: the latest)
- `history`: the last 10 decrees

In a server, prefix them with `@herald`; in a DM, type them as-is.

## Setup

1. **Discord developer portal** (https://discord.com/developers/applications):
   - Create an application, then add a Bot.
   - Under *Bot*, turn on the **Server Members Intent** and **Message Content Intent**.
   - Under *OAuth2 → URL Generator*, pick the `bot` scope and the `Administrator` permission, then open the URL to invite Herald.
   - In *Server Settings → Roles*, **drag Herald's role to the top**. Herald can't rename, kick or recolor anyone whose role is above its own.
2. **Anthropic credentials**: `ant auth login` (or set `ANTHROPIC_API_KEY` in `.env`).
3. **Configure and run:**
   ```sh
   cp .env.example .env   # if .env doesn't exist yet; fill in DISCORD_TOKEN and MONARCH_ID (Developer Mode → right-click yourself → Copy User ID)
   bun install
   bun start
   ```
   Herald loads `herald/.env` at startup whichever directory you start it from (`src/env.ts`). Variables already set in your shell take priority, and blank values count as unset.

Optional settings in `.env`:

| Variable | Default | Purpose |
|---|---|---|
| `HERALD_MODEL` | `claude-opus-5-5` | Model used for decrees and `ctx.ai` |
| `HERALD_EFFORT` | `medium` | Use `high` for smarter, slower decrees |
| `HERALD_GUILD_ID` | *(auto)* | Server that DM decrees act on; only needed if Herald is in more than one |
| `HERALD_DB` | `herald.db` | SQLite file path (relative paths resolve from the project root) |
| `HERALD_SAFE_MODE` | `0` | Set to `1` to boot without restoring tasks |

Herald only makes outbound connections, so it needs no open port. Allow DMs from server members (or from Herald) so failure reports reach you; they're also kept in `@herald history`.

## Development

```sh
bun test            # sandbox, db, tasks, built-ins
bun run typecheck
```

## Risks you accept by running this

- Generated code runs **inside the bot process with full bot permissions and raw database access**. Only the monarch can issue decrees, and that check is the only protection. `process`, `Bun` and `require` are hidden from generated code to prevent accidents, but that is not a sandbox.
- Decrees run immediately, with no confirmation. "Rename everyone" really renames everyone.
- Prompt injection: when Herald reads other people's messages (for example to summarize them), their text could try to steer it. The system prompt treats that text as data, and `ctx.ai` has no tools, but stay alert.
- A task that hangs the process at boot hangs every restart. Start with `HERALD_SAFE_MODE=1`, then `@herald stop <id>`.
