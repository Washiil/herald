# Install and run Herald

[Herald](../README.md) · [Dashboard](dashboard.md) · [Upgrades](#upgrades-and-backups) · [Settings](#settings) · [Troubleshooting](#troubleshooting)

These steps assume a fresh installation on Linux with rootless Podman or Docker. If you already have a database, read [Upgrades and backups](#upgrades-and-backups) before launching.

## 1. Check the host

Install Bun 1.4.5, Make and a local rootless container engine. Use a normal login with subordinate UID/GID mappings, cgroup v2, systemd and nftables support. On a Raspberry Pi use a 64-bit OS (`uname -m` should print `aarch64`).

See the [Podman rootless tutorial](https://github.com/podman-container-tools/podman/blob/main/docs/tutorials/rootless_tutorial.md) or [Docker rootless setup](https://docs.docker.com/engine/security/rootless/). Herald prefers Podman. Set `ENGINE=docker` or `ENGINE=podman` on any secure target to choose explicitly. Use one engine and one user. Each has its own storage.

Run these commands from the repository root.

```sh
bun install --frozen-lockfile --production --ignore-scripts
make secure-check
```

The check builds both images and tests the network namespace, loopback port, Discord HTTPS, privileges, resource limits and SQLite. It uses temporary storage and dummy credentials. Only this check allows a rootful engine. Real launches require rootless mode.

## 2. Invite the bot

1. Create an application and bot in the [Discord developer portal](https://discord.com/developers/applications).
2. Under **Bot → Privileged Gateway Intents**, enable Presence, Server Members and Message Content.
3. Under **General Information**, leave **Interactions Endpoint URL** empty so Herald receives button clicks and menu selections.
4. In **OAuth2 → URL Generator**, choose the `bot` scope. For a first test, grant View Channels, Send Messages, Read Message History and Add Reactions. Open the generated URL to invite Herald to a test server.

Grant more permissions as you need them. For example, renaming members requires Manage Nicknames and a role above the affected members. Review [Discord's permission hierarchy](https://docs.discord.com/developers/topics/permissions) before granting moderation access. Administrator bypasses channel permission overrides.

## 3. Configure Herald

```sh
cp -n .env.example .env
chmod 600 .env
cp -n herald.example.toml herald.toml
```

Edit the existing entries in each file. Git ignores both files. Nonempty shell values take precedence over `.env`.

| File | Setting | Value |
|---|---|---|
| [`.env`](../.env.example) | `DISCORD_TOKEN` | Your application's bot token |
| | `ANTHROPIC_API_KEY` | A dedicated key for Herald. Containers require it. |
| [`herald.toml`](../herald.example.toml) | `monarch_id` | Your Discord user ID, in quotes. Enable Developer Mode and right-click your profile to copy it. |

Leave the dashboard disabled for now. Keep `admin.host` set to `127.0.0.1`.

## 4. Start and verify

```sh
make secure
```

Send `@herald help` in the test channel. Look for 📬 and a private reply. If you see 📭, check your DM settings. This command uses no AI. Try `@herald tell me the name of this server` to verify Claude access.

Press **Ctrl+C** to stop. Herald saves task progress and restores active tasks on the next launch. Stop the current instance before switching modes.

## Run modes

| Dashboard | Rootless container | Native |
|---|---|---|
| As configured, disabled by default | `make secure` | `bun start` |
| Local development with hot reload | `make secure-dev` | `make dev` or `make local` |
| Private HTTPS on your tailnet | `make secure-tailscale` | `make tailscale` |
| **Public internet** via Funnel | `make secure-funnel` | `make funnel` |

Both HTTPS modes require [Discord sign-in](dashboard.md#discord-sign-in). The launcher never publishes Vite through these modes.

**Native modes run generated code with your operating system account's access.** Native installs and hot reload require Node.js 24 and `bun install --frozen-lockfile`. Native installs can use `ant auth login` instead of an API key. The container launcher never mounts your login profile.

For hot reload, open `http://127.0.0.1:5173`. The launcher uses a separate random API port and prints a temporary monarch token. If output is redirected, it prints the location of an owner-only token file instead. The token expires on shutdown.

## Upgrades and backups

Stop Herald before a backup or migration. Keep a copy outside the repository and protect it like a credential.

- **Native storage** lives in `data_root`. Back up the whole directory, including the registry `herald.db`, per-server databases in `guilds/<id>/`, SQLite sidecars and prompt overrides.
- **Container storage** lives in the engine's named volume `herald-data`, mounted at `/data`. Back up this volume using the same engine and user. Monitor disk usage because the volume has no size quota.
- **Moving from native to containers** requires `make secure-import` once, before starting the container. It copies the registry, sidecars and guild directories into an empty volume. The host directory and volume then evolve independently. Skip this step for a fresh installation.

### Upgrading a single-database installation

Choose **one server to inherit all existing data**, including custom tables and private history. Check `db` and `data_root` in your configuration. The legacy file and new registry must have different paths. Replace the sample ID with the destination server ID.

```sh
bun run migrate:guild --guild-id 123456789012345678
```

Herald checks bot access through Discord, creates a sibling `.backup.db` and verifies the new database. It leaves the original in place and refuses to overwrite a destination. Native startup detects an unmigrated legacy file. A container cannot see that host file.

For a container migration, run `make secure-import`, then `HERALD_SAFE_MODE=1 make secure`. On a trusted native installation use `HERALD_SAFE_MODE=1 bun start`. Safe mode skips task restoration but still accepts commands.

Review appointments, channel IDs, custom SQL and task code. Herald disables active tasks tagged for other servers. Literal IDs in code or custom tables need manual review. Restart normally when ready. To roll back, stop Herald and use the previous version with the original file. Changes made after migration stay in the new databases.

## Settings

Use [herald.example.toml](../herald.example.toml) for the full reference. Set `HERALD_CONFIG` to load a different file. Relative paths resolve from the project root.

- **Model and effort** are `claude-haiku-5-5` and `medium` in the example file. Haiku keeps costs low. Pick a stronger model for complex decrees. Dashboard choices override these defaults per server until reset.
- **Blocked channels** in `channels.blocked_by_default` seed a new database once. Use `@herald block #staff` or Server settings for later changes.
- **Inbox retention** defaults to 30 days through `admin.inbox_retention_days`, even if the dashboard is off.
- **Standing instructions** come from [prompt.md](../prompt.md). The shipped instructions tell Claude to keep host details private. For personal instructions, set `prompt` to a private file under the ignored `data/` directory. A server's `guilds/<id>/prompt.md` in active storage replaces the default. Restart after changes. Instructions guide new decrees and cannot override permissions or change existing task code.

## Troubleshooting

- **[Missing memory.max](#missing-memorymax)**. Check cgroup v2 support and systemd delegation for the user running Podman.
- **A task stalls startup.** Start once with `HERALD_SAFE_MODE=1 make secure`. Inspect, fix or cancel the task before restarting normally.
- **A launch was interrupted.** Check `make status` for Tailscale routes and `podman ps` or `docker ps` for leftover containers. Stop `herald-secure` before `herald-network`.
- **The dashboard build is missing.** For a native install, run `make build` after installing the full dependencies. For a container, rerun the launch command to rebuild the image.

### Missing memory.max

If `crun` cannot open `memory.max`, the container runtime could not set the memory limit. A subsequent `tar` broken pipe or connection reset means the importer never started extracting that archive. Keep the original data and the volume. The offline importer uses a per-process address-space limit, so it can copy data without the memory controller. The bot and firewall still need it.

Run both checks on the machine that runs Podman, as the same user as Herald.

```sh
cat /sys/fs/cgroup/cgroup.controllers
cat "/sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers"
```

- **First file missing.** Check that the host uses cgroup v2.
- **First line lacks `memory`.** On Raspberry Pi OS, back up the active [kernel command line file](https://www.raspberrypi.com/documentation/computers/configuration.html#configure-the-kernel-command-line), usually `/boot/firmware/cmdline.txt` (older systems use `/boot/cmdline.txt`). Append [`cgroup_memory=1 cgroup_enable=memory`](https://docs.k3s.io/installation/requirements?os=pi) to the existing single line, separated by a space. Preserve all other boot parameters. Reboot and check again.
- **Only the user service lacks `memory`.** Check [Podman's systemd delegation instructions](https://github.com/podman-container-tools/podman/blob/main/troubleshooting.md). A systemd service override for `user@$(id -u).service` can delegate `memory pids cpu` under `[Service]` with `Delegate=memory pids cpu`. Preserve any other delegated controllers. Restart the user session or reboot.
- **Both include `memory`.** Check `podman info` for the cgroup version and manager. Run from a normal user login with systemd. Avoid changing boot parameters in this case.

Stop any running Herald instance, then run `make secure-check`. Retry `make secure-import` only if you still need to import a stopped installation into an empty volume.
