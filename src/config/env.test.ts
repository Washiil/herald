import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnv, parseEnv } from "./env.ts";

test("parses comments, quotes, export and trailing comments", () => {
  expect(
    parseEnv(`# comment
A=1
export B = two
C="quoted # not a comment"
D='single'
E=value # trailing
F=
bad line`),
  ).toEqual({ A: "1", B: "two", C: "quoted # not a comment", D: "single", E: "value", F: "" });
});

const KEYS = ["HERALD_T_SET", "HERALD_T_REAL", "HERALD_T_BLANK"];
afterEach(() => {
  for (const k of KEYS) delete process.env[k];
});

test("loads a file without overriding real env vars, and treats blanks as unset", () => {
  const path = join(mkdtempSync(join(tmpdir(), "herald-env-")), ".env");
  writeFileSync(path, "HERALD_T_SET=from-file\nHERALD_T_REAL=from-file\nHERALD_T_BLANK=\n");
  process.env.HERALD_T_REAL = "from-shell";
  process.env.HERALD_T_BLANK = "";
  loadEnv(path);
  expect(process.env.HERALD_T_SET).toBe("from-file");
  expect(process.env.HERALD_T_REAL).toBe("from-shell");
  expect("HERALD_T_BLANK" in process.env).toBe(false);
});

test("launcher settings honor nonempty shell overrides without exporting file values", () => {
  const path = join(mkdtempSync(join(tmpdir(), "herald-launch-env-")), ".env");
  writeFileSync(path, 'HERALD_T_SET="a # b" # keep the quoted hash\nHERALD_T_BLANK= # unset\nHERALD_T_REAL=file\n');
  const env = { HERALD_T_SET: "", HERALD_T_REAL: "shell" };
  loadEnv(path, env);
  expect(env).toEqual({ HERALD_T_SET: "a # b", HERALD_T_REAL: "shell" });
  expect(process.env.HERALD_T_SET).toBeUndefined();
});
