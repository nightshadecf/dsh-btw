/**
 * Shared session-log helpers for the `/btw` migration scripts.
 *
 * Session logs are JSONL: a header record followed by one JSON event per line,
 * compressed as a multi-frame zstd stream with an XXH64 checksum per frame.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/**
 * Marker the plugin puts between its instruction and the question. Matching this
 * rather than the instruction text keeps the scripts working across instruction
 * edits, and across children created before or after one.
 */
export const QUESTION_MARKER = '\n\nQuestion: '

/** Title shape the Remote app splits into a role line and a task line. */
export const TITLE_PREFIX = 'You are the btw agent. Task: '

/** Longest question text kept in a title or catalog label. */
export const MAX_TASK_CHARS = 200

/** Tag the Web subagents list shows in front of a side question (keep in sync with index.js). */
export const LABEL_PREFIX = '[btw] '

/** Catalog label for one question: tag plus the question. */
export function labelFor(question) {
  return LABEL_PREFIX + question.slice(0, MAX_TASK_CHARS)
}

const SESSION_LOG = /^session\.v\d+\.jsonl\.zstd$/

/** Collapse whitespace so a title stays one line the app can split. */
export function normalizeTask(text) {
  return text.replace(/\s+/gu, ' ').trim()
}

/** Concatenated text blocks of a message event. */
export function textOf(record) {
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
export function questionOf(events) {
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
export function sessionLogs(root) {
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
export function readSession(file) {
  const lines = zstdDecompressSync(readFileSync(file)).toString('utf8').split('\n').filter(Boolean)
  const header = JSON.parse(lines[0])
  const events = lines.slice(1).map((line) => JSON.parse(line))
  return { header, events }
}
