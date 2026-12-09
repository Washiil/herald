import { z } from "zod";
import { MODELS, priceFor } from "../../ai/index.ts";
import type { Herald } from "../../bot/herald.ts";
import { EFFORTS } from "../../config/index.ts";
import { logger } from "../../util/log.ts";
import type { ModelSettings } from "../api.ts";
import { apiError, route } from "../registry.ts";

const log = logger("admin");

/** The model settings as the panel shows them: what's used, herald.toml's, and what may be chosen, with prices. */
function modelSettings({ agent: { claude } }: Herald): ModelSettings {
  return {
    current: { model: claude.model, effort: claude.effort },
    defaults: claude.defaults,
    models: MODELS.map((m) => ({ ...m, input: priceFor(m.id).input, output: priceFor(m.id).output })),
    efforts: EFFORTS,
  };
}

/** Whether `model` may be chosen: one the panel offers, or herald.toml's own. */
export const choosable = (herald: Herald, model: string) =>
  MODELS.some((m) => m.id === model) || model === herald.agent.claude.defaults.model;

/** Herald's settings that the monarch may change while it runs: the model and effort every Claude call uses. */
export const settingsRoutes = [
  route({
    method: "GET",
    path: "/api/settings/model",
    run: ({ herald }): ModelSettings => modelSettings(herald),
  }),
  route({
    method: "PUT",
    path: "/api/settings/model",
    body: z.object({ model: z.string().trim().min(1), effort: z.enum(EFFORTS) }),
    run: ({ herald, body }): ModelSettings | Response => {
      if (!choosable(herald, body.model)) return apiError(`${body.model} isn't one of the models Herald offers.`, 400);
      // Choosing exactly herald.toml's is going back to it: nothing to remember.
      const isDefault = body.model === herald.agent.claude.defaults.model && body.effort === herald.agent.claude.defaults.effort;
      herald.store.setModelChoice(isDefault ? null : body);
      herald.agent.claude.choose(body);
      log.info(`The model is now ${body.model} (effort ${body.effort}), chosen in the admin panel.`);
      return modelSettings(herald);
    },
  }),
  route({
    method: "DELETE",
    path: "/api/settings/model",
    run: ({ herald }): ModelSettings => {
      herald.store.setModelChoice(null);
      herald.agent.claude.choose(null);
      log.info(`The model is back to herald.toml's: ${herald.agent.claude.model} (effort ${herald.agent.claude.effort}).`);
      return modelSettings(herald);
    },
  }),
];
