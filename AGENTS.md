# Working on Herald

Herald runs Claude-generated discord.js code. Treat the identity of the requester, the server they selected and the owner of any saved code as separate concerns. A dashboard login alone grants no access to a server.

## Development loop

Use Bun 1.4.5 and Node.js 24 from the project root. The root and `admin/` workspaces share `bun.lock`.

```sh
bun install --frozen-lockfile
bun test --no-env-file src/fleet/fleet.test.ts  # example focused test
make test                                      # full test suite without .env
bun run check                                  # TypeScript, Biome, tests and Svelte checks
bun run admin:build                            # production bundle and compression
bun audit                                      # dependency advisories
```

The last three commands match CI after installation. Use `bun run format` for safe fixes in `src/`. Match the surrounding tab indentation in `admin/`.

Use temporary databases, fake Discord events and `src/ai/fake-claude.ts` for tests. `make secure-check` exercises disposable container storage and contacts Discord's HTTPS gateway without signing in. The regular launch commands, including `make dev`, connect to Discord and can restore saved tasks. Keep local credentials, prompts and databases out of commits and build contexts.

## Follow a request

1. `src/index.ts` starts the client, supervisor and dashboard. `src/launch.ts` manages Vite and Tailscale. `src/secure.ts` runs on the host and passes container settings over stdin to `src/container.ts`.
2. `src/fleet/host.ts` supervises one worker per guild. `dm.ts` routes each DM explicitly. `adapter.ts` reconstructs discord.js objects and `broker.ts` checks worker requests against host-observed resources. Exercise the fleet tests when changing the pinned discord.js version.
3. `src/fleet/worker.ts` opens that guild's database and installs the hooks in `src/bot/hooks.ts`. `src/bot/router.ts` checks the requester, built-ins, task commands and decrees. Preserve the checks that distinguish real Discord events from events emitted by generated code.
4. `src/agent/` builds context and runs the tool loop. `src/ai/` handles Claude, usage and pricing. `src/runtime/` supplies the execution context, task lifecycle, memory and statuses. `src/court/` enforces permissions across asynchronous calls.

## Change the bot

- **Built-ins** belong in a topic module in `src/builtins/`. Register them in `index.ts`. Help and reserved task phrases derive from that list. Test bare words, aliases, permissions and fallthrough to Claude.
- **Claude tools** use `ToolDef` in `src/agent/tools/`. Register the tool in that directory's `index.ts`, set `monarchOnly` where appropriate and update `src/agent/prompt.ts`. Fence quoted input with `src/util/fence.ts`. The monarch's standing instructions in `prompt.md` are separate from the built-in prompt.
- **Generated code** uses `HeraldCtx` in `src/runtime/ctx.ts`. Check `restrictForCourtier`, update the prompt and mirror changes in `src/admin/editor/herald-env.d.ts`. Test setup failures, cancellation and restoration when changing task behavior. Preserve task ownership and decree-chain restrictions across edits and restarts.
- **Events and attachments** use `INTENTS` in `src/discord/client.ts`, `TaskManager.emitHerald` for internal events and `READERS` in `src/discord/attachments.ts`. Keep downloads bounded. Document privileged intents in the setup guide.
- **Permissions** use stable keys in `src/court/powers.ts`. Anchor route patterns and capture the affected member, guild, role or channel where required. Check the default allowlist in `rest-guard.ts`, blocked channels and `BLOCKED_CODE` in `code-guard.ts`. Test both permitted and refused calls. In-process guards cannot contain deliberately hostile code.
- **Storage** lives in `src/db/`. Append migrations without changing shipped steps. Update row types in `schema.ts`, the `Store` and fresh database seeds as needed. Test upgrades and fresh installs. Guild paths, registry state and legacy import live in `src/fleet/storage.ts`.
- **Settings and models** span `src/config/schema.ts`, `src/config/index.ts`, `herald.example.toml` and `.env.example`. Keep secrets in the environment. Update both `MODELS` and `PRICES` in `src/ai/pricing.ts` when changing model choices.

## Change the dashboard

- The host handles sessions, fleet controls and forwarding in `src/fleet/panel.ts`. Register worker actions in `WORKER_ACTIONS` and `WorkerAction`. Guild endpoints belong in `src/admin/routes/`. Register them in `ROUTES` and share request and response types through `src/admin/api.ts`. The browser imports only types from that module via `$api`.
- Use `route`, `pathParam` and `takes<Request>()` for validation. Reads default to the court and mutations to the monarch. For a courtier mutation, check ownership in `src/admin/court.ts` and update `COURT_CHANGES` in `src/admin/admin.test.ts`. Test read-only impersonation and loss of access. Keep panel-only SQL in `src/admin/queries.ts`.
- Add pages under `admin/src/routes/(app)/`. Register navigation in `admin/src/lib/nav.ts`, queries in `queries.ts` and invalidations in `live.svelte.ts`. Use the guild URL helpers in `guild.ts`. Match visible controls to server permissions with `CanChange` and `MonarchOnly`.
- Studio lookups in `src/admin/ai/studio-tools.ts` should be read-only and bounded. Keep `LOOKUPS` and `LOOKUP_NOTE` aligned. Build guidance lives in `src/admin/ai/studio.ts`. Coordinate deployment checks, execution and temporary pane views in `admin/src/lib/studio/` with the corresponding components in `admin/src/lib/components/studio/`.
