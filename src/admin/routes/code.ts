import { z } from "zod";
import type { ValidateResponse } from "../api.ts";
import { codeSchema, validateCode } from "../code.ts";
import { route } from "../registry.ts";

/** The editor's declarations of `ctx`, `task` and `discord`, read on the first request and kept once read. */
let editorTypes: string | undefined;

/** Help for the panel's code editor. */
export const codeRoutes = [
  route({
    method: "POST",
    path: "/api/code/validate",
    access: "court", // nothing runs: the editor checks the court's own code as it's typed
    body: z.object({ code: codeSchema }),
    run: ({ body }): ValidateResponse => {
      const problems = validateCode(body.code);
      return { ok: !problems.length, problems };
    },
  }),
  route({
    method: "GET",
    path: "/api/editor/types",
    run: async () => {
      editorTypes ??= await Bun.file(new URL("../editor/herald-env.d.ts", import.meta.url)).text();
      return new Response(editorTypes, { headers: { "content-type": "text/plain; charset=utf-8" } });
    },
  }),
];
