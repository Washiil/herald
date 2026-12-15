# Using Herald in Discord

[Herald](../README.md) · [Built-in commands](#built-in-commands) · [Permissions](#permissions) · [Safety and privacy](#safety-and-privacy)

The **monarch** is the Discord user named in `herald.toml`. Each server starts with the monarch alone. The monarch can appoint trusted members as **courtiers** for that server. Together they form the **court**.

## Send a request

Mention the bot in a server. A plain-English request is called a **decree**. Herald runs it immediately with the bot's permissions.

```text
@herald summarize the last hour of discussion in #books
@herald make a poll for our next read with the three most popular suggestions
@herald every Friday at 17:00 UTC, remind #books to vote
```

Herald reacts with ⏳ while working, ✅ on success, ❌ on failure or 🚫 when it declines. It sends explanations privately. 📭 means the DM could not be delivered.

- **Follow up** by replying to a decree or its result in the server. For example, reply "move that to Thursday" to the reminder request.
- **Attach context** with an image, PDF or small text file on the decree or a server message you reply to. Herald can send those files to Claude.
- **Send a DM** with the server ID first, such as `123456789012345678 tasks`, or send `tasks` alone and pick a server from the menu within five minutes. Choose a server for every DM. Herald drops reply references and keeps DM history out of generated code because one conversation can span several servers.

## Built-in commands

These commands bypass Claude. Prefix them with `@herald` in a server. Herald sends the answer by DM and reacts with 📬 on delivery. Other members can use public task commands in the server.

| Command | Who | Result |
|---|---|---|
| `help`, `commands`, `?` or a bare mention | Court | Show available commands. |
| `tasks` | Court | List active tasks with their IDs, and tasks that ended in the last day. |
| `code <task id>` | Court | Read the current or last saved task code. |
| `stop <task id>` | Court | Cancel a task. Courtiers can stop only their own. |
| `stop all` | Monarch | Cancel every active task in this server. |
| `court` | Court | Show current courtiers and their extra powers. |
| `add <name> to the court` | Monarch | Appoint a member by name or mention. |
| `remove <name> from the court` | Monarch | Dismiss a courtier and cancel their tasks. |
| `blocked` | Court | List blocked channels. |
| `block #channel` or `unblock #channel` | Monarch | Change access to a channel or category. |
| `status [@member]` | Court | Show current statuses and when they expire. |
| `memory [@member]` | Court | Show saved notes and their IDs. Omit the member for your own. |
| `forget <note id>` | Court | Delete a note. Only the monarch can change notes about the monarch. |
| `code [decree #]` | Monarch | Show the code a decree ran. Defaults to the latest decree. |
| `history` | Monarch | List the last ten decrees and their estimated costs. |
| `cost` | Monarch | Show estimated spend today, over seven days and all time. |

A bare command word such as `stop` shows usage. A phrase like `stop sending reminders` can become a paid decree. Use the exact task ID to cancel without Claude.

## Persistent tasks

Tasks keep their code and progress in SQLite. They can react to events, run on a timer, answer a custom command or share state with other tasks. Each runs as its owner, including after edits or a restart. Five consecutive failures switch a task off.

A task can answer a phrase such as `@herald quote` for **anyone** in that server. Built-ins take precedence. A reply that follows up a decree stays a decree. The task itself handles its command, so the usual progress reactions and private reports may be absent.

Review public commands for who can invoke them, what member input can trigger and how often they call Claude. An unrestricted command can lend the owner's powers to anyone. A task that repeats member text should disable mentions with `allowedMentions: { parse: [] }`. A task that issues decrees spends on behalf of the court member it names.

## Permissions

Even without extra powers, courtiers can post messages, DM members, create polls, run tasks, change nicknames, time members out and manage voice participation where Discord permits. Some actions can affect the monarch. Courtiers can read other people's task code and notes. Leaving the server ends the appointment and cancels that member's tasks.

The monarch grants extra powers under **Server settings → Court** in the [dashboard](dashboard.md). Each grant applies to one server. Revocation affects the next Discord call. Already queued calls can still complete.

| Power | What it allows |
|---|---|
| `delete-messages` | Delete messages individually or in bulk in server channels and threads. |
| `pins` | Pin and unpin messages. |
| `kick`, `ban` | Kick, ban or unban individual members, excluding Herald and the monarch. |
| `roles` | Create, edit, delete and assign roles. **A courtier could give themselves an administrator role** within Herald's reach. |
| `channels` | Manage channels, threads and permission overrides. |
| `server` | Change server settings and manage emoji, stickers and soundboard sounds. |

Block a sensitive channel or category with `@herald block #staff`. The block covers commands, task events and Discord API calls, even for the monarch. Restrict Discord permissions too. The client may still cache content from blocked channels.

## Safety and privacy

- **Trust and isolation.** Generated code runs immediately. Workers separate server data but share a process. Code checks and permission guards cannot contain deliberately malicious code. A compromised bot could access credentials, alter stored data or send it over HTTPS. Use the [rootless launcher](setup.md), dedicated credentials and minimal Discord permissions.
- **Container limits.** The bot runs as UID 1000 with a read-only root, no capabilities, two CPUs, 1 GiB of RAM, 128 processes or threads and 64 MiB of temporary space. A separate firewall helper permits configured IPv4 DNS and public IPv4 HTTPS. All tasks share these limits. A crash or memory exhaustion can affect every server.
- **Member data.** Tell members what Herald processes. Claude may receive messages, attachments, notes and code results. Other people's text can influence generated actions. Keep secrets out of prompts and notes. Courtiers can read their server's inbox, logs and task code in the dashboard.
- **Retention.** The inbox defaults to 30 days for inbound messages and outbound DMs, even with the dashboard off. Decree history, task state, notes, Studio sessions and backups have separate lifetimes. Removing the bot leaves server files on disk. Protect backups and plan for deletion requests.
- **Spending.** Decrees, AI calls in tasks and dashboard AI tools can incur charges. Set spending limits with your provider. Herald's figures are estimates based on token counts. Check your Anthropic account for actual charges.
- **Recovery.** Stop Herald before backups. If a task prevents startup, run `HERALD_SAFE_MODE=1 make secure` to skip restoration. Safe mode still accepts new commands. See [recovery instructions](setup.md#troubleshooting).
