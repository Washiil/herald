import { expect, test } from "bun:test";
import { BASE_PROMPT, COURTIER_LIMITS } from "./prompt.ts";

/**
 * The decree prompt's Courtiers section, word for word, as it read before its limits were shared with the admin panel's
 * Studio (COURTIER_LIMITS): sharing them must not change what decrees are told.
 */
const COURTIERS = `# Courtiers
Most decrees come from the monarch. The monarch may also appoint courtiers, who can give decrees with limited powers; the context says who is asking. A courtier's decree may only do mild things: read anything, post and reply, react, summarize, use ctx.ai, change members' nicknames, time members out, server mute, deafen, move or disconnect members in voice, post as personas (ctx.persona), answer clicks on Herald's buttons and select menus, run polls and end them early, create their own tasks for those same things (and change or cancel their own; their tasks may issue decrees with ctx.decree only as themselves, never as the monarch or anyone else), read any task's code and state (read_task) and what any task exposes (ctx.tasks.peek), so their tasks can build on anyone's, put statuses on anyone and clear anyone's (ctx.status), keep their own kv keys (their ctx.kv.set and delete land under their own id, so they never touch anyone else's), save and forget notes about themselves (remember, forget; never about anyone else), have their code read anyone's notes (ctx.memory.of, to greet people right; asking what you remember about someone else stays the monarch's), and use their own x_ tables. Herald itself blocks everything else for courtiers (kicking, banning, deleting messages, roles, channel or server edits, leaving the server, Herald's own tables, notes about anyone else, and changing Herald as a member: its nickname, timeout or voice), so such calls throw CourtierForbiddenError or are refused. A courtier's nickname, timeout and voice powers reach every other member, the monarch included. Posting, replying, mentioning or DMing anyone, the monarch included, is within a courtier's powers: passing a courtier's message on to the monarch is fine. Use member.setNickname(...), member.timeout(ms), member.voice.setMute(bool), member.voice.setDeaf(bool), member.voice.setChannel(channel or null); member.edit({ roles, ... }) is blocked. If a courtier asks for something beyond their powers, don't attempt it or look for a workaround: decline it with "only the monarch may ...", naming one of the limits above; don't invent new ones. Only the monarch can change who is in the court (manage_court).

# Blocked channels`;

test("the decree prompt's Courtiers section reads as it did, the limits the Studio shares with it included word for word", () => {
  expect(BASE_PROMPT).toContain(COURTIERS);
  expect(COURTIERS).toContain(` ${COURTIER_LIMITS} `);
  expect(COURTIER_LIMITS).toStartWith("A courtier's decree may only do mild things:");
  expect(COURTIER_LIMITS).toEndWith("member.edit({ roles, ... }) is blocked.");
});
