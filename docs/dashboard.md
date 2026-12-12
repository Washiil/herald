# Dashboard

[Herald](../README.md) · [Run modes](setup.md#run-modes) · [Discord sign-in](#discord-sign-in) · [Studio](#studio)

The dashboard is optional. It can change live code, so keep the plain HTTP listener on loopback. Choose local token access or Discord sign-in over HTTPS.

## Local token access

1. Generate a token with `openssl rand -hex 32`. Paste it into the existing `HERALD_ADMIN_TOKEN` entry in `.env`. Leave the Discord login settings empty.
2. Set `enabled = true` under the existing `[admin]` heading in `herald.toml`. Keep `host = "127.0.0.1"`.
3. Restart Herald and open [the local dashboard](http://127.0.0.1:8787). This token grants monarch access.

To sign in as a courtier locally, pair `admin.courtier_login` with a distinct `HERALD_ADMIN_COURTIER_TOKEN` of at least 24 characters. The account needs an active appointment. For a read-only preview, the monarch can choose **View as** on a courtier’s profile instead.

## Discord sign-in

Use this mode for remote access. Herald disables both token logins when Discord is configured. A partial configuration stops startup when the dashboard is enabled.

1. Enable MagicDNS and HTTPS certificates in Tailscale. Find the device’s DNS name. Replace the example origin below with its HTTPS origin, including a nonstandard port if needed.
2. In the [Discord developer portal](https://discord.com/developers/applications), open **OAuth2**. Register the exact redirect `https://herald.your-tailnet.ts.net/api/auth/discord/callback`. Copy the client ID and put the client secret in `DISCORD_CLIENT_SECRET` in `.env`.
3. Edit the existing sections in `herald.toml`.

   ```toml
   [admin]
   enabled = true
   host = "127.0.0.1"
   public_url = "https://herald.your-tailnet.ts.net"

   [admin.discord]
   client_id = "123456789012345678"
   scopes = ["identify"]
   ```

4. Stop the current instance. Run `make status` to inspect existing routes, then `make secure-tailscale` for private access. Visit the configured HTTPS origin and sign in with Discord.

**Funnel makes the login page public.** Review every server’s court first. Use `make secure-funnel` only when you intend to expose the dashboard to the internet. Funnel accepts ports 443, 8443 and 10000. Keep the callback and `public_url` in sync.

Serve reuses an exact private route to Herald. Funnel temporarily removes that route and restores it on graceful shutdown. Conflicts or an existing public route stop startup. Use `TS_SUDO=1` if only the Tailscale changes require elevation. After a forced exit check `make status`. Never publish the Vite development server or the plain HTTP listener directly.

## Access and sessions

- The **monarch** can see every server, manage workers and edit any task. The Guilds page remains available when workers are stopped.
- **Courtiers** need membership and an appointment in a running server. They can read its inbox, logs, usage and everyone’s task code. They can change their own tasks and Studio sessions and use paid AI tools. The server checks access on each request. Dismissal ends access to that server and cancels their tasks.
- **View as** shows the monarch a courtier’s read-only view. Each tab keeps its server and viewing identity in the URL. Check the server name in the sidebar before editing.

Sessions last seven days or until logout or restart. Discord login uses PKCE, a one-use ten-minute state and secure cookies. Herald requests only `identify` by default and attempts to revoke the Discord access token immediately after reading the profile.

Sign-in attempts are limited per route to 15 per address and 120 total per minute. Five failed local tokens trigger increasing waits. A local reverse proxy should append the real client IP last in `X-Forwarded-For`. Herald trusts that header only for loopback peers. Treat logs containing addresses and Discord IDs as private.

## Find your way around

Press **Ctrl/⌘ K** to find a page, person, task or server.

| Page | What to do there |
|---|---|
| Overview and Usage | Check health, active tasks, recent failures and estimated Claude costs by day, model or person. |
| Users and Inbox | Review notes, statuses, routed DMs and mentions for the selected server. |
| Decrees and Logs | Inspect the code a request ran, its outcome and cost, or follow live task output. |
| Tasks | Inspect triggers, runs and state. Saving code here updates the live task. If setup fails, the previous code stays active. |
| Ask | Ask questions about server data. Queries run read-only with a five-second timeout. Courtiers’ queries exclude Studio sessions and chats. |
| Server settings | Manage the court, permissions, blocked channels, model and effort. Changes apply to this server. |
| Guilds | Start, stop or restart individual workers. A stopped worker stays stopped across restarts and retains its data. |

## Studio

Open **New task** or **Open in Studio** on an existing task. Drafts autosave separately from the running task. A session keeps its owner even when the monarch opens it. Courtiers always use the server’s model and effort.

1. **Chat** with Claude or edit the code directly. Claude can look up server resources and task details. Each reply shows its cost.
2. **Compare** versions with **View diff**. If you edited while Claude responded, choose **Apply** to use the suggestion. **Restore** brings a previous version back into the editor.
3. **Deploy** with **Start task** or **Update task**. Resolve any conflicting live edits first. If setup fails, Herald discards a new task or restores the previous code. **Start again** creates a new task after one has ended.
4. **Run** shows activity, state and errors. **Edit state** applies JSON changes to the live task independently of the draft. **Send to chat** includes the error and preceding log lines.

**Ctrl/⌘ Enter** sends from any pane, **Esc** stops a reply and **Ctrl/⌘ S** saves the draft. Deleting a session leaves its task intact.
