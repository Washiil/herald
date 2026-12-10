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
@herald make this the server icon          (with an image attached)
@herald add Colden to the court
```

## How it works

- **One-shot decrees** (`run_code`): Claude writes a snippet, Herald runs it and shows Claude the result or error, and Claude retries until it's done. Up to 8 rounds per decree. Claude ends every decree by calling `report` to say how it went: **done**, **failed**, or **declined** (refused by rule), with a note. That call ends the decree, so Herald never has to guess the outcome from Claude's words; if Claude stops without reporting, it's reminded once.
- **Ongoing decrees** (`create_task`): anything that reacts to future events or happens later becomes a *task*. A task is a setup script stored in SQLite and run again on every boot. It registers listeners and timers through `task.on`, `task.every` and `task.at`, and keeps its progress in `task.state`. Tasks therefore **survive restarts**: a "delete the next 10" task that has already deleted 4 deletes exactly 6 more after a restart. Each task belongs to the server it was created for and only sees that server's events (plus DMs). A running task can also be **changed in place** ("also ring for Colden", "stop after 5 more"): Claude swaps its code but keeps its id and progress, and if the new code fails to start, the old code keeps running.
- **Tasks that build on each other**: `task.emit("pet.died", { owner })` tells the server's other tasks something happened, and any of them hears it with `task.on("task:pet.died", (payload, event) => …)`: once, each with its own copy of the payload, running as its own owner, never the sender. Events aren't stored, a task never hears its own, and tasks setting each other off stop after 3 events in a row, even when they answer through a timer set in a handler. They go through Herald's own bus, not the Discord client, so code can't fake one with `ctx.client.emit`. A task can also let others read some of its state: `task.expose("hunger", "name")` in its setup, and anyone's code in the server reads a copy with `ctx.tasks.peek(id)`, as it was saved after the task's latest run (none of the task's code runs to read it). A task can also hear what Herald posts: `task.on("messageCreate", fn, { herald: true })` hears the messages decrees, other tasks and Herald's personas post, never its own task's, one hop along the poster's chain (Herald notes which code made each post as it's sent, and if Discord tells of the message first, that listener waits briefly to learn whose it is; members' messages are never held). A post Herald can't trace to the code that made it isn't heard at all, so nothing untraced can set a task off forever: its system messages (pins, thread notices), its DMs, its posts from before a restart, a webhook post made through raw REST without `wait=true` (personas always wait), and one Discord took over 2 seconds to answer. Claude sees which task events each active task hears and emits and which state keys it exposes, so a new task can build on an old one rather than change it.
- **Tasks that issue decrees**: a task's handler or timer can hand Herald a decree, `await ctx.decree(text, { as, message })`, and hear how it ended (`{ status, note, commandId }`): the same Claude run, tools and powers as a typed decree, recorded and charged to whoever it runs as, so "let the court ask you things by starting a message with 'herald,'" is a short task. It runs as someone in the court right now: the monarch's task may name anyone in it, a courtier's task only its owner, and a stranger never. With `message`, Herald reacts on that message (⏳, then ✅, ❌ or 🚫) and the decree's `ctx.message` is it, found by Herald from its id, never taken from the code. Nobody is DMed about a task's decree; the task gets the note and decides what to say. Only a handler or timer may issue one, while it runs (not its setup, nor a timer or promise it leaves behind), and each task one at a time. Decrees can't set off decrees, by any route: Herald marks the chain of everything a task's decree sets off (its code, the events, statuses and posts it causes, the tasks those set off, the tasks it makes or changes and everything they ever do), and no `ctx.decree` along it works, whatever task calls it. A task built to read stored data (kv, `task.state`, tables) and issue decrees on its own timer isn't a chain Herald can see, though: each such decree is that task's own, one at a time. What a decree posts counts as its task's, so that task never hears it. The decrees list and a task's page show which task issued what.
- **Statuses**: code puts named statuses on members, `ctx.status.set(member, "infected", { for: 600_000 })`, for a while or until cleared, and reads them back (`has`, `list`, `who`). A status does nothing itself: tasks give it meaning, hearing each one begin and end as `herald:status.start` and `herald:status.end` (cleared or expired), so an "infected" tag game, a jester's gag or a cooldown takes a few lines. Statuses belong to a server, survive restarts (one that ran out while Herald was down ends once tasks are back), and anyone's code, a courtier's too, may set or clear anyone's. The task whose code set or cleared one doesn't hear it; tasks setting statuses at each other stop at the hop limit. `status` shows yours, or someone's, and the panel shows a person's.
- **Memory**: generated code gets `ctx.db` (SQLite) and `ctx.kv`, so decrees can build on each other (tallies, quotes, scores). Its own tables use the `x_` prefix.
- Generated code also gets helpers: `ctx.findMember`, `ctx.allMembers` (every member, reusing a recent full fetch so Discord doesn't rate-limit it), `ctx.ai` (a tool-less Claude call for heckles and summaries), `ctx.fetchMessages` and `ctx.persona`. The full list is in the system prompt in `src/agent/prompt.ts`.
- **Buttons, select menus and polls**: "rock paper scissors with buttons" or "vote on the verdict for 5 minutes" work, for courtiers too. Buttons that must keep working past a restart live in a task, which answers clicks through `task.on("interactionCreate")` (collectors don't survive a restart). Polls run their full time on Discord or end early; their votes reach tasks as `messagePollVoteAdd` and `messagePollVoteRemove`, held to blocked channels and the task's server like any event.
- **Personas**: "make Viv the dog say hi" posts as Viv, under her own name and avatar, through `ctx.persona({ name, avatar })`. Herald keeps one webhook per channel for all its personas (reusing it across restarts), and a thread posts through its channel's. Discord marks these posts as an app's, as it does any webhook's; any name and avatar goes, there's no guard against looking like someone. Tasks don't see persona posts, as they don't see Herald's own, unless a `messageCreate` listener asks with `{ herald: true }`; even then a task never hears its own posts, so a character never answers itself, and characters answering each other stop at the hop limit. In a DM, where there are no webhooks, or a channel where Herald lacks Manage Webhooks, the post is a message from Herald headed with the name. Courtiers' decrees and tasks may use personas too, but can't read any webhook (its address would let code post past Herald's checks); Herald finds or makes its own as itself.
- **Attachments**: images, PDFs and small text files on a decree, or on the message it replies to, are shown to Claude, and every attachment's URL is passed to the code, so "make this the server icon" works.
- **Follow-ups**: reply to a decree to build on it: "actually make it red", "do the same for Colden", "undo that", "try again". Herald shows Claude the earlier decree, how it ended, the tasks it left running and the code it ran. A reply to something Herald posted for a decree (a summary, an answer) or to the DM saying why one failed or was declined counts too. Courtiers see the code only of their own decrees.
- **The court**: the monarch can appoint courtiers (`add Z to the court`), stored by user ID. Courtiers can give decrees, but only mild ones, and the bot itself enforces this, not just the instructions to Claude. While a courtier's decree or task runs, every Discord API call is checked against an allowlist. Allowed: reading (anything but webhooks, whose addresses would let code post past these checks), posting (as Herald or as a persona), replying, reacting, threads, DMs, answering clicks on Herald's buttons and select menus, polls (ending them early too), **nicknames, timeouts and voice actions** (server mute, deafen, move, disconnect) on anyone, **the monarch included**, but not Herald itself. A member edit gets through only if it changes nothing but those. Refused: kicks, bans, deletes (an interaction's reply too), roles, channel or server edits, and leaving the server. Posting to, mentioning or DMing the monarch is fine too. Courtiers' kv keys are their own: what they set or delete is stored as `<their id>:<key>`, so they never touch the monarch's or another courtier's, and what they get is theirs first, else the key as given (anyone's reads by its full name). A key named `<their id>:<key>` is theirs to overwrite and delete, whoever wrote it. They have no access to Herald's own tables. They can read any task's code and state (to build on it), but change or cancel only their own, and set or clear anyone's statuses. Their tasks may issue decrees (`ctx.decree`) only as themselves, and only while they're in the court; a monarch's task set off by a courtier's code (a faked event) issues none. Only Discord gives Herald commands: a message event fired by running code (`ctx.client.emit`, from anyone's decree or task) is never taken as a command, whose ever it claims to be, nor logged as one, and the same holds for the DM log and the ready event that restores tasks. Herald knows whose code is running by Node's async context, which follows awaits, timers and promises but which Bun drops for some callbacks: an EventTarget's listeners (an `AbortSignal`'s abort, a `MessagePort`'s or `BroadcastChannel`'s message, an event dispatched from elsewhere), their `on…` handlers, finalizers and performance observers. So a callback code registers during a decree or task, there or as an event listener (on the client, collectors, `process`, the REST manager), runs in that decree's or task's context whoever calls it: a courtier's stays held to their limits and to their decree chain, and nothing from it passes for Discord. A test probes each such API on the running Bun and fails if a new one drops the context. No code, the monarch's included, may log Herald in or out of Discord, close or reconnect its gateway, or change its REST token: only Herald's own startup and shutdown do, and its gateway connects outside every context. Herald's own listeners (its router, its logs, every task's) are kept: code removing the client's listeners (`removeAllListeners`, as a clean-up) removes only its own, and can't remove one of Herald's it got hold of. What a courtier's code hands Herald (what it throws or returns, its task's state) is turned into text or JSON as the courtier, so the guards still hold code hidden in it (a getter, `toJSON`, an inspect hook, a thenable); what nothing caught is logged without running any of it. A courtier's `ctx.db` offers only what their own `x_` tables need (`query`, `prepare`, `run`, `exec`, `transaction`), and who code acts for can't be changed from inside it. None of this makes the court a sandbox (see the risks below). Removing a courtier cancels their tasks.
- **Blocked channels**: the monarch can block channels Herald must stay out of (`block #staff`). Herald ignores commands there, no event from them reaches any task or listener, and every Discord API call that touches them is refused (a persona's post included), whoever is asking, the monarch included. Blocking a channel covers its threads, and blocking a category covers its channels. Channels listed under `channels.blocked_by_default` in `herald.toml` start out blocked, and the list lives in the database, so `unblock` sticks.
- **Cost tracking**: every Claude call (decrees, `ctx.ai` calls made by decrees and tasks, and the admin panel's AI features) is logged with its token counts and an estimated cost. `cost` shows the totals and the most expensive items, and `history` shows each decree's cost.
- **Admin panel** (optional): a web page served by Herald itself, for spend, users, the messages people send Herald, decrees, logs, and editing task code. See [Admin panel](#admin-panel).
- **Quiet by design**: Herald never chats in the channel about its work. Your decree gets ⏳ while it runs, then ✅ on success, ❌ on failure, or 🚫 when it was declined by rule: beyond a courtier's powers, needing a blocked channel or blocked code, against your own instructions in `prompt.md`, or something Claude won't do. Failures and declines are explained to you **by DM**. Anything a decree is *meant* to say in the channel (a summary, an answer, a heckle) is posted by the generated code itself.

| Path | Role |
|---|---|
| `src/index.ts` | Entry point: loads the config, opens the database, wires Herald, the guards and the handlers together, then logs in |
| `src/config/` | `herald.toml` settings validated with zod (`schema.ts`), `.env` secrets (`env.ts`), and `loadConfig` (`index.ts`) |
| `src/util/` | Shared helpers: text, errors, time constants (`time.ts`), a fixed-size buffer of recent items (`ring-buffer.ts`), Discord ids (`snowflake.ts`), the logger (`log.ts`), the event bus watchers such as the admin panel subscribe to (`events.ts`) and how work ended (`outcome.ts`: ok, error or declined) |
| `src/db/` | Row types (`schema.ts`), migrations (`migrations.ts`), first-run seeds (`seeds.ts`), decree code (`code-log.ts`) and the typed `Store` (`store.ts`) |
| `src/ai/` | The Claude connection and tool-less calls (`claude.ts`), usage recording (`usage.ts`), per-model token prices (`pricing.ts`), and a scripted stand-in for the API that tests use (`fake-claude.ts`) |
| `src/discord/` | Discord helpers: client setup and gateway intents (`client.ts`), member and channel lookup (`members.ts`, `channels.ts`), message paging and chunked sends (`messages.ts`), attachments Claude can see (`attachments.ts`, one reader per kind), and the personas Herald posts as through its webhooks (`personas.ts`) |
| `src/court/` | Requesters and permissions (`requester.ts`), the courtier Discord API allowlist, which lets courtiers post through Herald's persona webhooks and answer interactions through its application's, but use no other webhook, and refuses for everyone a route that wouldn't reach Discord as written (`rest-guard.ts`), keeping the context of the work that registered them on code's event listeners and collectors, and Herald's own listeners from being removed (`listener-guard.ts`) and on the callbacks Bun calls with none, EventTarget listeners, their handlers, finalizers (`context-guard.ts`, probed by `context-probes.ts`), Herald's connection to Discord, which only its startup and shutdown open or close (`connection-guard.ts`), SQL checks (`sql-guard.ts`), and blocked channels for everyone (`channel-guard.ts`) |
| `src/runtime/` | Where generated code runs: the sandbox (`sandbox.ts`), the `ctx` it's handed (`ctx.ts`), statuses on members and when each ends (`statuses.ts`), and persistent tasks (`tasks/`: the manager, a running task's listeners and timers, its console output in the log (`console.ts`), scheduling, bot-event filtering, the events tasks send each other (`bus.ts`), what set the running code off, to stop tasks setting each other off forever (`chain.ts`), and which code posted each of Herald's messages, for tasks that hear them (`posts.ts`)) |
| `src/agent/` | Claude: system prompt (`prompt.ts`) plus yours from `prompt.md` (`monarch-prompt.ts`), context block (`context.ts`), tool-runner loop and how a decree ended (`run.ts`), and one module per group of tools (`tools/`, with `report.ts` for how Claude says a decree ended) |
| `src/builtins/` | Commands that skip the AI, one module per topic, registered in `index.ts` (the help text comes from that list) |
| `src/bot/` | The Discord side: shared state and lookups (`herald.ts`), Herald's hooks on discord.js in the order that keeps a refused request out of the logs (`hooks.ts`), message routing and the log of messages addressed to Herald (`router.ts`), the decree lifecycle (`decrees.ts`), the decrees tasks issue and who each runs as (`task-decrees.ts`), which decree a reply follows up on (`follow-up.ts`), the DMs saying why a decree failed or was declined (`reports.ts`), DMs (`notify.ts`), boot-time task restore and inbound log pruning (`boot.ts`) and clean shutdown (`shutdown.ts`) |
| `admin/` | The admin panel itself: a SvelteKit app in its own Bun workspace, built to `admin/build` and served by `src/admin/`. Pages in `src/routes/`; shared pieces in `src/lib/` (the API client `api.ts`, the query registry `queries.ts`, the live event stream `live.svelte.ts`, who's signed in `session.ts`, the page list `nav.ts`, the Monaco editor `monaco/`, the Studio's logic `studio/` (its chat, versions, deploying, the Run pane's feed, and what a pane shows for a while, `views.ts`; the pure parts tested with bun), and the table, editor and AI components in `components/`); `scripts/build-if-stale.ts` builds it when its sources change |
| `src/admin/` | The admin panel's server (`server.ts`, only started when `admin.enabled`): sessions and who may call what (`auth.ts`), signing in with Discord (`oauth.ts`), the route registry (`registry.ts`) and one module of API routes per topic (`routes/`), the panel's own SQL (`queries.ts`) and the shapes rows are sent in (`views.ts`), checking code before it's saved (`code.ts`), the code editor's declarations of `ctx` and `task` (`editor/`), the AI features (`ai/`: asking the database through read-only SQL in a separate process, the code copilot and the Studio's chat (`studio.ts`, with its lookups in `studio-tools.ts`), sharing their code-writing pieces (`coding.ts`), and failure triage), the live event stream (`events.ts`), and the API types the panel imports (`api.ts`) |

Each layer only imports the ones before it: `util` → `config` → `db` → `ai` → `discord`, `court` → `runtime` → `agent`, `builtins` → `bot` → `admin` → `index.ts`. Configuration is loaded once in `index.ts` and passed down; no module reads settings or files when it's imported. The `admin/` app runs in the browser and takes only types from Herald (`src/admin/api.ts`, as `$api`); its build fails if any of Herald's runtime code ends up in it.

### Where to add things

- **A built-in command**: add a `Builtin` (its `usage` line and `about` text, a `pattern`, optional `monarchOnly`, and `run`) to the topic module in `src/builtins/`, or a new module listed in `src/builtins/index.ts`. The help text follows from it.
- **A tool for Claude**: add a `ToolDef` in `src/agent/tools/`, list it in `src/agent/tools/index.ts` (set `monarchOnly` if courtiers mustn't have it), and describe it in `src/agent/prompt.ts`.
- **A lookup for the Studio's Claude**: add an entry to `LOOKUPS` in `src/admin/ai/studio-tools.ts` (its name, description, input, the label the chat shows, and a read-only `run` returning bounded JSON), and name it in `LOOKUP_NOTE`.
- **A kind of thing the Studio builds** (tasks are the only one so far): its guidance for Claude, the decree prompt's docs for its code included, goes in `BUILDS` in `src/admin/ai/studio.ts` and its status line in `STATUS` in `src/admin/routes/studio.ts`; its deploy actions in `admin/src/lib/studio/deploy.ts` (`DeployAction`, what stops each in `WHY_NOT` and what a refusal says in `REFUSED`), what each does in `Deployer` (`deployer.svelte.ts`) and their looks in `components/studio/deploy-button.svelte`.
- **Something a Studio pane shows for a while** (as the Code pane shows a version's changes): add a kind to `PaneView` in `admin/src/lib/studio/views.ts` and its snippet to `PANE_VIEWS` in `components/studio/desk.svelte`; `show(pane, view)` opens it and `close(pane)` goes back.
- **Something generated code can use**: add it to `HeraldCtx` in `src/runtime/ctx.ts` (and restrict it in `restrictForCourtier` if needed), then document it in the system prompt and in the admin panel's editor types (`src/admin/editor/herald-env.d.ts`; a test checks they cover every key).
- **A kind of Discord event or cache generated code can see**: add its gateway intent to `INTENTS` in `src/discord/client.ts` (mark it `privileged` if the developer portal has to switch it on), and mention the event in the system prompt.
- **Something Herald tells tasks** (a `herald:` event, as statuses' `herald:status.start` and `herald:status.end` are): call `emitHerald(name, payload, guildId)` on the TaskManager from Herald's own code; tasks hear it with `task.on("herald:<name>")`, all but the task whose code made Herald send it. Document it in the system prompt and the editor types.
- **A blocked code pattern**: add a rule to `BLOCKED_CODE` in `src/court/code-guard.ts` (it applies to every decree and task).
- **A courtier power**: add the Discord route to `COURTIER_ALLOWED` (or the member field to `COURTIER_MEMBER_FIELDS`) in `src/court/rest-guard.ts`.
- **An attachment kind Claude can see**: add an entry to `READERS` in `src/discord/attachments.ts`.
- **A schema change**: append a migration to `src/db/migrations.ts` (never edit a shipped one), update `src/db/schema.ts`, and add `Store` methods. Rows a fresh database should start with go in `Seeds` (`src/db/seeds.ts`), filled in by `index.ts`.
- **A model to switch to**: add it to `MODELS` in `src/ai/pricing.ts`, with its price in `PRICES` (a test checks it has one).
- **A setting**: add it to `settingsSchema` in `src/config/schema.ts` and to `Config` in `src/config/index.ts`, then document it in `herald.example.toml`. Secrets belong in `.env`, not `herald.toml`.
- **An admin API route**: add a `route({ method, path, body?, query?, run })` to the topic's module in `src/admin/routes/` (or a new module, spread into `ROUTES` in `src/admin/routes/index.ts`), with its request and response types in `src/admin/api.ts`. Every route gets zod-checked input and, unless it says `access: "public"`, needs a session. `access` is `"public"`, `"court"` (the monarch or a courtier) or `"monarch"`; left out, a read is open to the court and anything that changes something is the monarch's alone, so a new mutation is closed to courtiers until it opts out. SQL only the panel needs goes in `src/admin/queries.ts`, not `Store`.
- **An admin page**: add a route under `admin/src/routes/(app)/` and an entry in `admin/src/lib/nav.ts` (the sidebar and ⌘K palette follow; `monarchOnly: true` keeps a courtier's panel from showing it; `layout: "workspace"` gives it the whole screen under the top bar, edge to edge, for panes or a composer that scroll on their own, as Ask and the Studio do; the layouts are `LAYOUTS` in the same file). Anything on a page that changes something goes inside `<MonarchOnly>` (`components/monarch-only.svelte`), so a courtier isn't offered it. Its queries go in `admin/src/lib/queries.ts`, under a key in `keys`; the live events that make them stale go in `INVALIDATES` in `admin/src/lib/live.svelte.ts`.

## Your own system prompt

Write standing instructions for Herald in `prompt.md` at the project root: tone ("speak like a town crier"), defaults ("summaries are bullet points"), or rules ("never change Colden's nickname"). They're added to the end of the built-in system prompt for every decree. (A different file can be set with `prompt` in `herald.toml`.) Herald reads the file **once, at startup**, so restart after editing it; the startup log says whether it found any. HTML comments are stripped, so the shipped file (all comments) changes nothing until you write in it.

Your instructions hold for every decree, whoever gives it and whatever it says, and for the code Claude writes for tasks. They override the built-in defaults. They can't lift the courtier limits or blocked channels, which Herald enforces in code anyway. They shape decrees only: tasks already run their own code, and `ctx.ai` calls use whatever prompt the decree's code wrote (Claude writes those with your instructions in mind).

## Talking to Herald by DM

DM Herald and skip the @: every message you send there is a decree or a built-in command (`history`, `help`, ...). It acts on your server, reacts ✅, ❌ or 🚫 in the DM, and replies there only when something fails or is declined. Anything a decree is meant to say (an answer or a summary) comes back in the DM. Only DMs from the monarch and courtiers are read. Every DM and @mention Herald gets is logged all the same (who sent it, where, its text and what Herald made of it), strangers' included, as is every DM Herald sends (replies, notices and DMs from tasks), and both are kept for `admin.inbox_retention_days` days (default 30).

DM decrees act on `guild_id` from `herald.toml` if set. Otherwise they act on the only server Herald is in, or on the server of your most recent decree.

**Several servers**: the court and the kv store are shared, but tasks and decree history are per server. A task only sees events from its own server, and `tasks`, `stop all`, `history`, `code` and the recent decrees Claude is shown cover the server the command acts on (for a DM, the server above). Decrees and tasks from before this was recorded are assigned their channel's server, or the home server, on the next start.

## Built-in commands (no AI; in a server they're answered by DM with a 📬 reaction)

| Command | Who | What |
|---|---|---|
| `help` (also `commands`, `?`, or a bare `@herald`) | everyone | how to use Herald |
| `tasks` | everyone | this server's active tasks: who owns them, how often and how lately they ran, and whether they're failing; plus tasks that finished or errored in the last day |
| `stop <task id>` | everyone | cancel a task (courtiers: only their own) |
| `stop all` | monarch | cancel every task in this server |
| `blocked` | everyone | list the blocked channels |
| `block #channel` / `unblock #channel` | monarch | block or unblock a channel or category (a #mention, an id, or `channel <name>`) |
| `court` | everyone | list the courtiers |
| `add <name> to the court` / `remove <name> from the court` | monarch | manage the court (a mention, username or display name) |
| `status [@member]` | everyone | the statuses on you in this server, or on someone (a mention or an id), and when each ends |
| `code <task id>` | everyone | show the code a task runs now (or ran, if it has ended) |
| `code [#]` | monarch | show the code a decree ran (default: the latest decree) |
| `history` | monarch | this server's last 10 decrees, who gave them, and their cost |
| `cost` | monarch | estimated Claude spend: today, the last 7 days, all time, and the priciest items |

In a server, prefix them with `@herald`; in a DM, type them as-is.

## Setup

1. **Discord developer portal** (https://discord.com/developers/applications):
   - Create an application, then add a Bot.
   - Under *Bot*, turn on the **Presence Intent**, **Server Members Intent** and **Message Content Intent**. If one is missing, Herald stops at login and names the ones to turn on. The full list of intents, and what relies on each, is `INTENTS` in `src/discord/client.ts`.
   - Under *General Information*, leave **Interactions Endpoint URL** empty. If it's set, Discord sends button clicks and select menus there instead of to Herald, and they all fail.
   - Under *OAuth2 → URL Generator*, pick the `bot` scope and the `Administrator` permission, then open the URL to invite Herald.
   - In *Server Settings → Roles*, **drag Herald's role to the top**. Herald can't rename, kick or recolor anyone whose role is above its own.
2. **Anthropic credentials**: `ant auth login` (or set `ANTHROPIC_API_KEY` in `.env`).
3. **Configure and run:**
   ```sh
   cp .env.example .env                  # secrets: fill in DISCORD_TOKEN (and ANTHROPIC_API_KEY unless you used ant auth login)
   cp herald.example.toml herald.toml    # settings: fill in monarch_id (Developer Mode → right-click yourself → Copy User ID)
   bun install
   bun start
   ```
   Both files live in the project root and git ignores them. Herald reads them from there whichever directory you start it from. Variables already set in your shell take priority over `.env`, and blank values count as unset. If a setting is wrong, Herald lists every problem and exits before connecting.

Settings in `herald.toml` (see `herald.example.toml` for a commented copy):

| Setting | Default | Purpose |
|---|---|---|
| `monarch_id` | *(required)* | Your Discord user id |
| `model` | `claude-opus-5-5` | Model used for decrees and `ctx.ai` |
| `effort` | `medium` | `low`, `medium`, `high`, `xhigh` or `max`; higher is smarter and slower |
| `guild_id` | *(auto)* | Server that DM decrees act on; only needed if Herald is in more than one |
| `db` | `herald.db` | SQLite file path (relative paths resolve from the project root) |
| `prompt` | `prompt.md` | Your own system prompt (relative paths resolve from the project root) |
| `safe_mode` | `false` | Boot without restoring tasks. `HERALD_SAFE_MODE=1` in the environment does the same for one run |
| `log_level` | `info` | `debug` also logs the code every decree runs |
| `channels.blocked_by_default` | `[]` | Channel ids blocked when the database is first created |
| `admin.enabled` | `false` | Serve the admin panel. Needs `HERALD_ADMIN_TOKEN` in `.env` (at least 24 characters; `openssl rand -hex 32` makes one) |
| `admin.host` | `0.0.0.0` | Address the admin panel listens on. `0.0.0.0` listens on every interface (Tailscale, LAN, and the internet if the machine is exposed); set it to the machine's Tailscale IP or `127.0.0.1` to narrow it. |
| `admin.port` | `8787` | Port the admin panel listens on |
| `admin.inbox_retention_days` | `30` | Days to keep the log of DMs and @mentions sent to Herald, and of the DMs it sends (applies even with the panel off) |
| `admin.public_url` | *(unset)* | The panel's public address: an https origin with no path, such as the one `tailscale serve` gives it (`https://herald.your-tailnet.ts.net`). Discord sends people back to it after they sign in |
| `admin.courtier_login` | *(unset)* | A courtier's id. With `HERALD_ADMIN_COURTIER_TOKEN` in `.env`, that token signs in to the panel as them, to see it as the court does (see [the admin panel](#admin-panel)) |
| `admin.discord.client_id` | *(unset)* | Your Discord application's client id. Turns on "Sign in with Discord" (see [the admin panel](#signing-in-with-discord-and-https)) |
| `admin.discord.scopes` | `["identify"]` | What Discord asks people to allow when they sign in. Only `identify` is used, so it has to stay in the list. Leave it alone: anything more only lengthens the consent screen, and Discord refuses the whole sign-in (`invalid_scope`) over some scopes it documents as open |

Signing in with Discord needs `admin.public_url`, `admin.discord.client_id` and `DISCORD_CLIENT_SECRET` (in `.env`, never in `herald.toml`) together: with the panel on and only some of them set, Herald lists what's missing and doesn't start.

`HERALD_CONFIG` in the environment points Herald at a different settings file.

Stopping Herald with Ctrl-C or `SIGTERM` pauses running tasks (their progress is saved, and they resume on the next start), then closes the Discord connection and the database. A failed login exits with an error, so a service manager can restart or alert.

With the admin panel off, Herald only makes outbound connections and needs no open port; turning it on opens `admin.port`. Allow DMs from server members (or from Herald) so the reasons a decree failed or was declined reach you; how each decree ended is also kept in `@herald history`.

## Admin panel

A web page for running Herald without typing everything into Discord. Herald serves it itself, on its own port, when it's turned on.

To turn it on, set a token in `.env` and enable it in `herald.toml`:

```sh
echo "HERALD_ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env
```

```toml
[admin]
enabled = true
```

Then open `http://<the machine's address>:8787` and log in with the token, which makes you the monarch. To let the court sign in with Discord too, and to serve the panel over HTTPS, see [Signing in with Discord, and HTTPS](#signing-in-with-discord-and-https). A session lasts 7 days, in an HttpOnly cookie; after 5 wrong tokens an address has to wait, longer each time. `admin.host` defaults to `0.0.0.0`, which listens on every interface: on Tailscale that means your tailnet, but on a LAN or a machine with a public address it means everyone who can reach it. Set `admin.host` to the machine's Tailscale IP or `127.0.0.1` to narrow it.

The panel is dark unless you choose light (or your system's) under Settings › Appearance or the menu under your name. The sidebar shows Herald's own Discord name and picture and whether it's online; ⌘K (Ctrl K) searches pages, Settings' sections, people and tasks, and starts a new task.

The pages:

- **Overview**: whether Herald is online (in how many servers, for how long) and which model it uses; spend over the last 7 days, decrees and failures in the last 24 hours (each against the period before, with a trend; a declined decree isn't a failure), and live tasks; each live task as a card (what sets it off, the task events it sends and the state it exposes, when it runs next, its latest runs, and, if it's failing, its last error, in red); spend per day for 30 days, today's in red; the decrees that failed lately and why (as history: nothing to fix there); the latest decrees; the most active people this week; and live activity as it happens.
- **Usage**: totals (spend, per day, calls, the top spender), then spend by day, model and user over a range of days (Herald's own days, in its time zone), and the priciest decrees and tasks (all time). A user's spend is their decrees plus their tasks' `ctx.ai` calls; anything else is the monarch's.
- **Users**: everyone who has written to Herald or given it a decree, with their role, spend and tasks. A user's page has one timeline of their messages, their decrees and the DMs Herald sent them (the latest first, older stretches on request, every list reaching back as far as the others), their tasks, the statuses on them (where, since and until when, whose code set each; the monarch can clear one, which ends it for the server's tasks), and lets you add them to the court or remove them (which cancels their tasks).
- **Inbox**: every DM and @mention Herald got, strangers' included, and what Herald made of it (ignored, built-in or decree, linked), grouped by day, filtered by kind, handling and sender, and paged. Kept for `admin.inbox_retention_days` days.
- **Decrees**: every decree, filtered by status (succeeded, failed, declined or running). Each one's page has its text and outcome, who gave it, where, when and what it cost, the code it ran and the tasks it started. A decree a task issued says so, with a link to the task, and who it ran as. A failed one has "Why did this fail?"; a declined one, refused by rule, just says why. Decrees from before Claude reported how they ended were relabelled once, by how their outcome reads: refusals by rule as declined, and successes misread as failures as succeeded.
- **Tasks**: live tasks as cards (running, failing or dormant, filtered by state), with restart and cancel, and the ones that ended this week in a table ("New task" opens the Studio). Each state has its own colour wherever it shows: running green, failing red, dormant amber, done blue, switched off after failing (error) orange, cancelled grey. A task's page edits its code and `task.state` in Monaco, with type hints for `ctx` and `task`, Herald's checks as you type, and a warning if the task changed elsewhere (say, Claude updated it) while you were editing. Saving swaps the code in live; if the new setup fails, the task keeps its previous code. "Open in Studio" works on it with Claude instead. Its details list the latest decrees it issued, or say it can't issue any (a decree a task issued wrote its code).
- **Studio**: building one task with Claude, turn by turn, in three panes (tabs on a narrow screen): the chat, the code, and the task as it runs. The monarch only. (Its API: `/api/studio/sessions` and their `turn`, streamed as newline-delimited JSON, and `start`; `/api/studio/open` for a task; `POST /api/tasks` and `GET /api/guilds`. Types in `src/admin/api.ts`.)
  - *Sessions.* Each task being built is a session, kept in the database and listed under "Sessions" to pick up again: its draft saves as you type (a new task's session starts with the first thing typed or asked), as do its name and the model it's asked with. Opening a task in the Studio resumes its latest session, or starts one from its code. Deleting a session never touches its task.
  - *Chat.* Each message goes with the editor's code as it is (hand edits count), and Claude sees the conversation so far, with the same guidance on task code that decrees and the copilot get (older replies' code left out, to keep it bounded; the instructions and most of the conversation come from the prompt cache). Replies stream in; Stop (or Esc) keeps one as far as it got. Pick the model and effort per session, or follow Settings'; each reply shows its cost, and the session its total. Before it writes, Claude may look up the server's channels (blocked ones marked, to stay out of), its roles, members by name, the kv keys and `x_` tables tasks keep, the running tasks with the task events each hears and emits and the state each exposes, and the statuses on members, so the code uses real ids and builds on what's there; a reply says what it looked up.
  - *Versions.* Each reply's code is a numbered version, put straight into the editor, unless you edited the code while Claude was writing: then it waits for "Apply". "View diff" shows a version against the code its turn was sent with, in the Code pane, and "Restore" puts any version back (Ctrl+Z undoes it).
  - *Deploying.* "Start task" makes a task from the draft, as a decree would, in the server you pick if Herald is in more than one, and links the session to it in the same step (a setup that fails leaves no task behind). "Update task" swaps a linked task's code in place, rolled back if the new setup fails; a new name alone only renames it. If the task's code changed elsewhere while you edited, a bar offers to compare, load theirs or keep yours, and Update waits until you choose. Once the task has ended, "Start again" makes a new one.
  - *Run.* The task's status with restart and cancel, its errors, its latest runs, its log lines and its `task.state`, live. "Send to chat" puts an error (and the log lines before it) in the composer, and every turn tells Claude how the task is doing.
  - *Keys.* Enter sends (Ctrl/⌘ Enter from anywhere, the editor included), Esc stops, Ctrl/⌘ S saves the draft now.
- **Ask**: a chat about Herald's data in plain English ("who spent the most this week?", then "and last month?"), answered with a table and sometimes a chart. Each question is asked after the conversation's last 8 turns, so follow-ups make sense; the conversation lasts until you leave the page or start a new chat. The monarch only.
- **Logs**: a live tail of Herald's log, tasks' console output included (each task's lines are tagged with it, at most 20 a run and 60 a minute).
- **Settings**: in sections, each with its own address (`/settings#court`): Herald's model and effort (see below), the court (appoint someone found by name, mention or id; rename or remove a courtier) and blocked channels; your appearance (dark, light or your system's) and account (who's signed in, and signing out); and Herald's build and status.

**Switching the model.** Settings lists the models on offer (`MODELS` in `src/ai/pricing.ts`, each with its price) and the effort levels. The monarch's choice applies to the next Claude call (decrees, tasks' `ctx.ai`, the panel's AI) with no restart, and is kept in the database (`herald_state`), so it outlives restarts and overrides `model` and `effort` in `herald.toml` until you choose "Reset" beside herald.toml (Settings › General).

The AI features (Ask, the Studio, the code copilot on task pages, and failure triage) use Herald's own Claude connection, model and effort (the Studio's can be chosen per session), and their spend is recorded as source `admin`, shown under each answer and in Usage. Cancelling one stops the Claude call. They are the monarch's alone.

### Signing in with Discord, and HTTPS

**Seeing the panel as a courtier.** To check what the court sees without a second Discord account, set `admin.courtier_login` in `herald.toml` to a courtier's id and `HERALD_ADMIN_COURTIER_TOKEN` in `.env` to a second token (24+ characters, not the monarch's). Signing in with that token gives that courtier's read-only panel. It signs no one in if they aren't in the court (the monarch's id included), and it shares the wrong-token lockout with the monarch's token. Leave both unset to turn it off.

The token is one way in. With Discord login on, you and the court can sign in with your Discord accounts too:

- **The monarch** signs in with Discord and gets the whole panel, as with the token. The token login stays as the way in when Discord is down, and counts as the monarch.
- **Courtiers** get a read-only panel: every page opens, and everything that changes something is hidden (Ask, saving code, restarting or cancelling tasks, blocking channels, appointing or removing courtiers), with a "Read-only" badge in the header. Herald refuses those requests from a courtier as well (403), so the hiding is a courtesy and the refusal is the protection. A courtier can read everything the panel shows, the inbox, logs and everyone's code included.
- **Anyone else** is sent back to the login page, told their account isn't in the court.
- Roles are looked up on every request: removing someone from the court ends their session at once, and closes their live stream at its next heartbeat (within 15 seconds).

To set it up:

1. In the [Discord developer portal](https://discord.com/developers/applications), open your application and go to *OAuth2*. Copy the **Client ID**, reset and copy the **Client Secret**, and under *Redirects* add `<public_url>/api/auth/discord/callback`, for example `https://herald.your-tailnet.ts.net/api/auth/discord/callback`. Herald prints the exact URL when it starts.
2. Put the secret in `.env`, and the client id and the panel's address in `herald.toml`:

   ```sh
   echo "DISCORD_CLIENT_SECRET=<the client secret>" >> .env
   ```

   ```toml
   [admin]
   enabled = true
   public_url = "https://herald.your-tailnet.ts.net"

   [admin.discord]
   client_id = "123456789012345678"
   ```

3. Put HTTPS in front of the panel. Discord only sends people back to an https address, and the sign-in's cookies need it. Tailscale does that without opening anything to the internet:

   ```sh
   sudo tailscale serve --bg --https=443 http://127.0.0.1:8787
   ```

   It needs HTTPS certificates and MagicDNS turned on for your tailnet (in the Tailscale admin console, under *DNS*). It serves the panel to your tailnet only: no Funnel. `tailscale serve` tells Herald who is really connecting (`X-Forwarded-For`) and that it was https (`X-Forwarded-Proto`), and Herald believes that only on connections from the machine itself. So the session cookie is `Secure`, and the login throttle counts each client rather than the proxy.
4. Set `admin.host = "127.0.0.1"` to make `tailscale serve` the only way to the panel. With the default `0.0.0.0` the plain `http://<the machine's address>:8787` stays open as well: it still works for the token, but not for Discord (the login page greys out its button there).

By default Herald asks Discord only who you are (`identify`), and revokes the access token as soon as it has read your name and avatar; it never keeps the token (the session holds just your id, name and picture). Because the token is revoked right away, Discord may show its consent screen on every sign-in. Asking for more scopes gains nothing, since only `identify` is used, and some that Discord documents as open (a full list was tried) make it refuse the sign-in with `invalid_scope`.

What keeps the panel in bounds:

- The AI's SQL runs in a separate process whose environment holds only the time zone (none of Herald's secrets, no `.env`), on a read-only connection to the database, one SELECT at a time, with a 5-second timeout and capped results. A query that runs too long has its process killed, so it can't freeze Herald or hold the database.
- Nothing the AI suggests is applied on its own: the copilot's and the Studio's code goes into the editor, and you save or start it. The Studio's lookups only read.
- Code saved from the panel passes the same code blocklist as every decree and task. A courtier's task still runs as that courtier.
- Logins are checked against the token in constant time and failed ones are throttled per address. The session cookie is `SameSite=Strict`, and changes need a JSON request, which a cross-site form can't send.
- Only the monarch may change anything. Every route that changes something refuses a courtier unless it says otherwise (only logging out does), so a route added later is closed to courtiers until someone opens it.
- The Discord sign-in uses the authorization-code flow with PKCE. A one-time state (ten minutes, one try) ties the way back to the browser that began it through a short-lived `HttpOnly` cookie, only a page of the panel can be returned to afterwards, and the redirect address comes from `admin.public_url`, never from the request.

`bun start` builds the panel first, but only when something it's built from changed since the last build (`admin/src`, `admin/static`, the panel's `package.json`, `vite.config.ts`, `tsconfig.json` and `components.json`, `src/admin/api.ts` or `bun.lock`), so a normal start costs nothing. If the build fails, Herald starts anyway and the panel's pages say it isn't built. `bun run admin:build` rebuilds it on demand. To work on the panel itself, run Herald with the panel enabled and `bun run dev:admin`: Vite serves the pages on port 5173 (on `0.0.0.0`) with hot reload, sending API calls to Herald at `http://127.0.0.1:8787`, or at `HERALD_ADMIN_URL` if set (say, when `admin.host` is the Tailscale IP). The panel's API is covered by `bun test`, against a real server and database.

## Development

```sh
bun run check       # typecheck, Biome lint and format check, every test, then svelte-check on the admin panel
bun test            # just the tests: sandbox, db, tasks, court guard, attachments, built-ins, routing, config, admin API and panel helpers
bun run format      # apply Biome formatting and safe lint fixes (src/ only; the panel uses svelte-check)
bun run admin:build # build the admin panel now (bun start only rebuilds it when its sources changed)
bun run dev:admin   # the admin panel's Vite dev server, with hot reload
```

## Risks you accept by running this

- Generated code runs **inside the bot process with full bot permissions and raw database access**. `process`, `Bun` and `require` are hidden from generated code to prevent accidents, but that is not a sandbox.
- The courtier guards hold the code Claude writes in good faith for a courtier to the courtier's limits, whether Claude errs or was talked into something, and they are tested against discord.js's real request path. They are not a sandbox: generated code shares Herald's process, so code written deliberately to attack Herald can replace built-ins (discord.js's objects and prototypes, the client, `Error.prepareStackTrace`, which shapes every stack trace Herald formats) and, with effort, reach the bot token. Generated code runs in sloppy mode, so code written to attack can reach the global object (and through it `process` and `Bun`) whatever names it avoids: the code guard's name blocks are what good-faith code meets, not a wall. A courtier is trusted not to attack Herald on purpose: only appoint people you trust not to try.
- Cost figures are estimates from token counts and a built-in price table (`src/ai/pricing.ts`; an unknown model is priced as Opus 5.5, with a warning in the log). Your Anthropic Console is the source of truth.
- Decrees run immediately, with no confirmation. "Rename everyone" really renames everyone.
- A task that issues decrees (`ctx.decree`) spends what typed decrees spend, every time its handler issues one, and lends the powers of whoever it names: a task of yours issuing decrees as you, with text built from what members write, lets their words steer your powers. Herald holds each task to one decree at a time, to the court (a courtier's task only as its owner), and to no decree setting off another, but sets no budget; the prompt tells Claude to run members' words as those members, or not at all. Watch a new one's spend on the Usage page.
- The blocked-channel guard is the same kind of in-process check: it covers discord.js's REST calls and gateway events, but discord.js still caches the messages it receives from those channels, and generated code determined to get around it (through that cache or an existing webhook) could. Treat it as keeping Herald out of a channel, not as a security boundary.
- Code blocklist: before any decree or task runs, its code is checked against a list of patterns (`src/court/code-guard.ts`): the bot token, Herald's secret names, `process`, `globalThis`, `global`, `self`, `Bun`, `require`, `import()`, `eval`, `Function`, `.constructor` and `ShadowRealm`, and `Worker`, `MessageChannel`, `MessagePort`, `BroadcastChannel`, `FinalizationRegistry` and `WeakRef`, whose callbacks Bun runs outside any context (Herald binds them anyway). It applies to everyone, the monarch included, and catches Claude being talked into leaking the token. Deliberately obfuscated code can still get past a pattern, so it narrows the risk rather than removing it.
- Prompt injection: when Herald reads other people's messages (for example to summarize them), their text could try to steer it. The system prompt treats that text as data, and `ctx.ai` has no tools, but stay alert.
- The admin panel can change live code: whoever has `HERALD_ADMIN_TOKEN`, or signs in with the monarch's Discord account, can rewrite any task or start one as the monarch, and read everything Herald has stored. Guard the token and `DISCORD_CLIENT_SECRET` like the bot token, and rotate them (restarting Herald) if they leak. `HERALD_ADMIN_COURTIER_TOKEN` can't change anything, but reads everything a courtier's panel shows (the inbox, logs and everyone's code), so guard it too.
- Courtiers who sign in to the panel can read everything it shows, not only their own: the inbox (strangers' DMs to Herald included), the logs, spend, and every task's code. They can't change anything. Weigh the court's trust before turning Discord login on.
- The panel speaks plain http on its own port: it has no TLS of its own. Put it behind `tailscale serve` (see [Signing in with Discord, and HTTPS](#signing-in-with-discord-and-https)), which adds HTTPS for your tailnet only, and set `admin.host = "127.0.0.1"` so that is the only way in. With `admin.host` left at `0.0.0.0` the panel also answers, unencrypted, on every network the machine is on. Don't expose it to the internet (no Funnel, no port forward).
- The admin panel runs inside the bot process, so generated code that freezes Herald freezes the panel too. Safe mode (`HERALD_SAFE_MODE=1`) still starts the panel, with tasks not restored, so you can fix the task there.
- The panel's AI features (Ask, the copilot, triage) cost money like decrees do, billed as `admin` spend, and Ask may run several queries and Claude calls per question.
- Generated code stuck in a loop freezes the whole process; the time limit can't interrupt it. If a task freezes Herald while being restored at boot, Herald notes which one, and on the next start it skips that task, marks it errored and DMs you. A task that freezes Herald later, from an event or timer, freezes it again after every restart: start with `HERALD_SAFE_MODE=1`, then `@herald stop <id>`.
