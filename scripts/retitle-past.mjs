#!/usr/bin/env node
/**
 * Retitle past `/btw` children so the Remote app's agent list shows the question.
 *
 * A `/btw` child starts as a fork of its parent, so it inherits the parent's
 * `session/title` events and every entry in the app's agents panel reads the same.
 * The plugin now renames each child at creation (see labelChild in index.js), but
 * children created before that change keep the inherited title.
 *
 * Subagent sessions are excluded from the Session rename API, so the only way to
 * retitle them is to append the `session/title` event the way `rename()` would,
 * directly to the child's log. That is safe only while no Host has the file open:
 * stop `dsh web` first, run this with --write, then start it again.
 *
 * Usage:
 *   node retitle-past.mjs                 # dry run: report what would change
 *   node retitle-past.mjs --write         # back up each log, then rewrite it
 *   node retitle-past.mjs --root <dir>    # scan another sessions root
 */

import { readdirSync, readFileSync, writeFileSync, renameSync, copyFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { constants as zlibConstants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'

/**
 * Marker the plugin puts between its instruction and the question. Matching this
 * rather than the instruction text keeps the script working across instruction
 * edits, and across children created before or after one.
 */
const QUESTION_MARKER = '\n\nQuestion: '

/** Title shape the Remote app splits into a role line and a task line. */
const TITLE_PREFIX = 'You are the btw agent. Task: '

/** Longest question text kept in the title. */
const MAX_TASK_CHARS = 200

const SESSION_LOG = /^session\.v\d+\.jsonl\.zstd$/

/** Collapse whitespace so the title stays a single line the app can split. */
function normalizeTask(text) {
  return text.replace(/\s+/gu, ' ').trim()
}

/** Concatenated text blocks of a message event. */
function textOf(record) {
  const content = Array.isArray(record?.data?.content) ? record.data.content : []
  return content
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text')
    .map((block) => block.text)
    .filter((text) => typeof text === 'string')
    .join('')
}

/**
 * The side question of one child: the last user message that carries the
 * plugin's `Question:` marker, cut after it.
 */
function questionOf(events) {
  let question = ''
  for (const event of events) {
    if (event?.type !== 'user/message') continue
    const text = textOf(event)
    const at = text.lastIndexOf(QUESTION_MARKER)
    if (at === -1) continue
    question = normalizeTask(text.slice(at + QUESTION_MARKER.length))
  }
  return question
}

/** Every session log under `root`, depth-first. */
function sessionLogs(root) {
  const found = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && SESSION_LOG.test(entry.name)) found.push(path)
    }
  }
  walk(root)
  return found
}

/** Parse one compressed session log into its header and events. */
function readSession(file) {
  const lines = zstdDecompressSync(readFileSync(file)).toString('utf8').split('\n').filter(Boolean)
  const header = JSON.parse(lines[0])
  const events = lines.slice(1).map((line) => JSON.parse(line))
  return { header, events }
}

/**
 * Append one accepted-title event as a new zstd frame.
 *
 * The Host writes these logs as a multi-frame zstd stream, one frame per append
 * batch, each frame carrying an XXH64 checksum. Re-compressing the whole file
 * breaks the loader (a single checksum-less frame), so the new event must arrive
 * exactly the way an append does: as its own frame, after the existing bytes.
 */
function appendTitle(file, events, title) {
  const lastSeq = events.reduce((max, event) => (Number.isSafeInteger(event?.seq) && event.seq > max ? event.seq : max), -1)
  const lastTime = events.reduce((max, event) => (Number.isFinite(event?.time) && event.time > max ? event.time : max), 0)
  const event = {
    type: 'session/title',
    seq: lastSeq + 1,
    time: Math.max(Date.now(), lastTime + 1),
    data: { title, messageSeqs: [], source: { kind: 'user' } },
  }
  const frame = zstdCompressSync(Buffer.from(JSON.stringify(event) + '\n', 'utf8'), {
    params: { [zlibConstants.ZSTD_c_checksumFlag]: 1 },
  })
  const before = readFileSync(file)
  const backup = `${file}.bak-${Date.now()}`
  copyFileSync(file, backup)
  const temp = `${file}.tmp`
  writeFileSync(temp, Buffer.concat([before, frame]), { mode: statSync(file).mode & 0o777 })
  renameSync(temp, file)
  return { seq: event.seq, backup, frames: 1 }
}

function main() {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const rootIndex = args.indexOf('--root')
  const root = rootIndex === -1 ? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'sessions') : args[rootIndex + 1]
  if (rootIndex !== -1 && root === undefined) {
    console.error('--root needs a directory')
    process.exit(2)
  }

  let changed = 0
  let scanned = 0
  for (const file of sessionLogs(root)) {
    scanned += 1
    let parsed
    try {
      parsed = readSession(file)
    } catch (error) {
      console.warn(`skip ${file}: ${error.message}`)
      continue
    }
    if (parsed.header?.origin !== 'subagent') continue
    const question = questionOf(parsed.events)
    if (question === '') continue
    const title = TITLE_PREFIX + question.slice(0, MAX_TASK_CHARS)
    const previous = parsed.events.findLast((event) => event?.type === 'session/title')?.data?.title
    if (previous === title) continue
    changed += 1
    const id = parsed.header?.id ?? file
    if (!write) {
      console.log(`${id}\n  old: ${previous ?? '(none)'}\n  new: ${title}`)
      continue
    }
    const { seq, backup } = appendTitle(file, parsed.events, title)
    console.log(`${id}\n  old: ${previous ?? '(none)'}\n  new: ${title}\n  seq: ${seq}  backup: ${backup}`)
  }

  console.log(`\nscanned ${scanned} session log(s); ${write ? 'retitled' : 'would retitle'} ${changed}`)
  if (changed > 0 && !write) console.log('dry run — stop `dsh web`, then re-run with --write')
}

main()
