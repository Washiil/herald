/**
 * Probes, for context-guard.test.ts, of every API generated code can reach that calls code back later: each registers a
 * callback from inside the running async context and has the API call it later, as it does (`outside` runs something
 * from no context at all, as Discord's gateway or Bun itself would). Run as a script (`bun src/court/context-probes.ts`),
 * in a process with none of Herald's guards, it reports which of them lose the context on this Bun, and the globals there
 * are, so the test can check every one is accounted for.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { REST } from "discord.js";

/** A probe: registers `done` to be called later through one API. `outside` runs `fn` from no context. */
export type Probe = (done: () => void, outside: (fn: () => void) => void) => void | Promise<void>;

/** A worker that posts one message to whoever made it. */
const workerUrl = () => URL.createObjectURL(new Blob(["postMessage(1)"], { type: "application/javascript" }));
/** A WebSocket server, local, for the WebSocket probe: it answers each message. */
function echoServer() {
  return Bun.serve({
    port: 0,
    fetch: (req, server) => (server.upgrade(req) ? undefined : new Response("no")),
    websocket: {
      message: (ws, m) => {
        ws.send(m);
      },
    },
  });
}

export const PROBES: Record<string, Probe> = {
  "AbortSignal.timeout addEventListener": (done) => AbortSignal.timeout(5).addEventListener("abort", done),
  "AbortSignal.timeout onabort": (done) => {
    AbortSignal.timeout(5).onabort = done;
  },
  "AbortSignal.any": (done, outside) => {
    const c = new AbortController();
    AbortSignal.any([c.signal]).addEventListener("abort", done);
    setTimeout(() => outside(() => c.abort()), 5);
  },
  "AbortController aborted from outside": (done, outside) => {
    const c = new AbortController();
    c.signal.addEventListener("abort", done, { once: true });
    setTimeout(() => outside(() => c.abort()), 5);
  },
  "EventTarget dispatched from outside": (done, outside) => {
    const t = new EventTarget();
    t.addEventListener("x", done);
    setTimeout(() => outside(() => t.dispatchEvent(new Event("x"))), 1);
  },
  "EventTarget handleEvent object": (done, outside) => {
    const t = new EventTarget();
    t.addEventListener("x", { handleEvent: done });
    setTimeout(() => outside(() => t.dispatchEvent(new Event("x"))), 1);
  },
  "global dispatchEvent": (done, outside) => {
    const listener = () => {
      removeEventListener("heraldprobe", listener);
      done();
    };
    addEventListener("heraldprobe", listener);
    setTimeout(() => outside(() => (globalThis as unknown as EventTarget).dispatchEvent(new Event("heraldprobe"))), 1);
  },
  "MessageChannel onmessage": (done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(1);
  },
  "MessageChannel addEventListener, posted from outside": (done, outside) => {
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener("message", () => {
      port1.close();
      done();
    });
    port1.start();
    outside(() => port2.postMessage(1));
  },
  "structuredClone-transferred MessagePort": (done) => {
    const { port1, port2 } = new MessageChannel();
    const moved = structuredClone(port1, { transfer: [port1] });
    moved.onmessage = () => {
      moved.close();
      done();
    };
    port2.postMessage(1);
  },
  "BroadcastChannel onmessage": (done) => {
    const a = new BroadcastChannel("heraldprobe");
    const b = new BroadcastChannel("heraldprobe");
    a.onmessage = () => {
      a.close();
      b.close();
      done();
    };
    b.postMessage(1);
  },
  "BroadcastChannel addEventListener": (done) => {
    const a = new BroadcastChannel("heraldprobe2");
    const b = new BroadcastChannel("heraldprobe2");
    a.addEventListener("message", () => {
      a.close();
      b.close();
      done();
    });
    b.postMessage(1);
  },
  "Worker onmessage": (done) => {
    const w = new Worker(workerUrl());
    w.onmessage = () => {
      w.terminate();
      done();
    };
  },
  "Worker addEventListener": (done) => {
    const w = new Worker(workerUrl());
    w.addEventListener("message", () => {
      w.terminate();
      done();
    });
  },
  "WebSocket onopen and onmessage": (done) => {
    const server = echoServer();
    const ws = new WebSocket(`ws://localhost:${server.port}`);
    ws.onopen = () => ws.send("hi");
    ws.onmessage = () => {
      ws.close();
      server.stop(true);
      done();
    };
  },
  "fetch body read": (done) => {
    void new Response("hi").body!.getReader().read().then(done);
  },
  "ReadableStream pull": (done) => {
    void new ReadableStream({
      pull(c) {
        c.close();
        done();
      },
    })
      .getReader()
      .read();
  },
  "WritableStream write": (done) => {
    void new WritableStream({ write: done }).getWriter().write(1);
  },
  "TransformStream transform": (done) => {
    const t = new TransformStream({ transform: done });
    void t.writable.getWriter().write(1);
    void t.readable.getReader().read();
  },
  "HTMLRewriter element": (done) => {
    void new HTMLRewriter().on("p", { element: done }).transform(new Response("<p>x</p>")).text();
  },
  PerformanceObserver: (done) => {
    const o = new PerformanceObserver(() => {
      o.disconnect();
      done();
    });
    o.observe({ entryTypes: ["mark"] });
    performance.mark("heraldprobe");
  },
  queueMicrotask: (done) => queueMicrotask(done),
  "Promise resolved from outside": (done, outside) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    void promise.then(done);
    setTimeout(() => outside(() => resolve()), 1);
  },
  setTimeout: (done) => void setTimeout(done, 1),
  "setTimeout unref'd": (done) => void setTimeout(done, 1).unref(),
  setInterval: (done) => {
    const i = setInterval(() => {
      clearInterval(i);
      done();
    }, 1);
  },
  setImmediate: (done) => void setImmediate(done),
  "Atomics.waitAsync": (done) => {
    const result = Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    void (result.async ? result.value.then(done) : done());
  },
  FinalizationRegistry: async (done) => {
    const registry = new FinalizationRegistry(done);
    (() => registry.register({}, 1))();
    for (let i = 0; i < 20; i++) {
      Bun.gc(true);
      await Bun.sleep(5);
    }
  },
  "EventEmitter emitted from outside": (done, outside) => {
    const e = new EventEmitter();
    e.once("x", done);
    setTimeout(() => outside(() => e.emit("x")), 1);
  },
  "process event emitted from outside": (done, outside) => {
    const listener = () => {
      process.off("heraldprobe", listener);
      done();
    };
    process.on("heraldprobe", listener);
    setTimeout(() => outside(() => process.emit("heraldprobe" as "exit")), 1);
  },
  "discord.js REST event emitted from outside": (done, outside) => {
    const rest = new REST();
    (rest as unknown as EventEmitter).once("heraldprobe", done);
    setTimeout(() => outside(() => (rest as unknown as EventEmitter).emit("heraldprobe")), 1);
  },
};

/** What a probe's callback saw: the context it was registered in, another, or it wasn't called in time. */
export type Seen = "KEPT" | "LOST" | "NEVER";

/**
 * Runs every probe, each inside `enter` (which sets the context), and says for each what its callback saw, as `check`
 * judges it there. `outside` runs from no context.
 */
export async function runProbes(
  enter: <T>(fn: () => T) => T,
  check: (name: string) => boolean,
  outside: (fn: () => void) => void,
  waitMs = 1000,
): Promise<Record<string, Seen>> {
  const seen: Record<string, Seen> = {};
  for (const [name, probe] of Object.entries(PROBES)) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        seen[name] ??= "NEVER";
        resolve();
      }, waitMs);
      enter(() =>
        probe(() => {
          seen[name] ??= check(name) ? "KEPT" : "LOST";
          clearTimeout(timer);
          resolve();
        }, outside),
      );
    });
  }
  return seen;
}

if (import.meta.main) {
  const als = new AsyncLocalStorage<string>();
  const seen = await runProbes(
    (fn) => als.run("probe", fn),
    () => als.getStore() === "probe",
    (fn) => als.exit(fn),
  );
  console.log(JSON.stringify({ seen, globals: Object.getOwnPropertyNames(globalThis) }));
  process.exit(0);
}
