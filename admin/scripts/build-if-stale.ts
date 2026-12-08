/**
 * Builds the admin panel when its sources changed since the last build (or with --force), so a normal
 * `bun start` costs next to nothing. Then checks the build holds none of Herald's own runtime code:
 * the panel imports Herald's API types only, never its modules.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ADMIN = resolve(import.meta.dir, "..");
const BUILD = join(ADMIN, "build");
const STAMP = join(BUILD, ".stamp");
/** What the build depends on: the panel's sources and config, and the API types it shares with Herald. */
const SOURCES = [
	join(ADMIN, "src"),
	join(ADMIN, "static"),
	join(ADMIN, "package.json"),
	join(ADMIN, "vite.config.ts"),
	join(ADMIN, "tsconfig.json"),
	join(ADMIN, "components.json"),
	resolve(ADMIN, "../src/admin/api.ts"),
	resolve(ADMIN, "../bun.lock"),
];
/** Strings that would mean bot code ended up in the browser bundle. */
const FORBIDDEN = ["bun:sqlite", "discord.js", "@anthropic-ai/sdk"];

/** The newest modification time under `path`. */
function newest(path: string): number {
	if (!existsSync(path)) return 0;
	const stat = statSync(path);
	if (!stat.isDirectory()) return stat.mtimeMs;
	return Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => newest(join(path, name))));
}

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}

const force = process.argv.includes("--force");
const built = existsSync(STAMP) ? statSync(STAMP).mtimeMs : 0;
if (!force && built > Math.max(...SOURCES.map(newest))) process.exit(0);

/** Leaves no build behind, says why, and ends: with an error for `admin:build`, but not for `bun start`, so Herald still starts (its panel then says it isn't built). */
function fail(why: string): never {
	rmSync(BUILD, { recursive: true, force: true });
	console.error(`\n!!! ${why}\n!!! The admin panel isn't built.${force ? "" : " Herald starts anyway."}\n`);
	process.exit(force ? 1 : 0);
}

console.log("Building the admin panel…");
const build = Bun.spawnSync([process.execPath, "run", "build"], { cwd: ADMIN, stdout: "inherit", stderr: "inherit" });
if (build.exitCode !== 0) fail("The admin panel didn't build.");

const leaked = files(join(BUILD, "_app"))
	.filter((f) => f.endsWith(".js"))
	.flatMap((f) => {
		const code = readFileSync(f, "utf8");
		return FORBIDDEN.filter((s) => code.includes(s)).map((s) => `${f}: ${s}`);
	});
if (leaked.length) fail(`The admin build contains Herald's runtime code:\n${leaked.join("\n")}`);
writeFileSync(STAMP, new Date().toISOString());
