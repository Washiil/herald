import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/**
 * Where `bun run dev:admin` sends API calls: Herald's admin server, started with admin.enabled. Set
 * HERALD_ADMIN_URL when it listens elsewhere (admin.host set to the Tailscale IP, or another port).
 */
const HERALD = process.env.HERALD_ADMIN_URL || "http://127.0.0.1:8787";

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) => (filename.split(/[/\\]/).includes("node_modules") ? undefined : true),
			},
			// A single-page app: Herald serves build/, and index.html for every page's URL.
			adapter: adapter({ fallback: "index.html" }),
		}),
	],
	server: {
		proxy: {
			"/api": {
				target: HERALD,
				configure: (proxy) => {
					// The event stream must reach the browser as it's written: no buffering, no compression.
					proxy.on("proxyRes", (res) => {
						if (!res.headers["content-type"]?.startsWith("text/event-stream")) return;
						res.headers["cache-control"] = "no-cache, no-transform";
						res.headers["x-accel-buffering"] = "no";
					});
				},
			},
		},
	},
});
