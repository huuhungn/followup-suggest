# followup-suggest

Version 2.16.0.

A [Claude Code](https://code.claude.com) mod that suggests what to ask next. After a substantial answer it shows 0 to 5
follow-up prompts in a band right above the input box. Click a row to add that prompt to your draft, review it, press
Enter. Nothing is ever sent for you.

![The band above the input box: a row that is cut starts with a short label; the pointer is on the first row and the rest of its text shows at the bottom](docs/band.png)

```
↳ Suggested next — click a row to add it to the input box (several = one job, done in order)
  1. [verify] ★ Run the tests for the parser change in /home/me/app/src/parser.ts
  2. [next] Add the missing error message for an empty config file
  ⏎ Insert all 2 (one job, done in order)
  ⟳ Keep going until all 2 are finished (/goal, up to 8 turns)
  ✕ Hide · /fu no 2 drops a row · /fu ask digs deeper · /fu off
```

Claude Code's own dim prompt suggestion (accepted with Tab) keeps working; this mod does not replace it.

## How it works

- After each finished main-conversation turn whose answer is at least 60 characters long, the mod asks the session's
  own model, through a cached fork, for follow-up prompts. The fork sees the whole conversation, so it knows the task
  and the limits you set. If the fork cannot answer within 60 seconds, Haiku is asked instead; it sees only the end of
  the answer (3500 characters), your latest request and the matching commands.
- A menu is meant to be the whole rest of the job: it names every step your request still needs that the model can already
  tell, in the order to do them, so you are not led on one step at a time. Insert all (or `0`, or `/fu all`) puts the
  rows in under one line that asks for them in order and for an answer that ends with what is done and what is still open.
- `/fu lead <text>` replaces that one line with your own, for example the sentence you start such prompts with anyway. Then
  a menu of one row has Insert all as well. Nothing is put above the rows when your line is already in the box. When the
  same first line opened a prompt in at least 3 of your last 30 sessions, one toast points to `/fu lead mine`.
  After an answer that gets no menu, key `0` (or `/fu all`) puts that line in by itself; not after an interrupted turn, nor
  while a background agent or a waiting prompt is about to go on.
  Say in that line when to stop, and that postponed work stays postponed. The author's old line only asked for "everything
  that is left and anything else worth doing": sent twice in a row, it made the agent do the work listed as postponed in 6
  of 6 test runs on two small projects. This one (tested in Vietnamese) did so in 0 of 6:
  "Finish all the work that is left in one go and decide for yourself. Give independent parts to parallel agents and have
  another agent review large or risky changes. After each round run the real checks, then review your own work critically:
  fix faults and gaps and make improvements you can give a concrete reason for; repeat until nothing worth doing is left.
  Leave what I postponed as it is. Ask only when I must decide something that cannot be undone. End with what you did, the
  proof, and what still waits for whom."
- An `approve` row is the message that lets something happen, for example the "deploy" an answer asks you for. It goes into
  the box only when you pick that row itself: `/fu`, `/fu then all`, Insert all (`0`, `/fu all`) and the goal (`9`,
  `/fu goal`) leave it out.
- `9` (or `/fu goal`) puts the whole menu in as one built-in `/goal`: after you press Enter, Claude Code goes on by itself
  until every step is finished, not needed, or waiting for something only you can give. The goal also says to stop after
  8 turns, or after two turns that brought nothing new. Claude Code's own check decides when that is so; the mod counts
  nothing. Seen in 2.1.358: after 9 failed checks in a row Claude Code pauses the goal by itself.
  The input box has to be empty, and a menu of one row, of questions or with rows already taken has no such line.
- When the work you asked for is finished and checked, the band shows `✓ Finished: nothing left to do for this request`
  instead of a menu. After two menus sent whole in a row the model is told so, and may only offer what the last answer
  left failed, unfinished or unproven. The line is the model's judgement, not a test result.
- Silence is a normal result: explanations, factual answers and closed decisions get no menu. To dig deeper into such an
  answer, `/fu ask` gets one to four questions about it.
- Rows kept with `/fu then` (marked ↪) lead the band after each finished answer, without a model call of their own, until
  you send them, remove them with `/fu no` or drop them all with `/fu then off`. The model is told they are there, and
  its own rows follow. At most four are kept.
- Your own opening prompts (`/fu starters`) show up in a conversation that has no answer yet: a new session, or after
  `/clear`. There are none until you add one.
- `/clear` and `/resume` start from the band, history and recent prompts of the conversation they open. `/branch` copies
  those of the conversation it was made from.
- No model call is made after a turn that was interrupted, refused or ended by an API error, or while a background
  subagent the main conversation started is still working: its report starts a new turn, and that turn gets the menu.
- No model call is made either when you typed a prompt while the turn was running and it waits to start the next turn:
  that turn would clear the menu at once, and Claude Code holds the waiting prompt until the mod's model call returns
  (4.7 seconds on average in the author's record). The next turn gets its menu. A prompt the running turn takes in between tool calls does not count.
- A turn that a notification starts (a background command that ended, a scheduled prompt) keeps the menu on screen. The
  model is told which rows are still there: it repeats the open ones as they are, drops what is done and adds what is
  new, or leaves the menu alone. A repeated row is counted once, and a band you hid stays hidden unless there is a new row.
- While a survey holds the band (it answers bare digits), the band steps aside and comes back once the survey is gone.
- Sending the next typed prompt, `/fu off` and `/fu forget` cut a menu call that is still running, so your prompt does not wait
  for it, and discard its menu.
- Saves to the mod's store file run in the background: a sent prompt, a keystroke and the band go first. Only the first
  hook of a session waits for the store, to load what was saved.
- No automatic menu is made once a usage limit of your plan (5-hour, weekly, or a gateway's spend limit) is 90% used, as
  Claude Code last reported it: the band stays empty, one toast says so, and `/fu now` still asks. See `/fu limit`.
- The band fits its pane: in a narrow pane a row is cut with `…` to the band's width, counted in terminal cells (wide
  East Asian letters and emoji take two, combining marks none; a click still adds the full text). Point at a cut row and
  the lines under the rows (for a single row, the title) show the rest of its text, up to two lines,
  and when the band is given too few rows the Hide line, then the insert-all line, are dropped first. If you collapsed
  the band (Ctrl+X, then Ctrl+A), a new menu shows a short toast instead of arriving unnoticed.
- A cut row starts with a label of a few words that the model wrote for it (`Review both changed files — Read C:/…`). It is
  only drawn, never added to the input box. A row that shows in full, a band too narrow for both, and a label that
  repeats what the row shows anyway go without.
- Where the app draws an input box of its own that a mod cannot fill, a row is copied to the clipboard instead.
- Each row has a tag: **verify** (check or read back what was just produced), **next** (the smallest reversible next
  step), **handoff** (prepare a reviewable result) or **answer** (the task waits on your decision: the row is your
  answer, for example one of the options Claude offered). `/fu ask` rows are tagged **question**, your own opening
  prompts **starter**. Every row is written as a message you would send, never as a
  question back to you; a fact only you know gets no row.
- The rows of one menu are meant to be sent together, since many people simply press Insert all: two rows never answer
  the same decision differently (approve it / skip it). An open decision gets one row, the option Claude recommended,
  or, when it recommended none, a row asking Claude to pick the best option and carry it out.
- Model output is treated as untrusted. Before a row is shown:
  - terminal escapes, control, bidi and invisible characters, blank Hangul fillers and combining marks past three in a
    row are stripped (also from menus restored from the store); text carrying Unicode tag characters is dropped;
  - Markdown emphasis around a tag or words (`**VERIFY:**`, `**all**`) is read past, code fences are skipped, and a
    preamble or closing line ("Here are some follow-ups:", "No further follow-ups."), a line ending in a colon and a
    line in the assistant's voice ("I will …", "Would you like …", "Tôi sẽ …") are not rows;
  - a row longer than 160 characters (file paths not counted) or 500 characters in all, or containing `...`, `…` or
    `[...]` (except a route segment such as `app/[id]/page.tsx`), is dropped;
  - a row whose first two words include an action you forbade in one of your last 4 prompts ("do not run", "never push",
    "không push", also "don't ever push", "don't commit or push" and Vietnamese typed without accents) is dropped, except an
    approve row for an action you kept for your own word ("do not deploy until I say so"). A report such as "cannot check the log" or
    "merged without tests" forbids nothing. Limits inside a suggested row that you sent bind that row only (not in a prompt over 4000 characters, of which only parts are kept), unless it is an input
    row, which is your own decision. "Do not use …" is left to the model, which reads the whole prompt;
  - a verify row naming a file path that does not exist is dropped (up to six words after a space are tried as part
    of the path);
  - a verify row is dropped when the turn that just finished already checked every file it names after its last edit.
    `Read`, `cat`, `type`, `Get-Content`, `head` and `tail` can establish content reads, not execution. A row asking to run
    or test needs a recognized runtime/test runner targeting that file. Simple `&&`, semicolon and newline clauses are
    checked separately; mere path mentions, pipelines, substitutions, redirections and unsupported syntax are not
    execution evidence. Directories, subagents' tool calls and earlier turns do not count;
  - a next or handoff row naming a file is dropped as off-topic when your latest request does not mention that file and
    Claude did not read, run or change it (or a file in that folder) in the turn that just finished. A command counts
    for the absolute paths it names;
  - a `/command` row is kept only if the session has that command.
- Rows that name a destructive, publishing or production action are **kept and marked with ⚠**, for example
  `2. [next] ⚠ Run git branch -D old-feature` (rows in `/fu log` carry the mark too). The check covers force push,
  `reset --hard`, `rm -rf` in any spelling, `Remove-Item -Recurse`, `git clean -f`, discarding uncommitted work
  (`git checkout -- .`, `git restore <path>`, `git stash drop|clear`), force branch deletes, pipe-to-shell (`curl … | sh`), `npm publish`,
  `gh pr merge`, `DROP TABLE`, `DELETE FROM`, `TRUNCATE`, `terraform destroy`, `kubectl delete` and production deploys.
  A deploy that a check only waits for ("after the deploy, read the log on production") and a file named after one are
  not marked. It is a word list, so a harmless row that only mentions these words can still be marked. The mark is
  display only: the text added to the input box has no mark, and Claude Code's permission prompts still apply when it
  runs. Whether such a step is suggested at all is left to the model rules (side effects only when you already asked
  for them).
- Rows can be skills or slash commands (for example `/code-review`): up to 25 non-built-in commands that match your
  request and the end of the answer are described to the model.
- Untagged lines from the model count as **next**.

## Install

Requires Claude Code with the mods API. CI tests every change on Claude Code 2.1.326 and 2.1.358. On an older version without the
`model.fork` API the mod prints one notice and stays off for the session.

From the marketplace in this repository (this one command adds the marketplace and installs the plugin):

```
/plugin install followup-suggest --marketplace huuhungn/followup-suggest
```

Or try it for one session from a local clone:

```
claude --plugin-dir /path/to/followup-suggest
```

Check that it works: ask Claude for a small multi-step change (for example "create a file hello.txt and a test for it"),
wait for the answer, and a band should appear above the input box. A very short or self-contained answer gets no menu
by design. `/fu stats` shows how many suggestions were shown and used, and
how many rows the checks on the finished menu removed (lines dropped while the model's text is read, such as a
placeholder or a question, are not counted).

## Commands

| Command | What it does |
|---|---|
| `/fu` | Add the first row that is no `approve` row to the input box. Without a menu it says why the last answer has none: a short answer, the model chose silence, the checks removed every row (and which), a background agent, manual mode, a usage limit nearly reached |
| `/fu 2`, `/fu 1 3`, `/fu all` | Add rows to the input box. A row the mod already added (✓) whose text is still in the box is skipped; text you typed yourself is not recognised. When every chosen row is skipped, nothing happens. Ranges are not supported (`/fu 1-3` adds row 1) |
| `/fu goal` | Put every step of the menu (no `approve` row) into the empty input box as one `/goal` with a limit of 8 turns |
| `/fu then 1 3` | Do row 1 now, row 3 after it: row 1 goes into the input box, row 3 comes back at the top of the band after the next finished answer. `/fu then 3` only keeps row 3. `/fu then off` drops the kept rows; `/fu then` alone lists them |
| `/fu no 2`, `/fu no 1 3` | Remove rows from the band and keep them out of later menus: the model is told about the last 10 dismissed rows, and a row that comes back word for word is dropped. `/fu no clear` forgets them. Applies to all sessions. On a starter it deletes the starter instead |
| `/fu now` | Ask for a fresh menu for the last finished answer: the way to get suggestions in manual mode, or to ask again. A prompt sent meanwhile discards it; while a menu is still being written it only says so. A row already in the input box keeps its ✓ in the new menu |
| `/fu ask` | Ask for one to four questions about the last answer instead of next steps: why it holds, when it fails, what was left out. One model call, like `/fu now`. They replace the menu on screen; when the model has no question, that menu stays |
| `/fu lead <text>`, `/fu lead mine`, `/fu lead off` | Your own line (at most 500 characters) above the rows that Insert all adds; `mine` takes the first line you send most often, `off` goes back to the built-in one. `/fu lead` alone shows it. `/fu goal` keeps its own opening. Applies to all sessions |
| `/fu starters` | Show your saved opening prompts. `/fu starters add <text>` or `/fu starters add 2` (row 2 of the menu) saves one, five at most; `/fu starters clear` removes them all. Applies to all sessions |
| `/fu hide`, `/fu show` | Fold the band into one line, or open it again |
| `/fu log` | Show or hide the last 3 menus and what happened to each row: ➤ sent, ✎ inserted but changed or not sent, unused (10 are kept) |
| `/fu off`, `/fu on` | Switch the mod off or on for this session. Off also removes the menu on screen and discards one still being written; `on` does not bring it back. While off, no model call is made and your prompts are not recorded |
| `/fu manual`, `/fu auto` | Manual mode makes no model call after an answer; `/fu now` asks when you want a menu. `auto` (the default) brings back a menu after each answer. Applies to all sessions |
| `/fu limit 50-99`, `/fu limit off` | Pause automatic menus once a usage limit of your plan is this full (default 90). `/fu limit` alone shows the setting. Applies to all sessions |
| `/fu style <text>`, `/fu style off` | A standing preference sent with every menu request, for example `/fu style prefer checks that only read files` (at most 300 characters; the rules above still win). `/fu style` alone shows it. Applies to all sessions |
| `/fu lang en\|vi\|auto` | Pin the UI language, or follow your latest prompt (default). Applies to all sessions |
| `/fu rows 1-5\|auto` | Set the most rows a menu may have, or let the mod decide. Applies to all sessions |
| `/fu stats`, `/fu tune` | Usage numbers and what the menus cost (the line ends with On. or Off.), and the automatic adjustments they caused |
| `/fu reset` | Clear the usage statistics, which also clears the automatic adjustments. Row limit, language, manual mode, usage limit, style, opening line, starters and dismissed rows are kept |
| `/fu forget` | Delete the stored menu, kept rows, history and recent prompts of this session |
| `/fu forget all` | The same for every session, and the dismissed rows. Statistics, settings and starters are kept |

Clicking a row, the insert-all line or the folded line does the same as the matching command. Any other argument shows
the usage line while a menu is shown; without a menu it gets the same reply as `/fu`.

While a band is shown, a bare digit pressed in an empty input box does the same: `1`-`5` adds that row, `0` adds all
of them, or your own opening line when that is all the band offers. Claude Code consumes that digit, so a prompt that starts with a digit loses its first character while a band is
on screen; `/fu off` avoids it.

Vietnamese aliases: `tắt` (off), `bật` (on), `ẩn` (hide), `hiện` (show), `lịch sử` (log), `thống kê` (stats),
`điều chỉnh` (tune), `dòng N|tự-động` (rows), `ngôn-ngữ` (lang), `quên` (forget), `tất cả` (all), `bỏ` (no),
`ngay` (now), `hỏi` (ask), `rồi` (then), `mở-đầu` (starters; `thêm` for add), `hạn-mức` (limit), `thủ-công` (manual), `tự-động` (auto), `kiểu` (style), `câu-dẫn` (lead; `của-tôi` for mine). A ✓ on a row means its
text is in the input box now: it goes away as soon as you clear the box or edit that text out, and after a resume or
reload the marks are checked against the box again. Usage is counted only once per row per menu, even if you clear,
reinsert or restore it. Saved menus from older versions use their saved check marks to seed this count.

`auto` language detection looks for letters that only Vietnamese uses; a Vietnamese prompt typed without diacritics is
read as English.

## In T3 Code and other apps

Apps such as [T3 Code](https://github.com/pingdotgg/t3code) run Claude Code without its terminal screen, so the band has
nowhere to draw and the mod stays silent there. `mcp-app/` brings the menu to them as an
[MCP App](https://github.com/modelcontextprotocol/ext-apps): a small MCP server (Node.js 18 or newer, no dependencies)
with one tool, `suggest_followups`. The agent calls it right before its final reply when work ended with steps still open.
Press "Send all", or tick rows, edit the message in the box and press Send; the app asks you to confirm. Rows you sent are
marked, and the button then offers the rest. A row that approves something you held back, such as a release, goes only when
you tick it.

In T3 Code open Settings > Tools, add a command server and start a new thread:

```
command: node
args:    /path/to/followup-suggest/mcp-app/server.mjs
```

Your own opening line, saved with `/fu lead` in a terminal, is used here too, from the next menu on. The environment variable
`FOLLOWUPS_LEAD` replaces it (up to 500 characters; empty for none). It is the last row of every menu: tick it alone, with
some rows or with "Select all", and it opens the message; "Send all" and "Send the rest" always include it. Ctrl+Enter
(Cmd+Enter) anywhere in the menu sends the ticked rows.

- It needs an app that renders MCP Apps, and Claude Code 2.1.301 or newer. T3 Code renders them for Codex threads too.
  Do not add the server elsewhere: the agent would be told that a menu is on screen when there is none.
- The agent decides when to call it, so a menu can be missing; asking "suggest what is next" brings one. Claude usually
  calls it by itself. Codex did not in our tests, not even with a rule in `AGENTS.md`, so ask for it there. The `/fu`
  commands, dismissed rows, statistics and self-tuning belong to the mod and do not exist here.
- Cost: the tool's description in every session, and one more model step in a turn that shows a menu.
- The menu forgets ticks, edits and what you sent when the app loads it again, for example when you reopen the thread.
- After an update, a thread that is already open keeps the old tool until the app starts its session again; new threads get
  the new one. Point at the menu's title to see which version a thread uses.
- An app cannot write into T3 Code's message box; that is why the menu has its own.

## Self-tuning

Statistics are kept across all sessions and do not decay. Once at least 20 suggestions were shown:

- a **next** or **handoff** tag that was shown at least 10 times and that you took less than 8% of the time is no longer
  offered. It stays hidden until `/fu reset`;
- if at least 15 picks were made in menus of three rows or more and at least 85% of them were rows 1-2, menus are capped at 3 rows. Setting
  `/fu rows N` replaces this cap and takes effect even before 20 suggestions have been shown.

**verify** and **answer** are never hidden. Questions from `/fu ask`, starters and kept rows do not feed these rules. `/fu tune` explains what is active.

## Privacy and cost

- Everything stays on your machine, in Claude Code's plugin store (`~/.claude/plugins/store/`, JSON files named
  `followup-suggest_*.json`; installing from the marketplace and loading with `--plugin-dir` use different files, so
  statistics and settings do not carry over between the two). Nothing is sent anywhere except the model calls below.
- Per session the store keeps the current menu, the kept rows, the last 10 menus, and up to 4 recent prompts (at most 4000 characters
  in total, used to respect what you forbade). Oversized requests retain their first/last 1100 characters and up to 1600
  characters of detected constraint clauses. If these clauses overflow or cannot be represented by the local verb
  guard, the mod stays silent while that incomplete context remains in recent history, including after resume.
  The entire retained latest request anchors both the fork and fallback; constraint detection is heuristic, not a
  general natural-language permission system. Sessions are kept for 30 days, at most 100 of them. Usage statistics,
  the row limit, language, manual mode, usage limit, style, opening line, starters and the last 10 dismissed rows have no time limit. `/fu forget` deletes
  the data of this session and `/fu forget all` that of every session and the dismissed rows. Both invalidate pending menu
  work in the current session; `/fu forget all` does not stop another already-running session from recording new data.
- Each answer of 60 characters or more costs one extra model call (a cached fork of your session), or two when the fork
  fails and Haiku is asked instead; in manual mode only `/fu now` makes that call. `/fu ask` is one more call each time you use it. The call is made before the filters,
  so a menu that ends up empty still costs it. The style text and the dismissed rows are sent with every call.
  `/fu stats` shows the cost as the model reports it: how many menus came from the fork and from Haiku, the fork's
  average time and output tokens, and the share of its input read from the prompt cache.
- Unattended runs (`claude -p`, scripts) make no model call and write nothing. With `FOLLOWUP_SUGGEST_DEBUG=1` they do
  call the model and add to the usage statistics, which can affect self-tuning; run `/fu reset` after debugging.

## Limitations

- The band needs an attached Claude Code surface; it does not appear in `claude -p` output.
- A home path (`~/x`) is not checked for existence.
- POSIX paths are recognised only under common roots (`/home`, `/Users`, `/tmp`, `/var`, `/etc`, `/opt`, `/usr`, `/mnt`,
  `/srv`, `/root`, `/private`, `/Volumes`, `/workspace(s)`) and msys drives (`/c/...`), and only with two more segments
  (`/home/me/app`) or a file extension (`/tmp/out.log`), so API routes such as `/api/users/1`, `/v/1` or
  `/home/dashboard` are not mistaken for files. Paths under other roots (for example `/app` in a container) and short
  paths without an extension (`/etc/hosts`) are not checked.
- When the mod's files change on disk, Claude Code reloads it and prints "followup-suggest: reloaded (6 hooks ...)".
  The current menu is restored from the store.

## Troubleshooting

- No band after an answer: type `/fu` and it says why. The answer may have been short or self-contained (silence is
  intended). `/fu stats` ends with On. or Off.; `/fu on` switches the mod back on.
- See the raw menu: run `FOLLOWUP_SUGGEST_DEBUG=1 claude -p "..." --output-format stream-json --verbose`. The mod adds a
  `[debug]` line with the first 700 characters of the model output and row counts: `parsed` (after the cleaning and length
  checks), `dropped` (rows each filter removed: `tuned`, `missing`, `checked`, `forbidden`, `offTopic`,
  `unknown`, `avoided`; or `none`) and `final` (after all of them and the row limit). `skills` is the number of
  commands described to the model. Turns that end before the model call (short answer, mod off, a usage limit nearly reached, an error or refused
  turn, a background subagent still working) print no line; a turn skipped because a typed prompt is waiting prints
  `[debug] skipped=queued`.
- The reply to `/fu` starts with `followup-suggest+ponytail:` (or another name after the `+`): Claude Code labels the
  reply with every mod it ran together with this one. The text after the colon is this mod's own; nothing is wrong.

## Uninstall

`/plugin uninstall followup-suggest`, or remove the path from `--plugin-dir` / `CLAUDE_CODE_PLUGIN_DIRS`. To delete the
stored data as well, delete the `followup-suggest_*.json` files in `~/.claude/plugins/store/`.

## Development

```
claude plugin validate .
claude plugin test
```

The mod is `hooks/register.js`, loaded through `hooks/hooks.json`; the stubbed tests are in `tests/`. They exercise the
real hook module but stub model/tool/store boundaries: they make no live inference calls and do not prove model quality.
For local testing alongside a live install, set `CLAUDE_CONFIG_DIR` to a scratch directory and configure its `pluginDirs`
to point only at the test worktree; never point tests at your live plugin store. See
[CHANGELOG.md](CHANGELOG.md) for the history.

## License

[MIT](LICENSE)
