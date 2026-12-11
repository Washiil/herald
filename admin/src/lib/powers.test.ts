import { expect, test } from "bun:test";
import type { PowerInfo } from "$api";
import { powerLabels, powersRead, withPower } from "./powers.ts";

const power = (key: string, label: string, warning: string | null = null): PowerInfo => ({ key, label, summary: "", about: "", warning });
const offered = [power("delete-messages", "Delete messages"), power("kick", "Kick members"), power("roles", "Manage roles", "It has no ceiling.")];

test("a power checked or unchecked gives the whole list Herald stores, in the registry's order, whatever order it was checked in", () => {
	expect(withPower(offered, [], "roles", true)).toEqual(["roles"]);
	expect(withPower(offered, ["roles"], "delete-messages", true)).toEqual(["delete-messages", "roles"]);
	expect(withPower(offered, ["delete-messages", "roles"], "delete-messages", false)).toEqual(["roles"]);
	expect(withPower(offered, ["kick"], "kick", true)).toEqual(["kick"]); // checked again: once
	// A key the registry no longer knows, kept in Herald's list, goes with the next change, as Herald ignores it anyway.
	expect(withPower(offered, ["summon-dragons", "kick"], "roles", true)).toEqual(["kick", "roles"]);
});

test("a courtier's powers read by label, in the registry's order, or as none", () => {
	expect(powerLabels(offered, ["roles", "kick", "summon-dragons"])).toEqual(["Kick members", "Manage roles"]);
	expect(powersRead(offered, ["roles", "delete-messages"])).toBe("Delete messages, Manage roles");
	expect(powersRead(offered, [])).toBe("No extra powers");
	expect(powersRead(offered, ["summon-dragons"])).toBe("No extra powers");
});
