/**
 * The admin API's request and response shapes, shared with the panel (the SvelteKit app in admin/).
 * Types only: importing this pulls no bot code into the panel's bundle.
 */
import type { EventType, HeraldEvents } from "../util/events.ts";

/** Every error response's body. `issues` lists what was wrong with a request body that failed validation. */
export interface ApiError {
  error: string;
  issues?: { path: (string | number)[]; message: string }[];
}

/** POST /api/login */
export interface LoginRequest {
  token: string;
}

/** POST /api/login (which also sets the session cookie) and GET /api/session; without a session both answer 401. */
export interface SessionResponse {
  authenticated: true;
}

/** GET /api/health */
export interface HealthResponse {
  /** Whether Herald is logged in to Discord. */
  ready: boolean;
  /** The gateway's heartbeat round trip, in ms (-1 until the first heartbeat). */
  pingMs: number;
  uptimeSeconds: number;
  /** The process's resident memory, in bytes. */
  memoryBytes: number;
  guilds: number;
}

/** One message of GET /api/events (a server-sent event stream): a bus event, numbered and stamped when the panel saw it. */
export type AdminEvent = { [K in EventType]: { seq: number; at: number; type: K; data: HeraldEvents[K] } }[EventType];
