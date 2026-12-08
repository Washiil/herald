/**
 * The built panel's files: cached by the browser for as long as they can be, and sent precompressed when
 * the build left a compressed copy beside them (admin/scripts/build-if-stale.ts writes .br and .gz).
 */
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";

/** SvelteKit's hashed assets: a changed file gets a new name, so a copy is good forever. */
const IMMUTABLE = "/_app/immutable/";
const FOREVER = "public, max-age=31536000, immutable";
/** index.html (and anything not hashed) is checked each time, so a new build shows on the next load. */
const CHECK = "no-cache";

/** The encodings precompressed copies may exist in, best first, with each copy's suffix. */
const ENCODINGS = [
  { name: "br", suffix: ".br" },
  { name: "gzip", suffix: ".gz" },
] as const;
export type Encoding = (typeof ENCODINGS)[number]["name"];

/**
 * The best of `available` (in ENCODINGS' order) that an Accept-Encoding header allows, or null to send the
 * file as it is. "q=0" refuses an encoding, and "*" stands for any not named.
 */
export function pickEncoding(accept: string | null, available: readonly Encoding[]): Encoding | null {
  const weights = new Map<string, number>();
  for (const part of (accept ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    weights.set(name, q ? Number(q.slice(2)) || 0 : 1);
  }
  const allows = (name: string) => (weights.get(name) ?? weights.get("*") ?? 0) > 0;
  return ENCODINGS.map((e) => e.name).find((name) => available.includes(name) && allows(name)) ?? null;
}

/**
 * A file under `root`, or index.html for anything else (the panel routes in the browser). Nothing outside
 * `root` is ever served.
 */
export async function serveStatic(root: string, index: string, pathname: string, accept: string | null): Promise<Response> {
  const path = within(root, pathname);
  const file = path && (await isFile(path)) ? path : index;
  const headers: Record<string, string> = {
    "content-type": Bun.file(file).type,
    "cache-control": file !== index && pathname.startsWith(IMMUTABLE) ? FOREVER : CHECK,
    vary: "accept-encoding",
  };
  const available: Encoding[] = [];
  for (const { name, suffix } of ENCODINGS) if (await isFile(file + suffix)) available.push(name);
  const encoding = pickEncoding(accept, available);
  if (!encoding) return new Response(Bun.file(file), { headers });
  const suffix = ENCODINGS.find((e) => e.name === encoding)!.suffix;
  return new Response(Bun.file(file + suffix), { headers: { ...headers, "content-encoding": encoding } });
}

const isFile = (path: string) =>
  stat(path)
    .then((s) => s.isFile())
    .catch(() => false);

/** The file a URL path names under `root`, or null if it's malformed or would lead outside it. */
function within(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const path = resolve(root, `.${decoded}`);
  return path.startsWith(root + sep) ? path : null;
}
