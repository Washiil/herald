/**
 * Builds the admin panel when its sources changed since the last build (or with --force), so a normal
 * `bun start` costs next to nothing. Then checks the build holds none of Herald's own runtime code:
 * the panel imports Herald's API types only, never its modules.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const ADMIN = resolve(import.meta.dir, "..");
const BUILD = join(ADMIN, "build");
const STAMP = join(BUILD, ".stamp");
/** What the build depends on: the panel's sources and config, and the API types it shares with Herald. */
const SOURCES = [
	import.meta.path,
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

/** Files worth compressing, and the smallest worth it: Herald sends the .br or .gz copy when the browser takes it. */
const COMPRESSIBLE = new Set([".js", ".css", ".html", ".json", ".svg", ".txt", ".map"]);
const MIN_COMPRESS_BYTES = 1024;
/** Brotli at 9 compresses the whole build in about 1.5s; at 11 (the most) it took over 20s, on every changed build. */
const BROTLI_QUALITY = 9;

/** Writes a .gz and a .br copy beside each compressible file of the build, and says how long it took. */
function precompress(): void {
	const started = performance.now();
	let count = 0;
	for (const file of files(BUILD)) {
		if (!COMPRESSIBLE.has(extname(file)) || statSync(file).size < MIN_COMPRESS_BYTES) continue;
		const content = readFileSync(file);
		writeFileSync(`${file}.gz`, Bun.gzipSync(content, { level: 9 }));
		writeFileSync(`${file}.br`, brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } }));
		count++;
	}
	console.log(`Compressed ${count} files in ${((performance.now() - started) / 1000).toFixed(1)}s.`);
}

const force = process.argv.includes("--force");
const built = existsSync(STAMP) ? statSync(STAMP).mtimeMs : 0;
if (!force && existsSync(join(BUILD, "index.html")) && built > Math.max(...SOURCES.map(newest))) process.exit(0);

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
precompress();
writeFileSync(STAMP, new Date().toISOString());
