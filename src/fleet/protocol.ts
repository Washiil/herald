import type { Config } from "../config/index.ts";
import type { Operation, Packet } from "./adapter.ts";
export type Init = Pick<Config, "model" | "effort" | "monarchId" | "safeMode" | "logLevel" | "blockedByDefault"> & {
  kind: "init";
  ready: Packet;
  guild: Packet;
  path: string;
  prompt: string;
  retention: number;
  key: string;
  ai: string;
};
export type ToWorker =
  | Init
  | { kind: "event"; packet: Packet }
  | { kind: "result"; id: number; value?: unknown; error?: string; code?: number }
  | { kind: "stop" }
  | { kind: "ping" };
export type ToHost =
  | { kind: "call"; id: number; op: Operation }
  | { kind: "ready"; port: number }
  | { kind: "pong" }
  | { kind: "stopped" }
  | { kind: "failed"; error: string };
