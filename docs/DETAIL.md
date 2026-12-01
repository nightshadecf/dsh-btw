# Aside question

`/btw` asks a question about the work in progress without making that question part of the conversation.

## Usage

```
/btw what file were you reading earlier?
```

Send the line while the agent is idle or while it is still working. The command executes in the Web GUI's command plane, so it does not queue behind the running turn and does not stop it.

While a turn is running, the composer's busy Enter mode can deliver a typed line as a Steer message instead of a command. Pick `/btw` from the `/` menu (or accept the highlighted row) to execute it as a command in that state.

### Phone alias

Remote apps gate slash commands on a hardcoded name list (`file`, `goal`, `plan`, `feedback`, `compact`, `export`), so `/btw` is sent as an ordinary prompt there. The command is therefore also registered as `/export`, and the bundle disables the shipped session-export plugin (`session-log-download`) to free that name. The trade: the session ZIP export is gone from this profile. Remove the disable line in `cordis.patch.yml` and the `export` entry in `index.js` to restore it.

`/export` answers with **empty text**. The Remote app turns any non-empty command result into a modal alert, and the answer is already readable in the child agent's transcript, which the app lists in its agents panel. In the Web GUI a run of `/export` therefore shows a card that points at that agent instead of repeating the answer; `/btw` keeps the full text.

## What happens

1. The command starts a forked subagent, which the fork backend seeds with the parent session's completed turns.
2. The child is labeled with the question: the catalog `label` is the question text, which the Web subagents list and its chat tab use as the row title, and the child's session title is renamed to `You are the btw agent. Task: <question>`, which the Remote app splits into role and task.
3. The child is told to answer from that transcript alone: no tools, no file access, no commands.
4. The command settles at once with empty text, so the composer is never held while the child works. When the child finishes, the plugin appends a second `command/done` for the same command id; the Chat updates the same card with the answer. Both events are log-only, not model messages.

Neither the question nor the answer becomes a user or assistant message of the receiving session, so later turns never see them.

## Limitations

- **Completed turns only.** The fork seed ends at the last `turn/end`, so a question asked during the first turn of a session has no transcript to work from. The in-flight step is never included.
- **The child inherits the parent's composition**, tools included. Its instructions forbid tool use, but the restriction is an instruction rather than a sandbox.
- **The answer is a transcript card.** A client row renders the answer as Markdown under a `btw` header, expanded by default and click-to-collapse. It comes from the durable command lifecycle, so it survives reloads and appears on every tab of the session; only an admission failure or a handler error falls back to a composer notice, which keeps the draft for correction.
- **Past children keep their inherited title and label.** Both are written when a child is created: the title into the child's log, the catalog label into the parent's. Sessions are excluded from the Session rename API while their origin is `subagent`, so older children are migrated offline with the Host stopped: `node scripts/retitle-past.mjs --write` appends a checksummed title frame to each child, `node scripts/relabel-past.mjs --write` rewrites the old catalog labels in place (only the touched frames are recompressed) and drops the stale projection caches. Both are dry-run by default and back up every log.
- **The name is lowercase.** Slash-command names accept `a-z`, `0-9`, `_` and `-`, so the command is `/btw`; `/BTw` is not a command.
