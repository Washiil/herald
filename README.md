<p align="center">
  <img src="admin/src/lib/assets/favicon.svg" width="64" height="64" alt="">
</p>

<h1 align="center">Herald</h1>

<p align="center">
  A self-hosted Discord bot that turns plain English into server automations.
</p>

<p align="center">
  <a href="docs/setup.md"><strong>Get started</strong></a> ·
  <a href="docs/commands.md">Commands</a> ·
  <a href="docs/dashboard.md">Dashboard</a> ·
  <a href="docs/commands.md#safety-and-privacy">Safety &amp; privacy</a>
</p>

```text
@herald every Friday at 5pm UTC, post a poll in #books with this week’s nominations
```

Mention Herald once and Claude writes the discord.js code to carry out your request. Reply “make that Thursday” to change the schedule. Herald saves the task and its progress, so it picks up where it left off after a restart.

[![Herald dashboard showing three running tasks and a month of estimated Claude spending for a sample book club](docs/dashboard.png)](docs/dashboard.md)

## What you can do

- **Catch up.** Ask for a summary of a busy channel or reply to a message with an attached PDF and ask about it.
- **Give members a command.** Ask Herald to save favorite passages and return one whenever someone types `@herald quote`.
- **Delegate by server.** Appoint trusted members to your *court*. Each server has its own permissions, tasks, notes and history.
- **See what ran.** Inspect code, logs and estimated costs in the dashboard. Use Studio to review a draft and compare changes before deploying it.

> [!IMPORTANT]
> Requests in Discord run generated code immediately. Start in a test server, grant only the permissions you need and appoint only people you trust. Court members can run code and spend on Claude.

## Run Herald

The [setup guide](docs/setup.md) walks you through installing rootless Podman or Docker, inviting your bot and setting your Discord and Anthropic credentials. You’ll need Linux, Bun and Make.

Once configured, start Herald from the project root.

```sh
make secure
```

Send `@herald help` in your test channel. A 📬 reaction means the command list is waiting in your DMs. This first check uses no Claude credits.

[Upgrade an existing installation](docs/setup.md#upgrades-and-backups) · [Troubleshooting](docs/setup.md#troubleshooting) · [Contributor guide](AGENTS.md) · [Apache 2.0](LICENSE)
