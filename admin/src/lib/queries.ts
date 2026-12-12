/**
 * Every query the panel makes, keyed in one place, so pages and the live event stream (which marks
 * them stale) agree on keys. Add an endpoint here, then use it with createQuery(() => queries.x()).
 */
import { infiniteQueryOptions, queryOptions } from "@tanstack/svelte-query";
import type {
	BlockedChannelsResponse,
	BotResponse,
	CommandStatus,
	DecreeDetail,
	DecreesResponse,
	FleetOverviewResponse,
	FleetResponse,
	GuildsResponse,
	Health,
	HandledAs,
	TaskDetail,
	InboxResponse,
	MemberMatch,
	ModelSettings,
	LogsResponse,
	OverviewResponse,
	PowersResponse,
	ProvidersResponse,
	StudioSessionDetail,
	StudioSessionsResponse,
	TasksResponse,
	UsageResponse,
	UserDetail,
	UsersResponse,
} from "$api";
import { api, withQuery } from "./api.ts";
import { guildId } from "./guild.ts";

/** Everyone Herald knows (the latest seen, at most a thousand), and whether there were more. */
const fetchUsers = ({ signal }: { signal: AbortSignal }) => api.get<UsersResponse>("/api/users", { signal });

/** Query keys, by what they cover. A key prefixes every query about that topic. */
export const keys = {
	overview: ["overview"],
	usage: ["usage"],
	users: ["users"],
	inbox: ["inbox"],
	decrees: ["decrees"],
	tasks: ["tasks"],
	channels: ["channels"],
	logs: ["logs"],
	settings: ["settings"],
	members: ["members"],
	studio: ["studio"],
	guilds: ["guilds"],
	powers: ["powers"],
	fleet: ["fleet"],
} as const;

export type Topic = keyof typeof keys;

/** How many rows a "Load more" page brings. */
export const PAGE_SIZE = 50;

/** A usage range as Herald takes it: the last N days, or two days (YYYY-MM-DD, both included), in Herald's own time zone. */
export type UsageRange = { days: number } | { from: string; to: string };

export interface InboxFilter {
	userId?: string;
	isDm?: boolean;
	handledAs?: HandledAs;
}

/**
 * A list Herald pages with a `before` cursor: each page asks for rows before the last one shown, and a
 * short page means there's no more.
 */
function paged<Row>(key: readonly unknown[], path: string, params: Record<string, string | number | boolean | undefined>, cursor: (row: Row) => number) {
	return infiniteQueryOptions({
		queryKey: key,
		queryFn: ({ pageParam, signal }) => api.get<Row[]>(withQuery(path, { ...params, before: pageParam, limit: PAGE_SIZE }), { signal }),
		initialPageParam: undefined as number | undefined,
		getNextPageParam: (last: Row[]) => (last.length < PAGE_SIZE ? undefined : cursor(last.at(-1)!)),
	});
}

/**
 * How often a list of servers is fetched again: every `ms`; every 2s while a worker is starting, which takes moments; and
 * every 5s while the open server's isn't running (`watchOpen`), or is left out (a courtier's list leaves out a server
 * that's restarting), so its pages come back soon after it does.
 */
function pollFleet(servers: FleetResponse | undefined, ms: number, watchOpen = false): number {
	if (servers?.some((s) => s.status === "starting")) return 2000;
	if (watchOpen && servers && guildId && servers.find((s) => s.id === guildId)?.status !== "running") return 5000;
	return ms;
}

export const queries = {
	/** The ways to sign in besides the token. The login page asks, with no session, and the answer only changes when Herald restarts. */
	providers: () =>
		queryOptions({
			queryKey: ["providers"],
			queryFn: ({ signal }) => api.get<ProvidersResponse>("/api/auth/providers", { signal }),
			staleTime: Number.POSITIVE_INFINITY,
		}),
	/** Herald's name and picture on Discord, for the brand. Needs no session; a new picture shows after a reload. */
	bot: () =>
		queryOptions({
			queryKey: ["bot"],
			queryFn: ({ signal }) => api.get<BotResponse>("/api/bot", { signal }),
			staleTime: Number.POSITIVE_INFINITY,
		}),
	fleetHealth: () =>
		queryOptions({
			queryKey: [...keys.fleet, "health"],
			queryFn: ({ signal }) => api.get<Health>("/api/fleet/health", { signal }),
			refetchInterval: 15_000,
		}),
	overview: () => queryOptions({ queryKey: keys.overview, queryFn: ({ signal }) => api.get<OverviewResponse>("/api/overview", { signal }) }),
	usage: (range: UsageRange) =>
		queryOptions({
			queryKey: [...keys.usage, range],
			queryFn: ({ signal }) => api.get<UsageResponse>(withQuery("/api/usage", range), { signal }),
		}),
	/** The users list, with whether it was cut short (the Users page says so). */
	userList: () => queryOptions({ queryKey: keys.users, queryFn: fetchUsers }),
	/** Just its people, for the pages that look names up in it. */
	users: () => queryOptions({ queryKey: keys.users, queryFn: fetchUsers, select: (r) => r.users }),
	user: (id: string) =>
		queryOptions({ queryKey: [...keys.users, id], queryFn: ({ signal }) => api.get<UserDetail>(`/api/users/${id}`, { signal }) }),
	/** The powers the monarch may grant a courtier, from Herald's own list: it changes only with Herald. */
	powers: () =>
		queryOptions({
			queryKey: keys.powers,
			queryFn: ({ signal }) => api.get<PowersResponse>("/api/powers", { signal }),
			select: (r) => r.powers,
			staleTime: Number.POSITIVE_INFINITY,
		}),
	inbox: (filter: InboxFilter) => paged<InboxResponse[number]>([...keys.inbox, filter], "/api/inbox", { ...filter }, (m) => m.id),
	/** Every decree, or just those with `status`. */
	decrees: (status?: CommandStatus) => paged<DecreesResponse[number]>([...keys.decrees, { status }], "/api/decrees", { status }, (d) => d.id),
	decree: (id: number) =>
		queryOptions({ queryKey: [...keys.decrees, id], queryFn: ({ signal }) => api.get<DecreeDetail>(`/api/decrees/${id}`, { signal }) }),
	tasks: () => queryOptions({ queryKey: keys.tasks, queryFn: ({ signal }) => api.get<TasksResponse>("/api/tasks", { signal }) }),
	task: (id: string) =>
		queryOptions({ queryKey: [...keys.tasks, id], queryFn: ({ signal }) => api.get<TaskDetail>(`/api/tasks/${id}`, { signal }) }),
	blockedChannels: () =>
		queryOptions({
			queryKey: [...keys.channels, "blocked"],
			queryFn: ({ signal }) => api.get<BlockedChannelsResponse>("/api/channels/blocked", { signal }),
		}),
	modelSettings: () =>
		queryOptions({
			queryKey: [...keys.settings, "model"],
			queryFn: ({ signal }) => api.get<ModelSettings>("/api/settings/model", { signal }),
		}),
	/** People to appoint, by name, mention or id. */
	members: (q: string) =>
		queryOptions({
			queryKey: [...keys.members, q],
			queryFn: ({ signal }) => api.get<MemberMatch[]>(withQuery("/api/members", { q }), { signal }),
			enabled: q.trim().length > 0,
			staleTime: 30_000,
		}),
	/**
	 * The servers the signed-in user may open, with how each one's worker is doing: the host's, the same in every server.
	 * Polled, as a worker stops, starts or crashes without the open server's event stream saying so.
	 */
	fleet: () =>
		queryOptions({
			queryKey: keys.fleet,
			queryFn: ({ signal }) => api.get<FleetResponse>("/api/fleet", { signal }),
			refetchInterval: (query) => pollFleet(query.state.data, 30_000, true),
		}),
	/** Every server with its worker's health and summary: the monarch's Guilds page. */
	fleetOverview: () =>
		queryOptions({
			queryKey: [...keys.fleet, "overview"],
			queryFn: ({ signal }) => api.get<FleetOverviewResponse>("/api/fleet/overview", { signal }),
			refetchInterval: (query) => pollFleet(query.state.data, 10_000),
		}),
	/** The servers Herald is in, as the open server's worker knows them (the Studio's picker). */
	guilds: () =>
		queryOptions({
			queryKey: keys.guilds,
			queryFn: ({ signal }) => api.get<GuildsResponse>("/api/guilds", { signal }),
			staleTime: 10 * 60_000, // Herald seldom joins or leaves a server
		}),
	/** The Studio's sessions, touched last first: stale at once, as drafts and titles save all the time without telling it. */
	studioSessions: () =>
		queryOptions({
			queryKey: [...keys.studio, "sessions"],
			queryFn: ({ signal }) => api.get<StudioSessionsResponse>("/api/studio/sessions", { signal }),
			staleTime: 0,
		}),
	/** A Studio session with its draft and chat: always fetched afresh when opened, since the draft saves as it's typed. */
	studioSession: (id: number) =>
		queryOptions({
			queryKey: [...keys.studio, "sessions", id],
			queryFn: ({ signal }) => api.get<StudioSessionDetail>(`/api/studio/sessions/${id}`, { signal }),
			refetchOnMount: "always",
			refetchOnWindowFocus: false,
		}),
	/** The log lines from before the page opened; newer ones arrive on the event stream. */
	logs: () =>
		queryOptions({
			queryKey: keys.logs,
			queryFn: ({ signal }) => api.get<LogsResponse>("/api/logs", { signal }),
			staleTime: Number.POSITIVE_INFINITY,
		}),
};
