#!/usr/bin/env node
/**
 * Relabel past `/btw` catalog entries so the Web subagents list shows the question.
 *
 * A child's question is stored twice: as the child's session title (migrated by
 * `retitle-past.mjs`) and as the `label` of the `subagent/catalog` event in the
 * PARENT's log. The Web list prefers that catalog label, so children created before
 * the plugin started labeling them still read "btw" there.
 *
 * The parent log is a conversation and its events are append-only, so this is
 * surgery: only the frames that contain a target catalog event are recompressed,
 * every other frame is copied byte for byte. Stop the Host first — it appends to the
 * live session's log, and replacing that file underneath it would split the log.
 *
 * Usage:
 *   node relabel-past.mjs                 # dry run
 *   node relabel-past.mjs --write         # back up, rewrite, drop stale projections
 *   node relabel-past.mjs --root <dir>    # scan another sessions root
 */

import { copyFileSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { constants as zlibConstants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import {
  MAX_TASK_CHARS,
  questionOf,
  readSession,
  sessionLogs,
} from './lib/sessions.mjs'

/** zstd frame header magic. */
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Compress one frame the way the Host writes them: XXH64 checksummed. */
function frame(bytes) {
  return zstdCompressSync(bytes, { params: { [zlibConstants.ZSTD_c_checksumFlag]: 1 } })
}

/**
 * Split a multi-frame zstd stream into its frames.
 *
 * Candidate boundaries are the magic bytes, validated by decoding each slice; a
 * false magic inside compressed data fails to decode and is merged into the frame
 * that contains it. The slices must reproduce the whole stream byte for byte.
 */
function splitFrames(raw) {
  const offsets = []
  for (let at = raw.indexOf(MAGIC); at !== -1; at = raw.indexOf(MAGIC, at + 1)) offsets.push(at)
  if (offsets.length === 0 || offsets[0] !== 0) throw new Error('not a zstd stream')

  const frames = []
  let start = 0
  for (let index = 1; index <= offsets.length; index += 1) {
    const end = index === offsets.length ? raw.length : offsets[index]
    try {
      frames.push({ start, end, text: zstdDecompressSync(raw.subarray(start, end)).toString('utf8') })
      start = end
    } catch {
      if (index === offsets.length) throw new Error('trailing bytes after the last zstd frame')
    }
  }

  const whole = zstdDecompressSync(raw).toString('utf8')
  if (frames.map((item) => item.text).join('') !== whole) throw new Error('frames do not reproduce the log')
  return frames
}

/** The `/btw` catalog rows whose label differs from their child's question. */
function relabel(events, questions) {
  const changed = new Map()
  for (const [index, event] of events.entries()) {
    if (event?.type !== 'subagent/catalog') continue
    const question = questions.get(event.data?.childId)
    if (question === undefined) continue
    const label = question.slice(0, MAX_TASK_CHARS)
    if (event.data.label === label) continue
    changed.set(index, { before: event.data.label, after: label })
  }
  return changed
}

/** Rewrite the changed frames and return the new file bytes. */
function rebuild(raw, frames, changed) {
  const out = []
  const expected = []
  let eventIndex = -1 // line 0 of frame 0 is the header, not an event
  for (const item of frames) {
    if (item.text !== '' && !item.text.endsWith('\n')) throw new Error('frame does not end on a line boundary')
    const lines = item.text === '' ? [] : item.text.slice(0, -1).split('\n')
    let dirty = false
    const rebuilt = lines.map((line) => {
      const entry = changed.get(eventIndex)
      eventIndex += 1
      if (entry === undefined) return line
      dirty = true
      const event = JSON.parse(line)
      event.data.label = entry.after
      return JSON.stringify(event)
    })
    expected.push(...rebuilt)
    out.push(dirty ? frame(Buffer.from(rebuilt.join('\n') + '\n', 'utf8')) : raw.subarray(item.start, item.end))
  }
  return { bytes: Buffer.concat(out), text: expected.join('\n') + '\n' }
}

/** Projection-cache entry for one session, when that store exists. */
function cachePath(root, sessionId) {
  return resolve(root, '..', 'storages', 'session_projcache', 'sessions', `${sessionId}.json`)
}

function main() {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const rootIndex = args.indexOf('--root')
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const root = rootIndex === -1 ? join(home, 'sessions') : args[rootIndex + 1]
  if (rootIndex !== -1 && root === undefined) {
    console.error('--root needs a directory')
    process.exit(2)
  }

  const logs = sessionLogs(root)
  // childId -> question, taken from the child's own prompt.
  const questions = new Map()
  for (const file of logs) {
    let parsed
    try {
      parsed = readSession(file)
    } catch {
      continue
    }
    if (parsed.header?.origin !== 'subagent') continue
    const question = questionOf(parsed.events)
    if (question !== '') questions.set(parsed.header.id, question)
  }

  let scanned = 0
  let parents = 0
  let rewritten = 0
  let labels = 0
  for (const file of logs) {
    scanned += 1
    let parsed
    try {
      parsed = readSession(file)
    } catch (error) {
      console.warn(`skip ${file}: ${error.message}`)
      continue
    }
    const changed = relabel(parsed.events, questions)
    if (changed.size === 0) continue

    const id = parsed.header?.id ?? file
    parents += 1
    labels += changed.size
    for (const [index, entry] of changed) {
      const when = new Date(parsed.events[index].time).toISOString()
      console.log(`${id}  ${when}\n  ${entry.before} -> ${entry.after}`)
    }
    if (!write) continue

    try {
      const raw = readFileSync(file)
      const frames = splitFrames(raw)
      const { bytes, text } = rebuild(raw, frames, changed)
      const backup = `${file}.bak-${Date.now()}`
      copyFileSync(file, backup)
      const temp = `${file}.tmp`
      writeFileSync(temp, bytes, { mode: statSync(file).mode & 0o777 })
      if (zstdDecompressSync(readFileSync(temp)).toString('utf8') !== text) throw new Error('verification failed')
      renameSync(temp, file)
      rewritten += 1
      console.log(`  rewrote ${id} (${frames.length} frame(s); backup ${backup})`)
    } catch (error) {
      console.error(`  ${id}: ${error.message} — left untouched`)
      continue
    }

    try {
      unlinkSync(cachePath(root, id))
      console.log('  dropped stale projection cache')
    } catch {
      // No cache entry: nothing to invalidate.
    }
  }

  console.log(`\nscanned ${scanned} log(s); ${write ? 'rewrote' : 'would rewrite'} ${labels} label(s) in ${write ? rewritten : parents} parent(s)`)
  if (labels > 0 && !write) console.log('dry run — stop `dsh web`, then re-run with --write')
}

main()
