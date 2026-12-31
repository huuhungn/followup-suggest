# Changelog

All notable changes to this project. Versions before 2.0 were private builds.

## 2.16.1 (2026-12-31)

- Fixed: 2.16.0 took the ⚠ mark off some real orders on production: a deploy script in backticks or behind a word such as
  "bash" or "script", a deploy whose row ends in "tell me when done", and an order that follows "after the deploy" ("after
  the deploy, delete the old rows on production"). They are marked again; no other row of the author's 2101 changed.

## 2.16.0 (2026-12-31)

- Fixed: the ⚠ mark was on rows that change nothing in production, such as "after the deploy, read the log on production",
  "check whether it is deployed yet" or an edit of a script named `deploy-x.sh`. In the author's record of 2101 rows it
  goes from 28 marks to 7; an order to deploy to, delete, migrate or push on production is still marked.
- New in the T3 Code menu: point at its title to see which version the thread runs.

## 2.15.0 (2026-12-30)

- Changed: the message an answer asks for ("say 'deploy' to ship it") is now a row of its own kind, `approve`. Insert all
  (`0`, `/fu all`), the goal (`9`, `/fu goal`), `/fu then all` and a bare `/fu` leave it out, as "Send all" does in
  the T3 Code menu; before, pressing `0` out of habit put the approval of something you held back into the box. In the
  same small test 4 of 4 menus had the row with that tag.

## 2.14.0 (2026-12-30)

- New in the mod: when the answer tells you what to say for something to happen ("say 'deploy' to ship it"), the menu has
  that message as an answer row, as the T3 Code menu does since 2.13.0. In a small test (two such prompts, two runs each)
  4 of 4 menus had it, before 0 of 4.
- Fixed: "do not deploy until I say so" removed that very answer from the menu, because it counted as a flat ban. The row
  is now kept when you reserved that very action for yourself; "do not deploy this week" still removes it, and so does any doubt.
- New in the T3 Code menu: the line saved with `/fu lead` is used when `FOLLOWUPS_LEAD` is not set, so one place changes
  both menus.
- README: what to put in your own opening line, with a tested example.

## 2.13.0 (2026-12-30)

- New in the T3 Code menu: with nothing ticked the main button reads "Send all" and sends every row, your own line
  included, in one press. Sent rows are marked and the button then offers the rest, so nothing goes twice by accident. The
  app still asks you to confirm.
- New: a row that approves something you held back, such as a release, reads "Tick to approve" and is never part of
  "Send all"; you have to tick it.
- Changed: Ctrl+Enter sends the ticked rows from anywhere in the menu, not only from the message box; ticked rows are
  highlighted.
- Changed: when the reply tells you what to say for something to happen ("say 'deploy' to ship it"), the agent offers that
  message as a row, also while other work is still running. In the author's record 16 of 30 answered turns had no menu,
  and some of those told the user what to type. In a small test (two such prompts, three runs each) the menu came up in 6
  of 6 runs, before in 0 of 6; a factual question still gets none.

## 2.12.0 (2026-12-29)

- Changed in the T3 Code menu: your own line (`FOLLOWUPS_LEAD`) is a row of its own at the end of every menu. You can send
  it alone or with any rows; before, it was only added when every row was ticked. "Select all" includes it; ticking the
  other rows by hand no longer adds it.
- Changed: the agent may offer a concrete improvement to the work it just did when it saw the reason for it.

## 2.11.0 (2026-12-29)

- New in the T3 Code menu: `FOLLOWUPS_LEAD` puts your own opening line above the rows when all of them are ticked, like
  `/fu lead` in the mod; Ctrl+Enter in the message box presses Send.
- Changed: the tool's description now opens with when to call it, and takes over more of the mod's rules for rows (no
  unrelated work, nothing you postponed, no publishing you did not authorize).

## 2.10.0 (2026-12-29)

- New: `mcp-app/`, the menu for apps that run Claude Code or Codex without its terminal screen and render MCP Apps, such
  as T3 Code. The agent calls one tool before its final reply; you tick rows, edit the message and send it. The mod itself
  is unchanged and still draws nothing there.

## 2.9.1 (2026-12-27)

- Fixed: in a ban written as a list ("do not commit, push or deploy" and its Vietnamese form) only the first action was
  recognized, so a row for the others was still offered. A list counts when it ends in "or" and names only actions that
  change something (commit, push, merge, deploy, edit, delete ...): "don't worry, commit or push it" forbids nothing.

## 2.9.0 (2026-12-27)

- `/fu forget` now deletes what is stored of the current session only; `/fu forget all` does it for every session, which is
  what `/fu forget` did before. Typed to clear one conversation, it wiped all the others too.
- Fixed: many ways to forbid an action were not recognized, so its row was still offered: a word between the "not" and the
  action ("don't ever push", "I don't want you to push" and their Vietnamese forms), a second action joined by "or", a line
  break after "do not", and Vietnamese typed without accents.
- Fixed: phrases that forbid nothing dropped rows. Vietnamese verbs of two syllables were compared by the first one only, so
  the words for "not required" or "does not respond" banned unrelated rows; they are now compared whole. "Could not check
  the log" no longer bans every check, nor "merged without tests" the tests, and "do not merge without running the tests"
  or "I don't want to do this by hand" keeps the row that does it. The two spellings of a word such as the one for
  "delete" count as one.
- Fixed: a limit inside a sent row became the user's own ban when anything was typed before the row. A sent input row, which
  is the user's decision, binds again.
- Fixed: `/fu now` threw the menu away when the filters dropped every new row, and `/fu ask` without a question to ask
  took the "nothing left to do" line away.
- Fixed: your own line on key `0` stayed up while a notification turn ran, and `/fu now` offered it while an agent was still
  working. A line or language set in another session now also reaches answers that get no menu.
- A prompt sent from an app that runs Claude Code through the Agent SDK counts as yours: it is remembered for the checks
  above and replaces the menu, as one typed in the terminal does.

## 2.8.0 (2026-12-27)

- With an opening line of your own (`/fu lead`), an answer that gets no menu offers that line by itself, on key `0` or with
  `/fu all`. In the author's own record the line was sent alone 90 times where the band at that moment is known, and 87 of
  those had no menu: the mod was silent just when the line was needed.
- Fixed: a prompt that ends in the Vietnamese question word for "not" banned the action the next prompt starts with, so
  the rows starting with that action disappeared from the following menus. So did harmless phrases such as the Vietnamese
  for "not found", "not detected" (it shares a word with "release") or "no problem", and English "without this" or "all".
- Fixed: a few words typed after a suggested row turned a limit inside that row into the user's own ban.

## 2.7.0 (2026-12-27)

- `/fu lead <text>`: your own line above the rows that Insert all (`0`) puts in the box, instead of the built-in one. In the
  author's own record one such line opened a prompt in 24 of 101 sessions and another in 17, nearly always in the middle
  of a conversation with the menu's rows below it, typed or pasted each time. With a line set, a menu of one row has
  Insert all too.
- When the same first line opened a prompt in at least 3 of your last 30 sessions, one toast says so, once, and
  `/fu lead mine` takes it. Nothing is used unasked.
- Fixed: a limit inside a suggested row you sent ("Review the diff, do not commit") counted as your own ban, so for the next
  prompts every row starting with that action was dropped.
- Fixed: when `/fu now` found nothing to suggest, the menu on screen was thrown away. So were starters after a turn that a
  notification started.
- Fixed: `/fu lang` did not reach sessions that were already open.
- Fixed: a `/goal` sent while a turn was running paid for a menu that its own turn cleared at once.

## 2.6.1 (2026-12-27)

- Fixed: a turn started by a notification wrote the menu that was still on screen again, in slightly other words. In the
  author's own record 81 of 1,070 menus only repeated the untouched menu before them, up to five times in 45 minutes. Each
  copy took one of the ten places in the history and counted as rows shown but not used, which feeds the self-tuning.
  The model now sees the open rows, repeats those word for word and adds only what is new; a repeated row is counted and
  archived once.
- Fixed: when such a turn had nothing to suggest, the untouched menu was thrown away. It stays now, until the
  session's model says that the work is finished. An open row is no longer dropped either because it names a file that
  only the earlier turn had touched.
- Fixed: a row dismissed with `/fu no` while the menu call was running could come straight back.
- Fixed: in Vietnamese, "do not use tools" removed every row that started with the word for "use", such as the answer
  "Use Decimal", and phrases like "if not, then" every row that started with the word for "when" or "then". "Do not use"
  did the same in English. The model, which reads the whole sentence, now judges those.
- Fixed: after `/branch` the band, history and recent prompts were empty, although the conversation goes on in the copy.
- Fixed: such a turn unfolded a band you had hidden, and showed the toast again, when it brought no new row.

## 2.6.0 (2026-12-27)

- New line under Insert all, key `9` or `/fu goal`: the whole menu goes in as one built-in `/goal`, so Claude Code goes on
  by itself until every step is finished, not needed or waiting for you. The goal also states a limit of 8 turns, or two in
  a row that brought nothing new. Nothing is sent before you press Enter. A sent goal counts as the latest request when the
  next menu is written.
- With little room the new line is the first one dropped.

## 2.5.0 (2026-12-27)

- A menu names every step the request still needs that can already be told, in the order to do them, instead of holding
  steps back for the next menu. In the author's own record 157 of 252 runs of menus sent whole went on for two or more
  rounds (up to 13), and 294 of the 678 menus had a single row: each round is a full turn.
- `✓ Finished: nothing left to do for this request`: the model can answer DONE, and the band says that you can stop.
- After two menus sent whole in a row the model may only offer what the last answer left failed, unfinished or unproven.
- Insert all puts one line above the rows: do them in order, name what is no longer needed, end with what is still open.
- A step the answer lists as open is no longer removed from the menu: the list is not clickable, the row is.
- Steps you authorized in standing instructions (CLAUDE.md), not only in the conversation, may be offered.
- Fixed: picks in menus of one or two rows counted towards "you only take the top rows", so someone who always took
  everything ended up with menus cut to three rows. Picks counted before stay; `/fu reset` starts over.

## 2.4.1 (2026-12-26)

- Fixed: when the store could not be read as a session opened, the next save wrote an empty state over the record, and
  history, `/fu off` and remembered prohibitions were lost. Nothing is saved until the record has been read; a later
  event reads it again and merges it with what happened meanwhile, and one toast says that it could not be read.
- Fixed: a new row that only began like the text in the input box was marked as added, and picking it did nothing.
- Fixed: `/fu forget` left records behind that had dropped out of the list of stored sessions (Claude Code 2.1.326
  cannot list them and deletes the listed ones, as before).
- Fixed: a session that was unattended at first never saved, also after someone attached to it.
- The history keeps the last 10 menus instead of 30. It was most of a file that every session rewrites.
- The line under the rows names `/fu no 2`, `/fu ask` and `/fu off`; the number keys are already drawn on the rows.

## 2.4.0 (2026-12-25)

- `/fu ask`: one to four questions to dig deeper into the last answer, for the explanations that rightly get no menu.
- `/fu then 1 3`: row 1 goes into the input box now, row 3 waits and leads the band after the next finished answer. Kept
  rows come back until they are sent or dropped, also when that answer gets no menu of its own. Nothing is sent for you.
- `/fu starters`: up to five opening prompts of your own, shown in a new session and after `/clear`. None are built in.
- Fixed: after `/clear`, or a `/resume` inside a running session, the band, history and recent prompts of the previous
  conversation stayed, `/fu now` wrote suggestions for the cleared answer, and what the next conversation saved
  overwrote the previous one's record. Claude Code reports no new session in this case, so the mod never noticed.
- Fixed: `/fu no 1` could remove a row of a new menu that arrived while the dismissal was being saved.

## 2.3.0 (2026-12-25)

- A row that is cut starts with a short label the model writes for it ("Review both changed files — Read C:/..."), so a
  menu can be scanned without pointing at each row. Of 2,348 rows in one real store 95% were longer than 85 characters,
  so on a 100-column terminal nearly every row was cut. The label is only drawn: a click adds the prompt alone. A row
  that fits, a narrow band, and a label that repeats what can be seen anyway go without. In 12 paired menus (Sonnet and
  Opus, the same answer for both versions) a blind judge found 8 ties and 2 wins for each side; a menu took 242 output
  tokens instead of 188, and 0.2 s longer.
- Automatic menus pause once a usage limit of your plan (5-hour or weekly) is 90% used, with one short toast; `/fu` says
  so too and `/fu now` still asks. `/fu limit 50-99` moves the threshold and `/fu limit off` switches it off.
- Where the app draws its own input box and Claude Code reports none to fill, a click copies the prompt to the clipboard
  and says so, instead of asking you to close a dialog that is not there. `/fu 2` prints the text as well.
- A row in `/fu log` that the input box refused now says so.
- Usage counts, the list of stored sessions and the dismissed rows are added to with a version check: two sessions adding
  at the same moment no longer lose each other's change. Claude Code 2.1.326 has no such check and writes as before.
- A weekly CI run tests the mod on the newest Claude Code.
- Correction to 2.2.0: cutting a menu call that is still running does not make the next prompt start sooner on Claude Code
  2.1.358. With calls made longer on purpose, 2.1.2 and 2.2.0 both took 1 to 2 s from Enter to the request, because that
  Claude Code ends the call itself.

## 2.2.0 (2026-12-24)

- Sending a prompt no longer waits for the mod's store file. Every save was awaited before your prompt went on, and when
  another session had saved last, a save first read every stored session (up to 100) one at a time. Measured in a real
  terminal on a busy Windows machine with 99 stored sessions (about 750 KB), from Enter to the request: 10.8 to 14.5 s before
  (4 runs), 1.2 to 1.9 s now (3 runs). Saves now run behind what you see, only the newest of several waiting saves is
  written, and the stored sessions are read once per process. Clicking a row, folding the band and typing in the input
  box do not wait for the store either. The end of a session waits for the saves still in the queue (Claude Code allows
  about 1.5 s for it).
- Pruning the stored sessions no longer drops one that registered, or saved its first menu, while the pruning ran, and a
  long session in use is no longer the first to go once newer ones fill the list.
- A prompt sent while a resumed session was still loading its saved state overwrote that state: the menu history was lost
  and a session with `/fu off` was on again. Every hook now waits for the same load.
- A subagent or teammate that starts its run no longer clears the band or cuts a menu being written.
- Sending the next typed prompt, `/fu off` and `/fu forget` cut a menu call that is still running (`signal` of `$.model.fork`
  and `$.model.complete`). Claude Code holds the next turn until such a call returns, so a prompt sent right after an
  answer had to wait for a menu nobody would see. A call past the 60-second limit is cut too instead of running on.
  Claude Code 2.1.326 ignores the cut (2.1.358 honors it); there the call ends by itself and its menu is dropped, as before.
- Point at a row that is cut with `…` and the lines under the rows show the rest of its text (up to two lines). Nothing
  moves, no hook runs while the pointer moves, and the button right under the row stays free.
- `/fu` and `/fu show` without a menu say why the last answer has none, for example "the checks removed every row (missing
  file 1)". `/fu now` no longer says that the model chose silence when it was the checks that removed the rows. Idea from
  user reports that Claude Code's own suggestions stop without a word (anthropics/claude-code#88391).
- Chips and titles use Claude Code's theme colors instead of fixed ones, so they stay readable on a light theme.
- CI runs on Claude Code 2.1.326 and 2.1.358.

## 2.1.2 (2026-12-24)

- A next or handoff row about a file Claude read, ran or changed in the turn that just finished is no longer dropped as
  off-topic because the request did not name that file ("why does login fail?" rarely names the file to fix). In one real
  store 30% of the verify rows named a file, but only 4% of the next rows that survived did. Rows about files of an
  earlier task are still dropped.
- The check for actions you ruled out no longer misreads Vietnamese text: `dung` inside "nội dung", "dung lượng" or an
  unaccented "su dung", "tránh ảnh hưởng", and a reported failure ("không gửi được", "không đăng nhập được") forbid
  nothing. An unaccented "dung" elsewhere still counts as "đừng".
- A verify row naming an existing path with spaces (`C:/Program Files/...`) is no longer dropped as a missing file.
- A row naming a route folder in brackets (`app/[id]/page.tsx`, `posts/[id].tsx`) is no longer dropped as a placeholder.
- `/fu stats` shows how many rows the checks on the finished menu removed and why, counted from this version on. The debug line lists the same counts as `dropped=`.
- The band is hidden while you look at a subagent's transcript: its rows continue the main conversation.
- CI runs on Claude Code 2.1.326 and 2.1.357.

## 2.1.1 (2026-12-03)

- Every row of a menu can now be sent together. Many users press Insert all and send every row in one message
  (about half of all menus with two or more rows in one real store), so a menu that offered both "approve it" and
  "skip it" forced the user to resolve the contradiction by hand. The rules now ask for one row per open decision: the
  recommended option, or a row asking Claude to choose and carry out the best one.
- README line 3 states the current version again (it still said 2.0.9).

## 2.1.0 (2026-11-21)

- `/fu no 2` (or `/fu no 1 3`) removes rows you do not want from the band and keeps them out of later menus: the model
  is told about the last 10 dismissed rows, and one that comes back word for word is dropped anyway.
  `/fu no clear` forgets them, and `/fu forget` deletes them with the stored menus. The rows left on the band keep their
  check marks.
- `/fu style <text>` adds a standing preference to every menu request, for example
  `/fu style prefer checks that only read files`. The rules still win over it. `/fu style` shows it, `/fu style off`
  removes it.
- `/fu manual` stops the model call after each answer; `/fu now` asks for a menu for the last finished answer when you
  want one, and also works in automatic mode to ask again; while a menu is still being written it does not ask a second
  time. `/fu auto` switches back. `/fu stats` says when manual mode is on.
- The chip of a row that answers Claude's question reads **answer** (Vietnamese **trả lời**) instead of **needs input**
  (**cần thông tin**). Since 2.0.9 such a row is your reply, for example choosing one of the options Claude offered, so
  the old label read as if the row still asked you for something.
- CI runs on Claude Code 2.1.326 and 2.1.330.
- Not done, measured on the stored history: skipping rows you already sent. Of 58 rows that repeated a row sent earlier
  in the same session, 39 were sent again.

## 2.0.9 (2026-11-21)

- Every row is written in your voice. The rules described a needs-input row as "ask plainly for the exact missing
  information", so the model often wrote a question back to you ("Which data source…?", "Tell me when…") or a template
  with blanks, which you cannot send as it stands; in the stored history such rows were used about half as often as
  other needs-input rows. A needs-input row is now your answer (for example choosing one of the options Claude offered),
  a step only you can take becomes the message you send after taking it, and a fact only you know gets no row. In 18
  real runs (three prompts that end with Claude asking a question, three times each, old rules against new) 6 of 19
  rows under the old rules were unsendable questions, instructions or templates, and none of 21 under the new rules.
- Sending a skill or prompt command (for example a `/skill …` row you picked) no longer throws the menu away unrecorded.
  Claude Code raises `prompt.submit` with `command` for such a submission; the mod cleared the menu there without moving
  it into the history, so `/fu log` lost that menu and a sent `/skill` row was never recorded as sent.
- `/fu stats` shows what the model calls cost: forks of your session with their average time, output tokens and the
  share of the input read from the prompt cache (from the usage each call reports), and Haiku fallbacks. A call whose
  menu was dropped because you moved on still counts; a fork past the 60-second limit reports nothing and does not.
  Counted from this version on (or since `/fu reset`). Unattended debug runs also print `call_ms` and `usage`.
- A row the input box refuses (`prompt.fill` answers `isFilled: false`, as while a dialog holds the keys) gets no check
  mark, is not counted as used, and a toast says so. Before, the row was checked and counted although nothing reached
  the box. When the editor did not answer (`unanswered`), the box is read back to tell whether the text landed. Idea
  from the next-steps plugin in anthropics/claude-plugins-community.
- All statistics of one event go to the store in one write instead of one write per counter (up to eleven per menu),
  and within a session the writes and `/fu reset` take turns. The store file is shared by every open session, so fewer
  round trips mean fewer counts lost when two sessions write at the same time.
- Headers and tag chips use `weight` instead of the deprecated `bold` prop; the terminal draws them as before.

## 2.0.8 (2026-11-18)

- No model call for the menu when you typed a prompt while the turn was running and that prompt waits to start the
  next turn. Claude Code starts the waiting prompt only after the mod's model call has returned (the fork took a median
  of about 2 s), and that turn clears the menu at once, so the call only held your prompt back. The prompt is seen at
  Enter: `prompt.submit` with the running turn's `turnId`. A prompt the running turn takes in between tool calls (a
  `queued_command` attachment) does not count, nor do slash commands and notifications. Unattended debug runs print
  `[debug] skipped=queued`; statistics are not touched by a skipped turn.

## 2.0.7 (2026-11-18)

- The band steps aside while a survey holds it (`e.props.hasSurvey`). Claude Code's surveys answer bare digits, which
  the band's digit hotkeys would otherwise compete for; the band comes back once the survey is gone.
- No model call after a turn that ended in a refusal or an API error (`e.reason` other than `answer`), as already for
  interrupted turns. Such a turn's "answer" is an error text, and the fork would usually hit the same error before the
  Haiku fallback paid for a second call.
- No model call while a background subagent the main conversation started is still pending, running or waiting
  (`$.agent.list()`): its report starts a new turn, and that turn gets the menu. Teammates, nested agents and agents a
  plugin spawned do not hold the menu back. Idea from the next-steps mod in hamzafer/claude-code-mods.
- Band labels are cut to `bodyColumns` in terminal cells instead of characters. Wide East Asian letters, full-width
  forms and emoji take two cells and no longer make a cut row wrap; combining marks (decomposed Vietnamese) take none
  and no longer cut a row that fits. Idea from the next-steps mod's `displayWidth`.
- Model output is parsed past Markdown noise: emphasis around a tag (`**VERIFY:**`, `- **NEXT**:`) no longer turns the
  row into an untagged "next" row with stray stars, bold words lose their stars (a glob such as `src/**` stays), and a
  code fence with a language name (```` ```text ````) no longer becomes a one-word row.
- Not rows: untagged preamble and closing lines ("Here are some follow-ups:", "No further follow-ups.", "Dưới đây là
  …"), any line ending in a colon, and lines in the assistant's own voice ("I will …", "Would you like …", "Tôi sẽ …",
  "Bạn có muốn …"), which a user would not send as they stand.
- Sanitizing: text with Unicode tag characters is refused instead of only stripped, blank Hangul filler letters are
  removed, and combining marks past three in a row are cut (decomposed Vietnamese needs two). Ideas from the next-steps
  plugin in anthropics/claude-plugins-community.

## 2.0.6 (2026-11-17)

- The band now fits its pane. The title, each row, the insert-all line, the Hide line and the history lines are cut with
  `…` to `e.props.bodyColumns` instead of wrapping, so a narrow terminal pane no longer makes the band grow. Only the
  label is cut: a click still adds the full suggestion. When `e.props.maxRows` is too small, the Hide line, then the
  insert-all line, then the title are dropped, then the last rows. Without these props the band is drawn as before.
- When the band is collapsed (Ctrl+X, then Ctrl+A, read from `e.props.isCollapsed`), a new menu raises a toast
  ("3 suggestions ready (the band is collapsed)") instead of arriving unseen.
- Digit hotkeys on the band: with the input box empty, `1`-`5` adds that row and `0` inserts all rows (Claude Code draws
  `N:` before each row, so the row text no longer carries its own number). Trade-off: while a band is on screen, a bare
  digit typed first in an empty box is consumed by the band instead of starting your prompt; `/fu off` avoids it. The hotkeys are on by default, with no setting to turn them off.
- Pin CI and the documented tested version to Claude Code 2.1.326 (was 2.1.311).

## 2.0.5 (2026-10-27)

- Count a row once per menu independently of its draft check mark. Clearing or editing the draft, reinserting the row,
  and restoring a saved menu no longer inflate used, position or skill counters. Legacy saved check marks seed the
  counted state; the UI still reflects only text currently in the input box.
- `/fu forget` invalidates pending menu work before its first await. Late fork answers, path checks and statistics
  updates cannot recreate the forgotten menu or session record; an invalidated fork does not start a Haiku fallback.
  Band/index writes and forget deletion share a FIFO so already-dispatched writes finish before deletion and
  newer valid menus persist afterwards. Lazy loading and fallback notices also respect the invalidation epoch.
- Requests over the 4000-character history budget retain their beginning, end and constraint clauses instead of
  disappearing entirely. The complete retained latest request anchors both model paths. If detected constraints
  cannot be safely represented or exceed their budget, suggestions stay silent, including after restoration.
- Separate shell content reads (`cat`, `type`, `Get-Content`, `head`, `tail`) from recognized runtime/test-runner
  execution. Simple mixed commands are checked clause by clause; unsupported shell syntax and mere path mentions
  are not execution evidence.
- Apply `/fu rows N` immediately, even before self-tuning has enough usage data.
- Pin CI to Claude Code 2.1.311, the version used for the isolated, stubbed regression suite.

## 2.0.4 (2026-10-23)

- A verify row is dropped when the turn that just finished already checked what it names, so the band no longer offers
  to read back a file the agent just read back. The mod notes the main conversation's tool calls of the turn: a Read of
  a file, or a Bash or PowerShell command naming it, counts as a check until the file is edited or written again later
  in the turn. A row asking to run or test something needs such a command; a Read is not enough. Rows naming no file,
  naming a directory, or naming a file nothing checked are kept, as are next, handoff and needs-input rows.

## 2.0.3 (2026-10-22)

- A force branch delete is marked when a global option has a quoted value with spaces
  (`git -C "C:/my repo" branch -D x`).
- A verify row naming a three-segment route (`/home/settings/profile`, `/v/1/users`) is no longer dropped as a missing
  file: a POSIX path only counts as missing when its first two segments exist.
- README: a screenshot of the band.

## 2.0.2 (2026-10-22)

- Sent rows are recorded as sent again. Since 2.0.0 every row in `/fu log` showed as unused and the folded line read
  "sent 0/N": sending empties the input box first, which took the check marks away before the menu was archived. A row
  that was inserted and then cleared from the box without being sent now shows as inserted.

## 2.0.1 (2026-10-22)

- Notifications, scheduled prompts and messages from other sessions no longer count as your prompts: they do not
  switch the UI language (an English "Background command … completed" notice turned a Vietnamese band English), do not
  take a slot among the recent prompts used to respect what you forbade, and the band stays on screen through the
  turn they start. If that turn writes a new menu, the old one goes into `/fu log`.
- A one-row menu in the input box reads "The suggestion is in the input box" instead of "All 1 suggestions are …".
- CI test stub matches paths the way a Linux host resolves them.

## 2.0.0 (2026-10-22)

- English and Vietnamese UI. English is the default; `auto` follows the language of your latest prompt and remembers it
  for resumed sessions; `/fu lang en|vi|auto` pins or clears the choice. Tag labels: verify, next, handoff, needs input.
- The model rules no longer assume Vietnamese: suggestions follow the language of the latest request.
- Model text is untrusted: terminal escapes (CSI, OSC hyperlinks), control, bidi and invisible characters are stripped
  from new and restored rows.
- Risky rows are no longer dropped: a row naming a destructive, publishing or production action is shown with a ⚠
  mark, so a step you did ask for stays one click away. The check is wider (pipe-to-shell, `rm -fr`,
  `Remove-Item -Recurse`, `git clean -f`, force branch deletes, publishing, `gh pr merge`, `DELETE FROM`,
  `terraform destroy`, `kubectl delete`). Rows with a URL (`http://localhost:3000`) and side-effect skills
  (`/git-pushing`) are no longer filtered in code; the model rules decide when they fit.
- Discarding uncommitted work (`git checkout -- .`, `git restore <path>`, `git stash drop|clear`) is marked too, and
  `/fu log` shows the ⚠ mark on its rows.
- A ✓ mark goes away as soon as its text leaves the input box (cleared, or edited out), not only on the next `/fu` or
  a resume. A one-row menu no longer offers `/fu 1 3 · /fu all` in its footer.
- `/fu forget` deletes every stored session (menus, history, recent prompts); `/fu off` stops recording prompts.
- Older Claude Code: unreadable session surfaces count as unattended, and a missing `model.fork` API switches the mod
  off for the session with one notice instead of paying for a Haiku call every turn.
- POSIX paths under common roots (`/home/me/x`, `/Users`, `/tmp` ...), msys (`/c/Users/x`) and home (`~/x`) paths are
  recognised by the path checks and do not count toward the length limit; API routes (`/api/users/1`, `/v/1`,
  `/home/dashboard`) are not paths.
- The danger check does not mark prose "Delete from ..." or `git branch -d`; force branch deletes in any spelling
  (`-D`, `-d -f`, `-df`, `--delete --force`, `git -C repo branch -D`), upper-case `DELETE FROM` and SQL-like
  `delete from <table> where|;` are marked.
- Plugin manifest 2.0.0 with license, homepage and repository; a single-plugin marketplace manifest for
  `/plugin install`; MIT license; English README and this changelog.

## 1.9

- Menus survive exit + resume. A band of any age (up to 30 days) comes back after `claude --resume`; one older than
  30 minutes is labelled "from last time, N hours ago".
- Unattended sessions (`claude -p`, helper runs) no longer write to the store. They used to fill the 20-session index
  and push real sessions out within a few prompts.
- The index keeps up to 100 sessions that have something to restore, for 30 days, and prunes the rest.

## 1.8

- Coloured tag chips. `/fu rows 1-5|auto` sets the most rows a menu may have.

## 1.7

- Compact one-line header; keyboard hints moved to the footer.

## 1.6

- Skill and slash-command suggestions: the session's command list is read, the ~25 commands that match the request
  are described to the model, and any `/name` row the session does not have is dropped.

## 1.5

- Fixed whitespace normalisation in check marks and a race where a late menu appeared after the next prompt.

## 1.4

- A check mark means "this row is in the input box now"; marks are re-checked against the draft after a resume.

## 1.3

- Menus are no longer lost on Enter: replaced or sent menus go into a per-session history (`/fu log`).

## 1.2

- The insert-all button follows the state of the rows.

## 1.1

- Hiding folds the band into one line instead of discarding it (`/fu show` brings it back).

## 1.0

- The band survives a mod hot reload (state mirrored per session into the plugin store).

## 0.2 to 0.9

- First versions: suggestions from a cached fork of the session model with a Haiku fallback, the band above the
  input box, `/fu` commands, silence for self-contained answers, usage statistics and self-tuning, filters for
  destructive actions, missing paths, repeats of the answer, forbidden actions and off-topic rows.
