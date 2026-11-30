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

import { copyFileSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { constants as zlibConstants, zstdCompressSync } from 'node:zlib'
import {
  MAX_TASK_CHARS,
  TITLE_PREFIX,
  questionOf,
  readSession,
  sessionLogs,
} from './lib/sessions.mjs'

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
