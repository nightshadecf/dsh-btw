# dsh-btw

Ask a side question about the session you are in — *"what flag did we use for the ndk build?"* — and get
an answer without turning the question into a conversation turn.

**The question and the answer never enter the model's context.** Nothing you ask with `/btw` is visible
to later turns, no matter how many times you ask.

```
/btw what changed in the timer exploit since yesterday?
```

The answer appears as a collapsible Markdown card under the command, in the same transcript, and
survives reloads.

## Why

A normal "by the way" question costs you a turn: your question becomes a user message, the answer
becomes an assistant message, both are replayed on every later request, and the next model call has to
work around them. That is expensive for a one-off lookup and actively harmful for a question whose
answer is stale five minutes later.

`/btw` asks the same question against a *fork* of the session — a child agent seeded with the
conversation's completed turns — and keeps the exchange outside the transcript entirely.

## How it works

1. The command executes in the Web GUI's command plane, not as a prompt, so nothing is queued or sent
   to the model of the session you are in.
2. The plugin starts a **fork subagent**: a child agent whose transcript is a copy of the parent's
   completed turns (`turn/end` boundary; the in-flight turn is never included).
3. The child is told to answer from that transcript only — no tools, no files, no shell, no questions
   back — and to say so in one sentence when the answer is not there.
4. The child's text returns as the command result. The Web client renders it as a `btw` card built from
   the durable `command/run` and `command/done` events, so it is the same on every tab and after a
   reload. The events are *not* model messages: only `user/message`, `assistant/message`,
   `tool/result`, `system/message` and `developer/message` are replayed to the model.
5. The child is labeled and titled with the question, so it is identifiable wherever the UI lists
   agents (see below).

Nothing is shared back into the parent session — not the question, not the answer, not the child's
turns.

## Install

The package is a DSH **bundle**: it registers a Host plugin and a Web client plugin.

```bash
# from a checkout
gh repo clone nightshadecf/dsh-btw ~/dsh-btw
```

Add it to a profile (`~/.dsh/profiles/<profile>/package.json`) and restart the Host:

```jsonc
{
  "dependencies": {
    "@local/dsh-btw": "link:/home/<you>/dsh-btw"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@local/dsh-btw"
      ]
    }
  }
}
```

A `link:` dependency must be reachable from the profile's `node_modules`; `dsh plugin --profile <profile> install`
(pnpm) does that, or point a symlink at the package. Installing the directory through **Plugins › Add
plugin** performs both steps.

Restart the Host after changing the package: `index.js` and the loader patch are read at boot. The Web
card (`client.js`) is served from this directory and hot-reloads.

The bundle patch disables the shipped `session-log-download` plugin to free the `/export` name on the
phone (see below). Delete that line in `cordis.patch.yml` and the `export` entry in `index.js` if you
would rather keep the session ZIP export.

## DSH Remote (the phone app)

The phone app is a **different client** from the Web GUI, and it changes three things.

**1. It cannot show the card.** The Remote app renders a session as a fixed set of row types — user
message, assistant message, tool activity, approval, question. There is no command-row type, and no
plugin/slot system to add one, so the `btw` card has nowhere to go. (The plugin's client half is
declared `"platform": "web"` for exactly this reason.) The answer is still produced on the Host; it
just has no cell to sit in on the phone.

**2. `/btw` is not a command there.** The app dispatches a typed line as a command only if it matches
a hardcoded list (`file`, `goal`, `plan`, `feedback`, `compact`, `export`). Anything else is an ordinary
prompt — which for `/btw` would mean *the question becomes a real user message* and the whole point is
lost. So the plugin also registers **`/export`** as a phone alias, and the bundle patch frees that name
by disabling the shipped session-export command.

**3. The answer lives in the agents panel.** Because the child is a continuable subagent, the app lists
it under its **agents / subagents** button, and opening it shows the child's full transcript in
Markdown. That is the phone's view of the answer.

Two details make that usable:

- **No popup.** The app raises a native alert for *any* non-empty command result. `/export` therefore
  returns empty text: the command succeeds silently, and you read the answer in the agent rather than
  dismissing a dialog. Errors (capacity exhausted, cancelled) still return text and still surface.
- **The question is the label.** A forked child inherits the parent's title, so every agent row would
  read the same. The plugin renames the child to `You are the btw agent. Task: <question>`, which the
  app splits into a role line and a task line. The catalog label carries the question too, which is
  what the Web subagents list shows as its row title (`agent-N` moves to the second line).

So on the phone: type `/export <question>`, then open the btw agent to read the answer. On the Web:
type `/btw <question>` and read it inline. Same session, same child, two presentations.

## Files

| File | Role |
| --- | --- |
| `index.js` | Host half: registers `/btw` and `/export`, forks and labels the child, returns the answer |
| `client.js` | Web half: the `conversation.chat.commandview` card that renders the answer as Markdown |
| `cordis.patch.yml` | Bundle patch: disables `session-log-download`, inserts this plugin |
| `docs/DETAIL.md` | Behaviour notes, phone alias, limitations |
| `scripts/retitle-past.mjs` | Offline migration that titles children created before the rename existed |
| `scripts/relabel-past.mjs` | Offline migration that relabels old `subagent/catalog` entries in parent logs |

## Limitations

- **Completed turns only.** The fork seed stops at the last `turn/end`, so a side question during the
  very first turn of a session has no transcript to read.
- **The child is not sandboxed.** It inherits the parent's composition (tools included); the
  no-tools rule is an instruction, not an enforcement boundary.
- **The phone answer is one tap away**, by design: no inline card exists on that client.
- **Old agents need a migration for their labels.** The catalog label is written into the parent's
  log when the child is created, so only new runs get the question. With the Host stopped,
  `scripts/retitle-past.mjs --write` titles the old children (append, one checksummed zstd frame) and
  `scripts/relabel-past.mjs --write` rewrites the old `subagent/catalog` labels (only the affected
  frames are recompressed; other frames are copied byte for byte). Both back up every log and force the
  Host to rebuild the affected projection caches. Neither is safe with the Host running.

## License

[MIT](LICENSE) © nightshadecf
