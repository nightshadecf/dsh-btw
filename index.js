/**
 * `/btw` — a side question about the current session.
 *
 * The handler runs in the UI command plane, so the question and the answer
 * never become a model message of the receiving session. It starts a forked
 * subagent, which the fork backend seeds with the parent's completed-turn
 * prefix, and awaits the answer with `delivery: 'caller'` so no completion
 * notice enters the parent conversation either.
 *
 * The command is registered under two names: `btw` for the Web client, and
 * `export` as a phone alias. Remote apps gate slash commands on a hardcoded
 * name list (`file|goal|plan|feedback|compact|export`), so /export reaches the
 * command plane from a phone where /btw would be sent as a plain prompt. The
 * bundle patch disables the shipped `/export` (session ZIP) to free the name.
 * `/export` answers with empty text on purpose: the Remote app raises a modal
 * alert for any non-empty command result, while the answer is already readable
 * in the child agent's transcript that the app lists.
 */

export const name = 'btw'

export const inject = ['commands', 'subagents']

/** Command names this bundle answers to. */
const NAMES = ['btw', 'export']

const INSTRUCTION = [
  'Answer a side question about the session above.',
  'The transcript above is your only context: use the user messages, your earlier answers, and the tool results already collected there.',
  'Do not call any tool, do not read or write files, do not run commands, and do not ask questions back.',
  'If the transcript does not contain the answer, say so in one sentence instead of guessing.',
  'Answer directly and concisely, without restating the question.',
].join(' ')

/** Join the text blocks of a subagent result. */
function textOf(output) {
  return output
    .filter(
      (block) =>
        block !== null &&
        typeof block === 'object' &&
        block.type === 'text' &&
        typeof block.text === 'string',
    )
    .map((block) => block.text)
    .join('\n\n')
    .trim()
}

/** Human-facing text for the failures a user can actually hit. */
function describe(error) {
  const code = error?.code ?? ''
  if (code === 'ACTIVATION_LIMIT_REACHED') {
    return 'too many background agents are running; wait for one to finish, then try again'
  }
  const message = error?.message ?? String(error)
  return message === '' ? 'the side question failed' : message
}

/**
 * Rename the child so the Remote app's agent list shows the question.
 *
 * The list row is `parseAgentLabel(sessionTitle)` in the app: a title shaped
 * "You are <role>. Task: <task>" renders the role on the first line and the
 * task on a second one. A fork otherwise inherits the parent's title, which
 * makes every `btw` entry look identical in that list.
 */
function labelChild(ctx, childId, question) {
  try {
    const sessions = ctx.get('sessions')
    const titles = ctx.get('sessionTitle')
    const child = sessions?.get?.(childId)
    if (child === undefined || child === null || titles === undefined) return
    const task = question.replace(/\s+/gu, ' ').trim().slice(0, 200)
    titles.rename(child, `You are the btw agent. Task: ${task}`)
  } catch (error) {
    ctx.logger?.warn?.(`btw: could not label the child agent: ${describe(error)}`)
  }
}

/**
 * Ask one side question without holding the command open.
 *
 * The composer waits for the command RPC, and admitting a fork child means
 * copying the parent's log — seconds on a long session. So nothing is awaited
 * here: [`run`] does the work and appends a `command/done` for this same command
 * id when the answer lands, which updates the row in place on every client. That
 * event is log-only, not a message, so nothing enters the model's context, and
 * the empty immediate result keeps the Remote app from raising its dialog.
 */
async function ask(ctx, { agent, rawInput, commandId }) {
  const question = rawInput.trim()
  if (question === '') {
    return { kind: 'error', text: 'Usage: /btw <question>' }
  }
  void run(ctx, agent, question, commandId)
  return { kind: 'success', text: '' }
}

/** Admit the child, wait for its answer, then record it on the command row. */
async function run(ctx, agent, question, commandId) {
  // The command request is already settled, so its signal no longer describes
  // this run; a fresh controller keeps the child alive until we dispose it.
  const controller = new AbortController()
  let outcome = { kind: 'error', text: 'The side question failed.' }
  let activation
  try {
    activation = await ctx.subagents.startActivation({
      provider: 'fork',
      label: `[btw] ${question.replace(/\s+/gu, ' ').slice(0, 120)}`,
      prompt: [{ type: 'text', text: `${INSTRUCTION}\n\nQuestion: ${question}` }],
      parent: agent,
      signal: controller.signal,
      delivery: 'caller',
    })

    labelChild(ctx, activation.childId, question)

    const result = await activation.result
    const answer = textOf(result.output)
    if (result.stopReason === 'aborted') {
      outcome = { kind: 'error', text: 'The side question was cancelled.' }
    } else if (answer !== '') {
      outcome = { kind: 'success', text: answer }
    } else if (typeof result.diagnostic === 'string' && result.diagnostic !== '') {
      outcome = { kind: 'error', text: result.diagnostic }
    } else {
      outcome = { kind: 'error', text: `The side question ended without an answer (${result.stopReason}).` }
    }
  } catch (error) {
    outcome = { kind: 'error', text: `btw: ${describe(error)}` }
  } finally {
    if (activation !== undefined) await activation.dispose().catch(() => {})
  }

  // The plane logs its own empty `command/done` when the handler settles; wait for
  // it so the answer never lands first and gets overwritten by that empty result.
  await settled(agent.session, commandId)
  try {
    agent.session.append('command/done', { commandId, kind: outcome.kind, text: outcome.text })
  } catch (error) {
    ctx.logger?.warn?.(`btw: could not record the answer: ${describe(error)}`)
  }
}

/**
 * Wait for the command plane's own `command/done` for this run.
 * Gives up after about two seconds and lets the answer append anyway.
 */
async function settled(session, commandId) {
  try {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const done = session.snapshotEvents().some(
        (event) => event.type === 'command/done' && event.data?.commandId === commandId,
      )
      if (done) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  } catch {
    // A session that cannot be read here still gets the answer appended below.
  }
}

/** Register one name, keeping a hostile duplicate from unloading the plugin. */
function mount(ctx, commandName) {
  try {
    ctx.effect(() =>
      ctx.commands.register({
        name: commandName,
        description: 'Ask a side question about this session; the answer stays out of the conversation',
        input: { hint: 'your side question' },
        handler: (invocation) => ask(ctx, invocation),
      }),
    )
  } catch (error) {
    ctx.logger?.warn?.(`btw: /${commandName} was not registered: ${describe(error)}`)
  }
}

export function apply(ctx) {
  for (const commandName of NAMES) mount(ctx, commandName)
}
