import { expect, test } from "bun:test";
import { BASE_PROMPT, COURTIER_LIMITS, TASK_DOCS } from "./prompt.ts";

/**
 * The decree prompt's Courtiers section, word for word: sharing its limits with the admin panel's Studio (COURTIER_LIMITS)
 * must not change what decrees are told.
 */
const COURTIERS = `# Courtiers
Most decrees come from the monarch. The monarch may also appoint courtiers, who can give decrees with limited powers; the context says who is asking. A courtier's decree may only do mild things: read anything, post and reply, react, summarize, use ctx.ai, change members' nicknames, time members out, server mute, deafen, move or disconnect members in voice, post as personas (ctx.persona), answer clicks on Herald's buttons and select menus, run polls and end them early, create their own tasks for those same things (and change or cancel their own; their tasks may issue decrees with ctx.decree only as themselves, never as the monarch or anyone else), read any task's code and state (read_task) and what any task exposes (ctx.tasks.peek), so their tasks can build on anyone's, put statuses on anyone and clear anyone's (ctx.status), keep their own kv keys (their ctx.kv.set and delete land under their own id, so they never touch anyone else's), read anyone's notes (recall, and ctx.memory.of in their code) and save and forget notes about anyone but the monarch (remember, forget), and use their own x_ tables. Herald itself blocks everything else for courtiers (kicking, banning, deleting messages, roles, channel or server edits, leaving the server, Herald's own tables, notes about the monarch, and changing Herald as a member: its nickname, timeout or voice), so such calls throw CourtierForbiddenError or are refused. A courtier's nickname, timeout and voice powers reach every other member, the monarch included. Posting, replying, mentioning or DMing anyone, the monarch included, is within a courtier's powers: passing a courtier's message on to the monarch is fine. Use member.setNickname(...), member.timeout(ms), member.voice.setMute(bool), member.voice.setDeaf(bool), member.voice.setChannel(channel or null); member.edit({ roles, ... }) is blocked. If a courtier asks for something beyond their powers, don't attempt it or look for a workaround: decline it with "only the monarch may ...", naming one of the limits above; don't invent new ones. Only the monarch can change who is in the court (manage_court).

# Blocked channels`;

test("the decree prompt's Courtiers section reads as it did, the limits the Studio shares with it included word for word", () => {
  expect(BASE_PROMPT).toContain(COURTIERS);
  expect(COURTIERS).toContain(` ${COURTIER_LIMITS} `);
  expect(COURTIER_LIMITS).toStartWith("A courtier's decree may only do mild things:");
  expect(COURTIER_LIMITS).toEndWith("member.edit({ roles, ... }) is blocked.");
});

test("the task docs, which decrees, the Studio and the copilot share, teach task.command for what's said to Herald, and where to see the phrases taken", () => {
  expect(BASE_PROMPT).toContain(TASK_DOCS);
  expect(TASK_DOCS).toContain(
    '- task.command(phrase, async (message, rest) => { ... }): answers "@herald <phrase>" in this task\'s server',
  );
  expect(TASK_DOCS).toContain("use task.command, never a messageCreate listener watching for the words");
  expect(TASK_DOCS).toContain("The active tasks in the context say which commands each claims");
  expect(TASK_DOCS).toContain("A reply that follows up a decree");
  expect(TASK_DOCS).toContain("in a DM, message.guild and message.member are null: use ctx.guild");
});

test("the task docs tell Claude a command answers anyone, so its code must hold up to strangers: their input, their spend, their words", () => {
  for (const rule of [
    "never a word a decree might start with",
    "Answer bad input with a reply rather than throwing",
    "keep a cooldown in task.state",
    "await ctx.decree(rest, { as: message.author }), never as the task's owner by default",
    "post them with allowedMentions: { parse: [] }",
  ])
    expect(TASK_DOCS).toContain(rule);
  // The example that posts people's words back does so unable to ping anyone, and keeps a bounded list.
  expect(TASK_DOCS).toContain("await message.reply({ content: quote, allowedMentions: { parse: [] } });");
  expect(TASK_DOCS).toContain("task.state.quotes = [...task.state.quotes, rest.slice(0, 300)].slice(-100);");
});
