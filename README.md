# dsh-btw

Ask a side question about the session you are in, without adding it to the conversation.

```
/btw what flag did we use for the ndk build?
```

The question never becomes a message, the answer never enters the model's context, and later turns
never see either. The answer appears as a collapsible Markdown card under the command.

## Which command to type

| Where you are | Type |
| --- | --- |
| Web GUI | `/btw <question>` |
| DSH Remote (phone app) | **`/export <question>`** |

> **Phone: use `/export`, not `/btw`.**
> DSH Remote ([liguobao/ds-harness-remote](https://github.com/liguobao/ds-harness-remote)) only dispatches a fixed set of commands (`file`, `goal`, `plan`, `feedback`, `compact`,
> `export`). `/btw` is not one of them, so it would be sent to the model as an ordinary prompt. The
> plugin registers `/export` as an alias, and its bundle patch frees that name by disabling the shipped
> session-ZIP export.

## Why

A normal "by the way" question costs a turn: your question becomes a user message, the answer becomes an
assistant message, and both are replayed on every later request. That is expensive for a one-off lookup
and harmful for an answer that goes stale. `/btw` asks against a *fork* of the session instead and keeps
the exchange out of the transcript.

## How it works

1. The command runs in the Web GUI's command plane, not as a prompt, so nothing is queued or sent to
   the model of your session.
2. It forks the session into a throwaway child agent, seeded with the parent's completed turns (the
   in-flight turn is never included).
3. The child answers from that transcript only — no tools, no files, no shell — and says so in one
   sentence when the answer is not there.
4. The command settles immediately, so the composer stays usable while the child works. When the answer
   lands, the plugin appends a second `command/done` for the same command id and the card fills in. Both
   events are log-only, not model messages, so the card survives reloads without polluting context.
5. The child is labeled with the question (`[btw] <question>` in the Web subagents list) and titled with it
   for the Remote app, so it is identifiable wherever agents are listed.

## On the phone (DSH Remote)

The phone app is a different client from the Web GUI. Its source lives at
[liguobao/ds-harness-remote](https://github.com/liguobao/ds-harness-remote), and the behaviour below is
what that client does:

- **No card.** It renders a fixed set of row types — messages, tool activity, approvals, questions —
  with no command row and no plugin/slot system, so the `btw` card has nowhere to go. (The client half
  is declared `"platform": "web"` for that reason.)
- **The answer is in the agents panel.** The child is a continuable subagent, listed under the app's
  agents button; opening it shows the full answer as Markdown.
- **No popup.** The app raises a native dialog for *any* non-empty command result, so `/export` returns
  empty text: the command succeeds silently and you read the answer in the agent as it lands.
- **Rows are identifiable.** Each child is titled `You are the btw agent. Task: <question>`, which the
  app splits into a role line and a task line, so the agents panel shows your question instead of every
  row reading the same.

<p align="center">
  <img src="docs/subagents.png" width="440" alt="DSH Remote agents panel: three btw agents, each showing its question">
</p>

## Install

The package is a DSH bundle (a Host plugin plus a Web client plugin).

```jsonc
// ~/.dsh/profiles/<profile>/package.json
{
  "dependencies": { "@local/dsh-btw": "link:/home/<you>/dsh-btw" },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@local/dsh-btw"]
    }
  }
}
```

Run `dsh plugin --profile <profile> install` (or install the directory through **Plugins › Add plugin**),
then **restart the Host**: `index.js` and the loader patch are read at boot. The Web card hot-reloads.

## Limits

- **Completed turns only.** A question asked during a session's first turn has nothing to read.
- **Not sandboxed.** The child inherits your tools; "no tools" is an instruction, not enforcement.
- **Old agents keep their old title and label.** Both are written at creation. With the Host stopped,
  `scripts/retitle-past.mjs --write` titles old children and `scripts/relabel-past.mjs --write`
  relabels them for the Web list; both are dry-run by default and back up every log.

## License

[MIT](LICENSE) © nightshadecf
