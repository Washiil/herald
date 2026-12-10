import { expect, test } from "bun:test";
import * as discord from "discord.js";
import { currentChain, fromDiscord, inChain, START } from "../runtime/tasks/chain.ts";
import { workScope } from "../util/log.ts";
import {
  acting,
  ConnectionGuardedError,
  connect,
  disconnect,
  installCallbackGuards,
  installConnectionGuard,
  type Requester,
} from "./index.ts";

const COURTIER: Requester = { id: "200000000000000002", role: "courtier", name: "Colden" };
const MONARCH: Requester = { id: "100000000000000001", role: "monarch", name: "Queen" };

/** A gateway that, once connected, calls `onEvent` later from what its connect set up, as a socket's events come. */
class FakeGateway {
  onEvent: () => void = () => {};
  closed = false;
  async connect() {
    setTimeout(() => this.onEvent(), 5);
  }
  async destroy() {
    this.closed = true;
  }
}
/** discord.js's Client, as far as connecting goes: login connects the gateway, and a failed one destroys the client. */
class FakeClient {
  ws = new FakeGateway();
  token: string | null = null;
  async login(token: string) {
    this.token = token;
    try {
      await this.ws.connect();
    } catch (err) {
      await this.destroy();
      throw err;
    }
  }
  async destroy() {
    this.token = null;
    await this.ws.destroy();
  }
}
installConnectionGuard(FakeClient, FakeGateway);

test("no code may log Herald in or out, nor connect or close its gateway: whoever it acts for, and outside anyone's work too", async () => {
  const client = new FakeClient();
  const attempts = [
    () => client.login("t"),
    () => client.destroy(),
    () => client.ws.connect(),
    () => client.ws.destroy(),
    () => FakeClient.prototype.destroy.call(client), // by the class's own method
  ];
  for (const as of [MONARCH, COURTIER, undefined]) {
    for (const attempt of attempts) {
      const run = () => workScope.run("cmd 1", () => attempt());
      await expect(as ? acting.run(as, run) : run()).rejects.toBeInstanceOf(ConnectionGuardedError);
    }
  }
  expect([client.token, client.ws.closed]).toEqual([null, false]);
});

test("Herald's own startup logs in from any context, its gateway connecting in none (nor with Herald's mark), and its shutdown logs out", async () => {
  installCallbackGuards();
  const client = new FakeClient();
  const loggedIn: boolean[] = [];
  const login = client.login.bind(client);
  client.login = (token: string) => {
    loggedIn.push(fromDiscord()); // in no context: what login sets up inherits none
    return login(token);
  };
  const heard: unknown[] = [];
  client.ws.onEvent = () => {
    heard.push([fromDiscord(), currentChain() === START]);
    void client.destroy().catch((err) => heard.push(err.name)); // what a gateway event's listener does is no one's startup
  };
  await acting.run(COURTIER, () => workScope.run("task tx", () => inChain(START, "tx", () => connect(client, "secret"))));
  expect([client.token, loggedIn]).toEqual(["secret", [true]]);
  await new Promise((r) => setTimeout(r, 20));
  expect(heard).toEqual([[true, true], "ConnectionGuardedError"]);
  await acting.run(COURTIER, () => disconnect(client));
  expect([client.token, client.ws.closed]).toEqual([null, true]);
});

test("discord.js's own Client is held the same way: login, destroy, disposing of it, and its gateway's", async () => {
  installConnectionGuard();
  const client = new discord.Client({ intents: [] });
  await expect(client.login("token")).rejects.toBeInstanceOf(ConnectionGuardedError);
  await expect(client.destroy()).rejects.toBeInstanceOf(ConnectionGuardedError);
  await expect(client[Symbol.asyncDispose]()).rejects.toBeInstanceOf(ConnectionGuardedError);
  const gateway = client.ws as unknown as { destroy(): Promise<void>; destroyed: boolean };
  await expect(gateway.destroy()).rejects.toBeInstanceOf(ConnectionGuardedError);
  await expect(discord.Client.prototype.destroy.call(client)).rejects.toBeInstanceOf(ConnectionGuardedError);
  await disconnect(client); // Herald's own shutdown
  expect(gateway.destroyed).toBe(true);
});
