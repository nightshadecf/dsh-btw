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
 * Run one side question and return its text as the command result.
 *
 * `quiet` suppresses that text: the Remote app turns any non-empty result into a
 * native alert dialog, and on the phone the answer is already readable in the
 * child agent's transcript, which the app lists. The command lifecycle still
 * pairs a success, so nothing is reported as failed.
 */
async function ask(ctx, { agent, rawInput, signal }, quiet = false) {
  const question = rawInput.trim()
  if (question === '') {
    return { kind: 'error', text: 'Usage: /btw <question>' }
  }
  // The Web subagents list names a row by this label: a short tag plus the question.
  const label = `[btw] ${question.replace(/\s+/gu, ' ').slice(0, 120)}`

  let activation
  try {
    activation = await ctx.subagents.startActivation({
      provider: 'fork',
      label,
      prompt: [{ type: 'text', text: `${INSTRUCTION}\n\nQuestion: ${question}` }],
      parent: agent,
      signal,
      delivery: 'caller',
    })

    labelChild(ctx, activation.childId, question)

    const result = await activation.result
    if (result.stopReason === 'aborted') {
      return { kind: 'error', text: 'The side question was cancelled.' }
    }

    const answer = textOf(result.output)
    if (answer !== '') return { kind: 'success', text: quiet ? '' : answer }
    if (typeof result.diagnostic === 'string' && result.diagnostic !== '') {
      return { kind: 'error', text: result.diagnostic }
    }
    return {
      kind: 'error',
      text: `The side question ended without an answer (${result.stopReason}).`,
    }
  } catch (error) {
    return { kind: 'error', text: `btw: ${describe(error)}` }
  } finally {
    if (activation !== undefined) await activation.dispose().catch(() => {})
  }
}

/** Register one name, keeping a hostile duplicate from unloading the plugin. */
function mount(ctx, commandName) {
  // The phone alias answers silently; `/btw` keeps the text for the Web card.
  const quiet = commandName !== 'btw'
  try {
    ctx.effect(() =>
      ctx.commands.register({
        name: commandName,
        description: 'Ask a side question about this session; the answer stays out of the conversation',
        input: { hint: 'your side question' },
        handler: (invocation) => ask(ctx, invocation, quiet),
      }),
    )
  } catch (error) {
    ctx.logger?.warn?.(`btw: /${commandName} was not registered: ${describe(error)}`)
  }
}

export function apply(ctx) {
  for (const commandName of NAMES) mount(ctx, commandName)
}
