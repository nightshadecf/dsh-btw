# dsh-btw

`/btw` — ask a side question about the current session without joining the conversation.

The question and the answer never become messages of the session: the command runs in the Web GUI's
command plane, forks the session into a throwaway child agent, and returns the answer as a command
result. The Chat renders that result as a collapsible card built from the logged `command/run` and
`command/done` events, so it survives reloads without ever entering the model's context.

## Install

This package is a bundle: add it to a profile and restart the Host.

```jsonc
// ~/.dsh/profiles/<profile>/package.json
{
  "dependencies": { "@local/dsh-btw": "link:/home/huannb/dsh-btw" },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@local/dsh-btw"] } }
}
```

`link:` dependencies need the package reachable from the profile's `node_modules` (pnpm does this, or
a symlink). Installing the directory through **Plugins › Add plugin** does both steps.

Restarting the profile's Host is required after changing the package: the Host half (`index.js`) and
the loader patch are read at boot. The Web card (`client.js`) is served from this directory and
hot-reloads on its own.

The bundle patch disables the shipped `session-log-download` plugin to free the `/export` name; see
`cordis.patch.yml` if you want the session ZIP export back.

## Usage

```
/btw what flag did we use for the ndk build?
```

On the DSH Remote phone app, where slash commands are gated on a fixed name list, use the alias:

```
/export what flag did we use for the ndk build?
```

`/export` answers with empty text on purpose: the app raises a modal dialog for any non-empty command
result, and the answer is already readable in the child agent's transcript, which the app lists in
its agents panel. The child is titled `You are the btw agent. Task: <question>` so that panel shows
the question instead of a copy of the parent's title.

## Files

| File | Role |
| --- | --- |
| `index.js` | Host half: registers `/btw` and `/export`, forks the child, titles it, returns the answer |
| `client.js` | Web half: the `conversation.chat.commandview` card that renders the answer as Markdown |
| `cordis.patch.yml` | Bundle patch: disables `session-log-download`, inserts this plugin |
| `docs/DETAIL.md` | Behaviour, phone alias, limitations |
| `scripts/retitle-past.mjs` | Offline migration that titles children created before the rename existed |

## Notes and limits

- Answers come from completed turns only: the fork seed ends at the last `turn/end`, so a question
  asked during the session's first turn has no transcript to work from.
- The child inherits the parent's composition, tools included; its instructions forbid tool use, so
  the restriction is an instruction rather than a sandbox.
- Retitling an existing child needs the Host stopped:
  `node scripts/retitle-past.mjs` (dry run) then `--write`; every log is backed up first. Session
  rename is refused for `origin: "subagent"` sessions, which is why this is an offline migration.
