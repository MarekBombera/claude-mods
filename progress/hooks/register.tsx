import { atom, read, update } from 'claude-code'
import type { AgentStatus, BoxProps, ElementConstructor, EngineInterface, PromptSubmitInput, Register, RenderChildren } from 'claude-code'

import type { AgentDetail, AgentRow, EndReason, PaneView, SkinId, TodoItem, TodoSummary, Tokens, ToolEntry, WaitItem, WaitList } from '../types'

import { EMPTY as EMPTY_CONTEXT, snapshotOf } from './context-model'
import { contextView, percent } from './context-view'
import {
  EMPTY_WAIT,
  MAX_OPEN,
  PROMPT_SECTION,
  TOOL_DESCRIPTION,
  TOOL_SCHEMA,
  addDrafts,
  branchOfHead,
  fmtAge,
  isCoveredBy,
  openItems,
  parseWaitList,
  pickNewer,
  readToolInput,
  realOpen,
  reminderSignature,
  reminderText,
  reopenId,
  resolveIds,
  toStored,
  trailingQuestions,
  withoutDemo,
} from './waiting-model'
import type { Draft } from './waiting-model'
import { waitingView } from './waiting-view'
import type { Action } from './waiting-view'

import { avatarSvg } from './sprites'
import type { Mood, Role, Tier } from './sprites'

// ---------------------------------------------------------------------------
// Edit me: USD per million tokens. The first row whose pattern matches the
// model id wins, so keep the specific rows above the general ones.
// Source: Anthropic list prices as of 2026-10. Cache write is 1.25x input (the
// 5-minute cache); Haiku 5.5 cache read is assumed 0.1x. Haiku 5.5 prompts over
// 100K tokens cost 5x more; that tier is not modelled.
// ---------------------------------------------------------------------------
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number }

const PRICING: [RegExp, Price][] = [
  [/fable|mythos/, { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 }],
  [/opus-5-5/, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
  // Opus 4 and 4.1: claude-opus-4-20250514, claude-opus-4-1-...
  [/opus-4-(?:1|20)/, { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 }],
  [/opus/, { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
  [/sonnet-5/, { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
  [/sonnet/, { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }],
  [/haiku-5/, { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }],
  [/haiku/, { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 }],
]
// Used for a model no row matches.
const FALLBACK: Price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }

// Context window per model, for the `ctx %` figure.
const CONTEXT: [RegExp, number][] = [[/haiku-4|3-5|3-7/, 200_000]]
const CONTEXT_DEFAULT = 1_000_000

const PANE = 'agents'
const MAX_AGENTS = 30
const FINISHED_SHOWN = 3
const PLANNED_SHOWN = 3
const TOOLS_SHOWN = 8
// A 1M window: below this the context figure is noise.
const CONTEXT_WARN = 70
// Past this many todos a bar of one segment each is too fine to read.
const MAX_SEGMENTS = 14

// The one accent: Claude's coral, a mid-tone that reads on a light and a dark theme.
const ACCENT = '#d97757'
// Greys with alpha sit on either theme's background.
const TRACK = '#8080802e'
const HOVER = '#8080801f'
// The seed of the band's and the empty panel's avatar: the classic coral crab, the same every session.
const MASCOT = 'clawd-500'

const ZERO: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const EMPTY_DETAIL: AgentDetail = { prompt: '', type: '', todos: [], tools: [], toolCount: 0, errorCount: 0, files: [], answer: '' }

// Shape tags: bump one when its value's type changes, so a reload drops the old value.
const todos = atom({ plugin: 'progress', key: 'todos' } as const, [], { shape: 'todos-1' })
const agents = atom({ plugin: 'progress', key: 'agents' } as const, [], { shape: 'agents-3' })
const archive = atom({ plugin: 'progress', key: 'archive' } as const, { tokens: {}, firstStart: 0 }, { shape: 'archive-1' })
const main = atom({ plugin: 'progress', key: 'main' } as const, {}, { shape: 'main-1' })
const now = atom({ plugin: 'progress', key: 'now' } as const, 0)
const title = atom({ plugin: 'progress', key: 'title' } as const, '')
const expanded = atom({ plugin: 'progress', key: 'expanded' } as const, [])
const selected = atom({ plugin: 'progress', key: 'selected' } as const, '')
const skin = atom({ plugin: 'progress', key: 'skin' } as const, 'crab')
const isBandHidden = atom({ plugin: 'progress', key: 'isBandHidden' } as const, false)
const view = atom({ plugin: 'progress', key: 'view' } as const, 'agents')
const context = atom({ plugin: 'progress', key: 'context' } as const, EMPTY_CONTEXT, { shape: 'context-1' })
const contextOpen = atom({ plugin: 'progress', key: 'contextOpen' } as const, [], { shape: 'contextOpen-1' })
const waiting = atom({ plugin: 'progress', key: 'waiting' } as const, EMPTY_WAIT, { shape: 'waiting-1' })
const waitingCopied = atom({ plugin: 'progress', key: 'waitingCopied' } as const, 0)
const isWaitingBandHidden = atom({ plugin: 'progress', key: 'isWaitingBandHidden' } as const, false)

const isView = (value: unknown): value is PaneView => value === 'agents' || value === 'context' || value === 'waiting'


// --- numbers ---------------------------------------------------------------

export const costOf = (model: string, t: Tokens): number => {
  const p = PRICING.find(([match]) => match.test(model))?.[1] ?? FALLBACK

  return (
    (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) /
    1_000_000
  )
}

type Usage = {
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

export const addUsage = (t: Tokens, u: Usage): Tokens => ({
  input: t.input + u.input_tokens,
  output: t.output + u.output_tokens,
  cacheRead: t.cacheRead + u.cache_read_input_tokens,
  cacheWrite: t.cacheWrite + u.cache_creation_input_tokens,
})

const addTokens = (a: Tokens, b: Tokens): Tokens => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
})

const totalTokens = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite

const contextWindow = (model: string) => CONTEXT.find(([match]) => match.test(model))?.[1] ?? CONTEXT_DEFAULT

const contextPct = (model: string, prompt: number) => Math.round((100 * prompt) / contextWindow(model))

export const fmtTokens = (n: number): string =>
  n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`

export const fmtCost = (usd: number): string => `≈$${usd.toFixed(2)}`

export const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60))
  const ss = String(s % 60).padStart(2, '0')

  return h > 0 ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

const fmtDuration = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`)

const fmtClock = (at: number) => {
  const d = new Date(at)

  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

// `claude-opus-5-5` -> `Opus 5.5`
export const modelName = (id: string): string => {
  const m = /(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id)

  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}

export const summarize = (list: readonly TodoItem[]): TodoSummary => ({
  done: list.filter(t => t.status === 'completed').length,
  total: list.length,
  current: (list.find(t => t.status === 'in_progress') ?? list.find(t => t.status === 'pending'))?.content ?? '',
})

const TASK_STATUSES: readonly string[] = ['pending', 'in_progress', 'completed']

/**
 * The list after a TaskCreate or TaskUpdate call: the task tools that replaced
 * TodoWrite. A create after every task is done starts a fresh list, as a new
 * TodoWrite would. Undefined when the call changes nothing the band shows.
 */
export const applyTaskCall = (
  list: readonly TodoItem[],
  tool: string,
  input: Record<string, unknown>,
  result: unknown,
  text: string,
): TodoItem[] | undefined => {
  const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

  if (tool === 'TaskCreate') {
    const record = result as { task?: { id?: unknown } } | undefined
    const id = str(record?.task?.id) || (/#(\d+)/.exec(text)?.[1] ?? '')
    const content = str(input.subject)

    if (!content) {
      return undefined
    }

    const kept = list.every(t => t.status === 'completed') ? [] : list
    const item: TodoItem = { content, status: 'pending', activeForm: str(input.activeForm), ...(id ? { id } : {}) }

    return [...kept, item]
  }

  if (tool === 'TaskUpdate') {
    const id = str(input.taskId)
    const status = str(input.status)

    if (!id || !list.some(t => t.id === id)) {
      return undefined
    }

    if (status === 'deleted') {
      return list.filter(t => t.id !== id)
    }

    return list.map(t =>
      t.id !== id
        ? t
        : {
            ...t,
            ...(TASK_STATUSES.includes(status) ? { status: status as TodoItem['status'] } : {}),
            ...(str(input.subject) ? { content: str(input.subject) } : {}),
            ...(str(input.activeForm) ? { activeForm: str(input.activeForm) } : {}),
          },
    )
  }

  return undefined
}

// Past the cap the oldest finished rows go; a running row never does.
export const trimAgents = (rows: readonly AgentRow[]): { kept: AgentRow[]; dropped: AgentRow[] } => {
  const extra = rows.length - MAX_AGENTS

  if (extra <= 0) {
    return { kept: [...rows], dropped: [] }
  }

  const dropped = rows.filter(a => a.status !== 'running').slice(0, extra)
  const ids = new Set(dropped.map(a => a.id))

  return { kept: rows.filter(a => !ids.has(a.id)), dropped }
}

const LIVE: ReadonlySet<AgentStatus> = new Set(['pending', 'running', 'waiting', 'idle'])

// A row still running that the engine no longer runs ended unheard: the
// process restarted, or the mod reloaded mid-turn. A workflow's agents are
// never listed, so they are left alone.
export const settleStale = (rows: readonly AgentRow[], listed: ReadonlyMap<string, AgentStatus>, t: number): AgentRow[] =>
  rows.map(a => {
    const status = listed.get(a.id)

    if (a.status !== 'running' || a.isWorkflow || (status !== undefined && LIVE.has(status))) {
      return a
    }

    const endedAt = Math.max(a.startedAt, t)

    return status === 'completed'
      ? { ...a, status: 'done', reason: '', endedAt }
      : { ...a, status: 'failed', reason: status === undefined ? 'lost' : 'error', endedAt }
  })

// --- roles, tiers, matching --------------------------------------------------

export const roleOf = (text: string): Role =>
  /design|\bui\b|\bux\b|style|css|visual|graphic/i.test(text)
    ? 'designer'
    : /review|audit|\bqa\b|verify/i.test(text)
      ? 'reviewer'
      : /research|explor|search|investig|plan|analy/i.test(text)
        ? 'researcher'
        : /dev|code|engineer|implement|build|fix|general|test|refactor/i.test(text)
          ? 'dev'
          : 'other'

export const tierOf = (effort: string): Tier =>
  effort === 'low' ? 'light' : effort === 'high' ? 'careful' : effort === 'xhigh' || effort === 'max' ? 'heavy' : 'medium'

const STOPWORDS = new Set(['this', 'that', 'with', 'from', 'into', 'then', 'when', 'what', 'have', 'will', 'each', 'them', 'they', 'your', 'only', 'also', 'must', 'should'])

const words = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter(w => !STOPWORDS.has(w)))

// ponytail: word-overlap match of a subagent to a main todo. Ceiling: two todos
// worded alike can swap; upgrade path is the model naming the todo in its call.
export const matchTask = (list: readonly TodoItem[], taken: ReadonlySet<string>, text: string): string => {
  const mine = words(text)
  const open = list.filter(t => t.status !== 'completed' && !taken.has(t.content))
  const scored = open
    .map(t => ({ t, score: [...words(t.content)].filter(w => mine.has(w)).length }))
    .sort((a, b) => b.score - a.score)

  return (scored[0]?.score ? scored[0].t : open.find(t => t.status === 'in_progress'))?.content ?? ''
}

// `Review the whole kit (after 1, 2, 3) [xhigh]` -> its text, what it waits on, its effort
export const splitAfter = (content: string): { text: string; after: string; effort: string } => {
  const tag = /\s*\[(low|medium|high|xhigh|max)\]/i.exec(content)
  const rest = tag ? content.replace(tag[0], '') : content
  const m = /\s*\(?\bafter\s+(\d+(?:\s*(?:,|and|&)\s*\d+)*)\)?\s*$/i.exec(rest)
  const effort = tag?.[1]!.toLowerCase() ?? ''

  return m
    ? { text: rest.slice(0, m.index), after: m[1]!.replace(/\s*(?:and|&)\s*/g, ', '), effort }
    : { text: rest, after: '', effort }
}

// --- tool calls in words -----------------------------------------------------

const shortPath = (path: string) => path.split('/').filter(Boolean).slice(-2).join('/')

const firstLine = (text: string, max: number) => {
  const line = text.split('\n')[0]!.trim()

  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

const hostOf = (url: string) => /^[a-z]+:\/\/([^/?#]+)/i.exec(url)?.[1] ?? url

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** `tool` and `input` -> what it does in words, and the file it changed, if any. */
export const describeTool = (
  tool: string,
  input: Record<string, unknown>,
): { verb: string; target: string; file: string } => {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  const path = text('file_path') || text('notebook_path') || text('path')
  const file = EDIT_TOOLS.has(tool) ? path : ''

  switch (tool) {
    case 'Read':
      return { verb: 'Reading', target: shortPath(path), file }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { verb: 'Editing', target: shortPath(path), file }
    case 'Write':
      return { verb: 'Writing', target: shortPath(path), file }
    case 'Bash':
      return { verb: 'Running', target: firstLine(text('command'), 60), file }
    case 'Grep':
      return { verb: 'Searching', target: firstLine(text('pattern'), 40), file }
    case 'Glob':
      return { verb: 'Finding', target: firstLine(text('pattern'), 40), file }
    case 'WebFetch':
      return { verb: 'Fetching', target: hostOf(text('url')), file }
    case 'WebSearch':
      return { verb: 'Searching the web', target: firstLine(text('query'), 40), file }
    case 'Agent':
    case 'Task':
      return { verb: 'Delegating', target: firstLine(text('description'), 40), file }
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return { verb: 'Planning', target: '', file }
    default:
      // mcp__server__tool -> tool
      return { verb: tool.split('__').at(-1) ?? tool, target: '', file }
  }
}

// --- skins -------------------------------------------------------------------

export const SKINS: readonly SkinId[] = ['crab', 'bot', 'ghost']

const SKIN_LABEL: Record<SkinId, string> = { crab: 'Crab', bot: 'Bot', ghost: 'Ghost' }

const isSkin = (value: unknown): value is SkinId => typeof value === 'string' && (SKINS as readonly string[]).includes(value)

const isRunning = (a: AgentRow) => a.status === 'running'

// An avatar's mood says its agent's state before any word does.
export const moodOf = (a: AgentRow): Mood =>
  isRunning(a) ? 'working' : a.status === 'done' ? 'happy' : a.reason === 'lost' ? 'asleep' : 'failed'

// --- what the band and the panel say ---------------------------------------------

/** What the main loop is on: the active todo in its doing form, else the next one waiting, said as such. */
export const currentStep = (list: readonly TodoItem[]): string => {
  const active = list.find(t => t.status === 'in_progress')
  const next = list.find(t => t.status === 'pending')

  return active ? splitAfter(active.activeForm || active.content).text : next ? `Next: ${splitAfter(next.content).text}` : ''
}

/** An answer's first line of words, for its finished row. */
export const resultLine = (answer: string): string => {
  const line = answer
    .split('\n')
    .map(l => l.replace(/^[\s#>*\-]+/, '').replace(/[*_`]/g, '').trim())
    .find(l => /[a-z0-9]/i.test(l))

  return line === undefined ? '' : line.length > 140 ? `${line.slice(0, 139)}…` : line
}

// A failure that needs eyes never hides behind "Show more": it leads, then the newest.
export const sortFinished = (rows: readonly AgentRow[]): AgentRow[] => {
  const isLoud = (a: AgentRow) => a.status === 'failed' && a.reason !== 'lost'

  return [...rows].sort((a, b) => Number(isLoud(b)) - Number(isLoud(a)) || b.endedAt - a.endedAt)
}

/** The crew at a glance: how many run, are done, failed or were lost; zero counts left out. */
export const crewTally = (rows: readonly AgentRow[]): { text: string; color: string }[] => {
  const count = (test: (a: AgentRow) => boolean) => rows.filter(test).length

  return [
    { n: count(isRunning), text: 'running', mark: '●', color: 'success' },
    { n: count(a => a.status === 'done'), text: 'done', mark: '✓', color: 'secondaryText' },
    { n: count(a => a.status === 'failed' && a.reason !== 'lost'), text: 'failed', mark: '✗', color: 'error' },
    { n: count(a => a.reason === 'lost'), text: 'lost', mark: '–', color: 'inactive' },
  ]
    .filter(part => part.n > 0)
    .map(part => ({ text: `${part.mark} ${part.n} ${part.text}`, color: part.color }))
}

const SEGMENT_ALPHA: Record<TodoItem['status'], string> = { completed: '', in_progress: '80', pending: '' }

// One segment per todo: done filled, the active one half lit, the rest track.
// Discrete steps read as "2 of 5" at a glance, where a percent does not.
const segments = (Box: ElementConstructor<BoxProps>, list: readonly TodoItem[], color = ACCENT) => {
  const cells =
    list.length <= MAX_SEGMENTS
      ? list.map(t => (t.status === 'pending' ? TRACK : `${color}${SEGMENT_ALPHA[t.status]}`))
      : undefined
  const done = list.filter(t => t.status === 'completed').length

  return cells ? (
    <Box width="100%" columnGap={0.5} marginTop={0.25} flexWrap="nowrap">
      {cells.map(fill => (
        <Box flexGrow={1} minWidth={0} height={0.3} backgroundColor={fill} />
      ))}
    </Box>
  ) : (
    <Box width="100%" height={0.3} marginTop={0.25} backgroundColor={TRACK}>
      <Box width={`${Math.round((100 * done) / list.length)}%`} height={0.3} backgroundColor={color} />
    </Box>
  )
}

const textBar = (fraction: number, width: number) => {
  const filled = Math.round(width * Math.min(1, Math.max(0, fraction)))

  return ['█'.repeat(filled), '░'.repeat(width - filled)] as const
}

// Markdown's own characters, so a label draws as written.
const escapeMd = (text: string) => text.replace(/[\\`*_[\]()<>#|~!]/g, c => `\\${c}`)

const linkHref = (key: string) => `https://progress.invalid/${encodeURIComponent(key)}`

// A Markdown answer clamped for a narrow pane: headings become bold, a table
// keeps its raw text, the cut lands on a paragraph and a fence opened is closed.
export const clampMarkdown = (md: string, max: number): { text: string; isCut: boolean } => {
  const flat = md.replace(/^#{1,6}\s+(.+)$/gm, '**$1**')
  const isCut = flat.length > max
  let text = flat

  if (isCut) {
    const head = flat.slice(0, max)
    const paragraph = head.lastIndexOf('\n\n')

    text = `${paragraph > max / 2 ? head.slice(0, paragraph) : head}…`
  }

  return { text: (text.match(/^```/gm) ?? []).length % 2 === 1 ? `${text}\n\`\`\`` : text, isCut }
}

const hasTable = (md: string) => /^\s*\|?\s*:?-{3,}/m.test(md)

// --- the clock ---------------------------------------------------------------

let ticker: { cancel: () => void } | undefined

// Redraws the running elapsed times once a second, and only while one runs.
// Idempotent: any event of a live agent calls it, so a lost ticker heals.
const startTicker = ($: EngineInterface) => {
  ticker ??= $.clock.every(1000, async () => {
    try {
      const t = await $.clock.now()
      await update($, now, () => t)

      if ((await read($, agents)).some(isRunning)) {
        return
      }

      ticker?.cancel()
      ticker = undefined

      // A spawn may have landed between the read and the cancel.
      if ((await read($, agents)).some(isRunning)) {
        startTicker($)
      }
    } catch {
      ticker?.cancel()
      ticker = undefined
    }
  })
}

// One pane for both views: two panes made the editor draw its own tab strip over the header.
const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: 'Progress' })

const showView = async ($: EngineInterface, wanted: PaneView) => {
  await update($, view, () => wanted)
  // Remembering the choice is a nicety: a store that refuses it must not break the switch.
  await $.store.set('view', wanted).catch(() => undefined)
}

// `summary` estimates locally: no token-count requests, so it is free to run every turn.
const refreshContext = async ($: EngineInterface) => {
  const [usage, at] = await Promise.all([$.session.usage({ breakdown: 'summary' }), $.clock.now()])

  await update($, context, () => snapshotOf(usage, at))
}

// --- the waiting list ----------------------------------------------------------
//
// Kept in $.store under `waiting:<repository top>` (the session's root outside
// a repository), so it outlives a window reload and carries over to the next
// session in the project, wherever in the tree it starts: the questions left
// open on Friday are still there on Monday. $.state holds the drawn copy,
// which redraws the panel on a change; it alone would end with the process.

// A `$` call whose failure is no reason to stop: a file that is not there.
const quiet = async <T,>(call: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await call()
  } catch {
    return undefined
  }
}

// Said once per process and reason, in the transcript: a store that cannot be
// read or a tool that did not register must be diagnosable, not silent.
const said = new Set<string>()

const warn = ($: EngineInterface, reason: string, text: string) => {
  if (said.has(reason)) {
    return
  }

  said.add(reason)

  try {
    $.ui.log(`progress: ${text}`)
  } catch {
    // Nowhere to say it.
  }
}

// The repository the session's root is in: its top (a worktree's own), and
// where its HEAD file is. Found once per root, walking up; outside a
// repository, the root itself and no HEAD.
const repoCache = new Map<string, { top: string; head: string }>()

const repoOf = async ($: EngineInterface): Promise<{ top: string; head: string }> => {
  const root = (await quiet(() => $.session.root())) ?? ''
  const cached = repoCache.get(root)

  if (cached !== undefined) {
    return cached
  }

  let found = { top: root, head: '' }

  for (let dir = root, depth = 0; depth < 12 && dir.startsWith('/'); depth += 1) {
    const here = dir

    if ((await quiet(() => $.fs.read(`${here}/.git/HEAD`)))?.trim()) {
      found = { top: here, head: `${here}/.git/HEAD` }
      break
    }

    // A worktree's `.git` is a file naming its own git directory.
    const gitdir = await quiet(async () => /^gitdir:\s*(.+)$/m.exec(await $.fs.read(`${here}/.git`))?.[1]?.trim())

    if (gitdir) {
      found = { top: here, head: `${gitdir.startsWith('/') ? gitdir : `${here}/${gitdir}`}/HEAD` }
      break
    }

    const parent = here.replace(/\/[^/]*$/, '')

    if (parent === here || parent === '') {
      break
    }

    dir = parent
  }

  if (root) {
    repoCache.set(root, found)
  }

  return found
}

// The branch checked out now; '' outside a repository.
const branchAt = async ($: EngineInterface): Promise<string> => {
  const { head } = await repoOf($)

  return head ? branchOfHead((await quiet(() => $.fs.read(head))) ?? '') : ''
}

// Changes run one at a time, each on the stored copy read fresh: a change
// another window of the project made is built on, not written over. A store
// that fails to read, or holds what is no list, is never written: the change
// stays in this window's drawn copy, and the reason is said once.
let waitingQueue: Promise<unknown> = Promise.resolve()

const changeWaiting = ($: EngineInterface, change: (list: WaitList) => WaitList): Promise<WaitList> => {
  const run = waitingQueue.then(async () => {
    const { top } = await repoOf($)
    const key = `waiting:${top}`
    const drawn = await read($, waiting)
    let raw: unknown
    let isUnreadable = false

    try {
      raw = await $.store.get(key)
    } catch {
      isUnreadable = true
    }

    const stored = parseWaitList(raw)
    const isCorrupt = !isUnreadable && raw !== undefined && stored === undefined
    const base = pickNewer(stored, drawn, top)
    const changed = change(base)

    if (changed !== drawn) {
      await update($, waiting, () => changed)
    }

    if (changed !== base) {
      if (isUnreadable || isCorrupt) {
        warn($, `read:${key}`, `the Waiting list in the store could not be ${isCorrupt ? 'understood' : 'read'}; changes stay in this window and the stored list is left as it is.`)
      } else {
        try {
          await $.store.set(key, toStored(changed))
        } catch {
          warn($, `write:${key}`, 'the Waiting list could not be saved; changes stay in this window until a save succeeds.')
        }
      }
    }

    return changed
  })

  waitingQueue = run.catch(() => undefined)

  return run
}

const addWaiting = async ($: EngineInterface, drafts: readonly Draft[], by: WaitItem['by']) => {
  const [at, branch] = await Promise.all([$.clock.now(), branchAt($)])
  let added = { ids: [] as number[], refused: [] as string[] }
  const list = await changeWaiting($, l => {
    const r = addDrafts(l, drafts, { at, branch, by })

    added = { ids: r.ids, refused: r.refused }

    return r.list
  })

  // A new question brings a closed waiting band back.
  if (added.ids.length > 0) {
    await update($, isWaitingBandHidden, () => false)
  }

  if (added.refused.length > 0) {
    warn($, `full:${list.root}`, `the Waiting list is full (${MAX_OPEN} open); new questions are not added until some are cleared.`)
  }

  return { list, ...added }
}

// What the main loop's own tool call added this turn, by question: the reply
// is still read, but a question already added in other words is not added
// again (isCoveredBy, within this turn only).
let addedThisTurn: string[] = []

// What Claude was last told of the open items (reminderSignature); undefined
// before the first prompt of the conversation.
let remindedSignature: string | undefined

// Prompts nobody typed: they answer no question, so they carry no reminder.
// `sdk` is the host's turn: in the editor extension, the person's own prompt,
// so it counts as typed where the session draws on a surface; headless
// (`-p`, nothing drawn) it does not. A plugin's prompt counts only `asUser`.
const AUTOMATED_ORIGINS: ReadonlySet<string> = new Set([
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'coordinator',
  'observer',
  'observer-activity',
  'channel',
  'projects-relay',
  'auto-continuation',
])

const isTyped = async ($: EngineInterface, origin: PromptSubmitInput['origin']) => {
  if (AUTOMATED_ORIGINS.has(origin.kind)) {
    return false
  }

  if (origin.kind === 'plugin') {
    return origin.asUser === true
  }

  return origin.kind !== 'sdk' || ((await quiet(() => $.session.surfaces())) ?? []).length > 0
}

const showWaiting = async ($: EngineInterface) => {
  await showView($, 'waiting')
  await openPane($)
}

// Ages in the Waiting view are minutes and hours: while it shows and no agent
// runs (whose ticker redraws every second), the clock moves once a minute.
let minuteTicker: { cancel: () => void } | undefined

const startMinuteTicker = ($: EngineInterface) => {
  minuteTicker ??= $.clock.every(60_000, async () => {
    try {
      if ((await read($, view)) !== 'waiting' || (await read($, agents)).some(isRunning)) {
        return
      }

      const t = await $.clock.now()

      await update($, now, () => t)
    } catch {
      minuteTicker?.cancel()
      minuteTicker = undefined
    }
  })
}

// --- writes ------------------------------------------------------------------

const patchRow = ($: EngineInterface, id: string, patch: (a: AgentRow) => AgentRow) =>
  update($, agents, rows => (rows.some(a => a.id === id) ? rows.map(a => (a.id === id ? patch(a) : a)) : rows))

// The main loop's list feeds the band; a subagent's feeds its row and detail.
const recordTaskCall = async (
  $: EngineInterface,
  tool: string,
  e: { readonly agentId?: string },
  r: { deny?: string; isError?: boolean; result?: unknown; text?: string },
) => {
  if (r.deny !== undefined || r.isError) {
    return
  }

  const id = e.agentId
  const input = e as unknown as Record<string, unknown>

  if (id === undefined) {
    const list = applyTaskCall(await read($, todos), tool, input, r.result, r.text ?? '')

    if (list !== undefined) {
      await update($, todos, () => list)
      await update($, isBandHidden, () => false)
    }

    return
  }

  const detail = await read($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }))
  const list = applyTaskCall(detail.todos, tool, input, r.result, r.text ?? '')

  if (list !== undefined) {
    await patchRow($, id, a => ({ ...a, todos: summarize(list) }))
    await update($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }), d => ({ ...d, todos: list }))
  }
}

const resetAll = async ($: EngineInterface) => {
  ticker?.cancel()
  ticker = undefined

  await Promise.all([
    update($, todos, () => []),
    update($, agents, () => []),
    update($, archive, () => ({ tokens: {}, firstStart: 0 })),
    update($, main, () => ({})),
    update($, title, () => ''),
    update($, expanded, () => []),
    update($, selected, () => ''),
    update($, isBandHidden, () => false),
    update($, context, () => EMPTY_CONTEXT),
    update($, contextOpen, () => []),
  ])
}

// --- /progress-demo: fake state to see the band and panel without real agents ---

const demoTokens = (k: number): Tokens => ({ input: k * 200, output: k * 60, cacheRead: k * 740, cacheWrite: 0 })

const demoAgent = (order: number, id: string, label: string, role: Role, effort: string, t: number, ago: number, k: number): AgentRow => ({
  id,
  order,
  label,
  role,
  model: 'claude-opus-5-5',
  effort,
  status: 'done',
  reason: '',
  startedAt: t - ago,
  endedAt: t - ago + 17_000,
  steps: 6,
  tokens: demoTokens(k),
  context: k * 1000,
  todos: { done: 4, total: 4, current: '' },
  task: label,
  activity: '',
  result: 'Done: notes are in docs/launch.md, with three takeaways for the page.',
  isWorkflow: false,
})

const HERO = ['Outline', 'Hero copy', 'Feature grid', 'Pricing', 'Footer']

const demoWait = (id: number, question: string, context: string, at: number, asks: number): WaitItem => ({
  id,
  question,
  context,
  branch: 'feat/launch-kit',
  askedAt: at,
  lastAskedAt: at,
  asks,
  by: 'tool',
  resolvedAt: 0,
  resolvedBy: '',
  isDemo: true,
})

const runDemo = async ($: EngineInterface) => {
  const t = await $.clock.now()

  await update($, title, () => 'Launch kit')
  await update($, isBandHidden, () => false)
  await update($, main, () => ({ 'claude-opus-5-5': demoTokens(30) }))
  await update($, todos, () => [
    { content: 'Research competitor launches', status: 'completed', activeForm: '' },
    { content: 'Design the launch graphics', status: 'completed', activeForm: '' },
    { content: 'Build the landing page', status: 'in_progress', activeForm: 'Building the landing page' },
    { content: 'Audit the page for accessibility', status: 'in_progress', activeForm: '' },
    { content: 'Review the whole kit (after 1, 2, 3) [xhigh]', status: 'pending', activeForm: '' },
  ])
  await update($, agents, () => [
    demoAgent(0, 'demo-research', 'Research competitor launches', 'researcher', 'high', t, 40_000, 44),
    { ...demoAgent(1, 'demo-design', 'Design the launch graphics', 'designer', 'medium', t, 35_000, 39), status: 'failed', reason: 'aborted', result: '' },
    {
      ...demoAgent(2, 'demo-build', 'Build the landing page', 'dev', 'low', t, 2_000, 5),
      status: 'running',
      endedAt: 0,
      activity: 'Editing app/page.tsx',
      result: '',
      todos: { done: 0, total: HERO.length, current: HERO[0]! },
    },
    {
      ...demoAgent(3, 'demo-audit', 'Audit the page for accessibility', 'reviewer', 'high', t, 9_000, 21),
      status: 'running',
      endedAt: 0,
      activity: 'Searching aria-label',
      result: '',
      todos: null,
    },
  ])
  await update($, atom({ plugin: 'progress', key: 'detail', id: 'demo-build' } as const, EMPTY_DETAIL, { shape: 'detail-1' }), () => ({
    ...EMPTY_DETAIL,
    prompt: 'Build the landing page from the outline in docs/launch.md. Use the existing design tokens; keep it one page.',
    type: 'general-purpose',
    todos: HERO.map((content, i) => ({ content, status: i === 0 ? 'in_progress' : 'pending', activeForm: '' })),
    tools: [
      { tool: 'Read', target: 'docs/launch.md', isError: false, ms: 120, at: t - 1500 },
      { tool: 'Bash', target: 'pnpm test', isError: true, ms: 3100, at: t - 1000 },
      { tool: 'Edit', target: 'app/page.tsx', isError: false, ms: 80, at: t - 400 },
    ],
    toolCount: 3,
    errorCount: 1,
    files: [{ path: '/tmp/launch/app/page.tsx', edits: 1 }],
  }))
  await update($, now, () => t)
  // Drawn only: toStored leaves demo items out, and Claude is never told of them.
  await changeWaiting($, l => ({
    ...l,
    items: [
      ...l.items.filter(i => !i.isDemo),
      demoWait(901, 'Push feat/launch-kit to origin now?', 'Launch kit, CI is green', t - 3 * 86_400_000, 2),
      demoWait(902, 'Warm or cool palette for the hero graphics?', 'The design agent waits on this', t - 2 * 3_600_000, 1),
      demoWait(903, 'Land the page as one commit or three?', '', t - 4 * 60_000, 1),
      { ...demoWait(900, 'Reuse the existing design tokens?', '', t - 86_400_000, 1), resolvedAt: t - 600_000, resolvedBy: 'claude' as const },
    ],
  }))
  startTicker($)
  void openPane($)

  // Walks the builder through its todos, then finishes it and the main task.
  for (let step = 1; step <= HERO.length; step += 1) {
    $.clock.after(step * 4000, () => {
      void (async () => {
        const isLast = step === HERO.length
        const end = await $.clock.now()

        await patchRow($, 'demo-build', a => ({
          ...a,
          steps: a.steps + 2,
          tokens: demoTokens(5 + step * 7),
          context: (5 + step * 7) * 1000,
          activity: isLast ? '' : `Editing app/${HERO[step]!.toLowerCase().replace(/ /g, '-')}.tsx`,
          todos: { done: step, total: HERO.length, current: HERO[step] ?? '' },
          ...(isLast ? { status: 'done' as const, endedAt: end } : {}),
        }))
        await update($, atom({ plugin: 'progress', key: 'detail', id: 'demo-build' } as const, EMPTY_DETAIL, { shape: 'detail-1' }), d => ({
          ...d,
          todos: HERO.map((content, i) => ({
            content,
            status: (i < step ? 'completed' : i === step ? 'in_progress' : 'pending') as TodoItem['status'],
            activeForm: '',
          })),
          answer: isLast ? '## Done\n\nThe landing page is built: **5 sections**, tests pass.\n\n- `app/page.tsx`\n- `app/pricing.tsx`' : '',
        }))

        if (isLast) {
          await patchRow($, 'demo-audit', a => ({ ...a, status: 'done', endedAt: end, activity: '', result: 'Two contrast failures in the footer; everything else passes.' }))
          await patchRow($, 'demo-build', a => ({ ...a, result: 'The landing page is built: 5 sections, tests pass.' }))
          await update($, todos, list =>
            list.map(item => (item.status === 'in_progress' ? { ...item, status: 'completed' as const } : item)),
          )
          // The demo's waiting items go with it: they must not linger among real ones.
          await changeWaiting($, withoutDemo)
        }
      })()
    })
  }
}

// --- hooks -------------------------------------------------------------------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'agents-panel',
      description: 'Open the agents panel (model, status, time, tokens, cost)',
    })

    await $.command.register({
      name: 'agents-skin',
      description: 'Pick the agents panel avatars: crab, bot or ghost',
    })

    await $.command.register({
      name: 'progress-demo',
      description: 'Preview the band and the Agents and Waiting tabs with fake data',
    })

    await $.command.register({
      name: 'context-panel',
      description: 'Open the Context view (live context-window usage)',
    })

    await $.command.register({
      name: 'waiting-panel',
      description: 'Open the Waiting view (questions and approvals Claude is waiting on you for)',
    })

    // Not behind ToolSearch: the system-prompt section names it, and a call
    // must not cost a search first. Served at tool.call below, ahead of the
    // permission check, so recording a question never asks for permission.
    try {
      await $.tool.register({ name: 'waiting', description: TOOL_DESCRIPTION, inputSchema: TOOL_SCHEMA, isDeferred: false })
    } catch (error) {
      warn($, 'register', `the Waiting tool could not be registered (${String(error)}); questions are only read from Claude's replies.`)
    }

    remindedSignature = undefined
    void changeWaiting($, l => l).catch(() => undefined)
    startMinuteTicker($)

    // A store that fails must not stop the session from starting: the defaults stand.
    const [stored, storedView] = await Promise.all([quiet(() => $.store.get('skin')), quiet(() => $.store.get('view'))])

    if (isSkin(stored)) {
      await update($, skin, () => stored)
    }

    if (isView(storedView)) {
      await update($, view, () => storedView)
    }

    void openPane($)
    void refreshContext($).catch(() => undefined)

    // $.state outlives a reload and a resume; the ticker, a module variable, does not.
    const [listed, t] = await Promise.all([$.agent.list(), $.clock.now()])

    await update($, agents, rows => settleStale(rows, new Map(listed.map(a => [a.id, a.status])), t))
    await update($, now, () => t)
    startTicker($)

    return next(e)
  })

  // A /clear starts a fresh conversation in the same process, with no session.start.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await resetAll($)
      // A fresh conversation knows none of the open items: its first prompt is told.
      remindedSignature = undefined
      addedThisTurn = []
    }

    return next(e)
  })

  on('command.run', { command: 'progress-demo' }, async $ => {
    await runDemo($)

    return { text: 'Progress demo running for ~20s: see the Agents and Waiting tabs (and the band, where your surface draws one).' }
  })

  on('command.run', { command: 'agents-panel' }, async $ => {
    await update($, selected, () => '')
    await showView($, 'agents')
    await openPane($)

    return { text: 'Agents view opened.' }
  })

  on('command.run', { command: 'waiting-panel' }, async $ => {
    await showWaiting($)

    return { text: 'Waiting view opened.' }
  })

  on('command.run', { command: 'context-panel' }, async $ => {
    await showView($, 'context')
    await openPane($)
    await refreshContext($)

    return { text: 'Context view opened.' }
  })

  // After each main-thread turn (and when a rate-limit window moves).
  on('session.measure', async ($, e, next) => {
    await refreshContext($).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'agents-skin' }, async ($, e) => {
    const wanted = e.args.trim().toLowerCase()

    if (!isSkin(wanted)) {
      return { text: `Avatars: ${SKINS.join(', ')}. Now: ${await read($, skin)}.` }
    }

    await update($, skin, () => wanted)
    await $.store.set('skin', wanted)

    return { text: `Agents panel avatars: ${SKIN_LABEL[wanted]}.` }
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    if (e.session_title) {
      const name = e.session_title
      await update($, title, () => name)
    }

    return next(e)
  })

  // The main loop's todo list drives the band; a subagent's drives its row.
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const r = await next(e)

    // A denied or failed write never became the list.
    if (r.deny !== undefined || r.isError) {
      return r
    }

    const list = e.todos.map(t => ({ ...t }))
    const id = e.agentId

    if (id === undefined) {
      await update($, todos, () => list)
      await update($, isBandHidden, () => false)
    } else {
      await patchRow($, id, a => ({ ...a, todos: summarize(list) }))
      await update($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }), d => ({ ...d, todos: list }))
    }

    return r
  })

  // TaskCreate and TaskUpdate replaced TodoWrite: the same list, built one task at a time.
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const r = await next(e)

    await recordTaskCall($, e.tool, e, r)

    return r
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const r = await next(e)

    await recordTaskCall($, e.tool, e, r)

    return r
  })

  // The mod's own tool: Claude adds what it waits on the person for, and
  // resolves what the person answered. Answered here, ahead of the permission
  // check: it writes nothing but the mod's own list.
  on('tool.call', { tool: 'mcp__progress__waiting' }, async ($, e) => {
    // A subagent cannot reach the person: its questions go to the lead, whose call adds them.
    if (e.agentId !== undefined) {
      return { deny: 'Only the main conversation keeps the Waiting list. Put the question in your report instead.' }
    }

    const input = readToolInput(e as unknown as Record<string, unknown>)

    if (input.add.length === 0 && input.resolve.length === 0) {
      return { deny: 'Nothing to do: give `add` (items with a `question`) or `resolve` (ids).' }
    }

    const at = await $.clock.now()
    let resolved: number[] = []

    if (input.resolve.length > 0) {
      await changeWaiting($, l => {
        const r = resolveIds(l, input.resolve, 'claude', at)

        resolved = r.ids

        return r.list
      })
    }

    const added = input.add.length > 0 ? await addWaiting($, input.add, 'tool') : undefined

    // Only what landed counts: the reply is then not asked to add it again.
    if (added !== undefined && added.ids.length > 0) {
      const list = added.list

      addedThisTurn = [...addedThisTurn, ...added.ids.map(id => list.items.find(i => i.id === id)?.question ?? '').filter(Boolean)]
    }

    const open = realOpen(added?.list ?? (await read($, waiting)))
    const ids = (list: readonly number[]) => list.map(id => `#${id}`).join(', ')
    const missed = input.resolve.filter(id => !resolved.includes(id))
    const text = [
      added && added.ids.length > 0 ? `On the list: ${ids(added.ids)}.` : '',
      added && added.refused.length > 0 ? `Not added, the list is full (${MAX_OPEN} open): ${added.refused.map(q => `"${q}"`).join(', ')}. Ask the person to clear some.` : '',
      resolved.length > 0 ? `Resolved ${ids(resolved)}.` : '',
      missed.length > 0 ? `Not open: ${ids(missed)}.` : '',
      `Open now: ${open.length > 0 ? ids(open.map(i => i.id)) : 'none'}.`,
    ]

    return { result: text.filter(Boolean).join(' ') }
  }).catch(() => ({ deny: 'The Waiting list could not be changed just now.' }))

  // Every subagent tool call: the row's activity line, and the detail's log.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId

    if (id === undefined) {
      return next(e)
    }

    const { verb, target, file } = describeTool(e.tool, e as unknown as Record<string, unknown>)
    const activity = target ? `${verb} ${target}` : verb
    const startedAt = await $.clock.now()

    await patchRow($, id, a => (a.activity === activity ? a : { ...a, activity }))

    const r = await next(e)
    const at = await $.clock.now()
    const isError = r.deny !== undefined || r.isError === true
    const entry: ToolEntry = { tool: e.tool.split('__').at(-1) ?? e.tool, target, isError, ms: at - startedAt, at }

    await update($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }), d => {
      const files =
        file && !isError
          ? d.files.some(f => f.path === file)
            ? d.files.map(f => (f.path === file ? { ...f, edits: f.edits + 1 } : f))
            : [...d.files, { path: file, edits: 1 }].slice(-40)
          : d.files

      return {
        ...d,
        tools: [...d.tools, entry].slice(-50),
        toolCount: d.toolCount + 1,
        errorCount: d.errorCount + (isError ? 1 : 0),
        files,
      }
    })

    return r
  })

  // Subagent start: next() resolves once it has started, so nothing waits on it.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)

    if (started.deny !== undefined || !started.agentId) {
      return started
    }

    const id = started.agentId
    const [t, rows, list] = await Promise.all([$.clock.now(), read($, agents), read($, todos)])

    // A resumed agent (SendMessage, a teammate back from disk) keeps its row.
    if (rows.some(a => a.id === id)) {
      await patchRow($, id, a => ({ ...a, status: 'running', reason: '', endedAt: 0, result: '' }))
      await update($, now, () => t)
      startTicker($)

      return started
    }

    const label = e.name || e.description || e.subagentType
    const about = `${label} ${e.prompt.slice(0, 400)}`
    const row: AgentRow = {
      id,
      // Set against the rows at write time, below.
      order: 0,
      label,
      role: roleOf(`${e.subagentType} ${label}`),
      model: started.model,
      effort: '',
      status: 'running',
      reason: '',
      startedAt: t,
      endedAt: 0,
      steps: 0,
      tokens: ZERO,
      context: 0,
      todos: null,
      task: '',
      activity: '',
      result: '',
      isWorkflow: e.workflow !== undefined,
    }
    let dropped: AgentRow[] = []

    await update($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }), () => ({ ...EMPTY_DETAIL, prompt: e.prompt.slice(0, 2000), type: e.subagentType }))
    await update($, now, () => t)
    // Matched against the rows at write time: parallel spawns must not take one todo twice.
    await update($, agents, all => {
      const order = Math.max(-1, ...all.map(a => a.order)) + 1
      const trimmed = trimAgents([...all, { ...row, order, task: matchTask(list, new Set(all.map(a => a.task)), about) }])

      // The last try's is the one written.
      dropped = trimmed.dropped

      return trimmed.kept
    })

    // Trimmed rows' usage stays in the totals.
    if (dropped.length > 0) {
      const gone = dropped

      await update($, archive, a => ({
        firstStart: Math.min(...gone.map(r => r.startedAt), a.firstStart || Infinity),
        tokens: gone.reduce((acc, r) => ({ ...acc, [r.model]: addTokens(acc[r.model] ?? ZERO, r.tokens) }), a.tokens),
      }))
    }

    startTicker($)

    if (rows.length === 0) {
      void openPane($)
    }

    return started
  })

  // Every model call, main or subagent. The chunks pass through untouched; the
  // usage is read once the response is whole.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    const u = r.usage
    const id = e.agentId

    if (u === null) {
      return r
    }

    const rows = id === undefined ? [] : await read($, agents)

    // The main loop, and any agent without a row (a fork, a trimmed row): its
    // cost still counts in the totals.
    if (id === undefined || !rows.some(a => a.id === id)) {
      await update($, main, m => ({ ...m, [u.model]: addUsage(m[u.model] ?? ZERO, u) }))

      return r
    }

    const effort = e.effort === undefined ? '' : String(e.effort)

    await patchRow($, id, a => ({
      ...a,
      model: u.model,
      effort: effort || a.effort,
      steps: a.steps + 1,
      tokens: addUsage(a.tokens, u),
      context: u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens,
    }))
    startTicker($)

    return r
  })

  // A finished subagent woken again (SendMessage) runs another turn.
  on('turn.start', async ($, e, next) => {
    const id = e.agentId

    if (id === undefined) {
      addedThisTurn = []
    }

    if (id !== undefined && (await read($, agents)).some(a => a.id === id && a.status !== 'running')) {
      await patchRow($, id, a => ({ ...a, status: 'running', reason: '', endedAt: 0, result: '' }))
      startTicker($)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const id = e.agentId

    // The main loop's reply: the questions it ends on go on the Waiting list,
    // but for those the tool already added this turn. Either way the drawn
    // copy is refreshed from the store, for another window's changes.
    if (id === undefined) {
      const added = addedThisTurn

      addedThisTurn = []

      const drafts = e.reason === 'answer' ? trailingQuestions(e.answer).filter(d => !isCoveredBy(d.question, added)) : []

      await (drafts.length > 0 ? addWaiting($, drafts, 'reply') : changeWaiting($, l => l)).catch(() => undefined)
    }

    if (id !== undefined) {
      const t = await $.clock.now()
      const reason: EndReason = e.reason === 'answer' ? '' : e.reason

      await patchRow($, id, a => ({ ...a, status: reason ? 'failed' : 'done', reason, endedAt: t, activity: '', result: resultLine(e.answer) }))
      await update($, atom({ plugin: 'progress', key: 'detail', id: id } as const, EMPTY_DETAIL, { shape: 'detail-1' }), d => ({ ...d, answer: e.answer.slice(0, 8000) }))
    }

    return next(e)
  })

  // When to use the Waiting tool. Only where the model can call it: a request
  // without it (a teammate's, the tool not registered) gets no section.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    if (!e.tools.includes('mcp__progress__waiting') || e.traits.includes('teammate')) {
      return composed
    }

    return { ...composed, sections: [...composed.sections, { id: 'progress:waiting', text: PROMPT_SECTION, scope: 'session' as const }] }
  })

  // A prompt the person sends carries the open items and their ids, so Claude
  // can resolve what it answers. Prompt context, not the system prompt: the
  // list changes, and a system prompt that changes breaks the prompt cache.
  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta || !(await isTyped($, e.origin))) {
      return next(e)
    }

    // Read fresh: another window of the project may have changed the list.
    // Told only when what is open changed since Claude was last told (and at
    // a conversation's first prompt): not a reminder on every message.
    const note = await quiet(async () => {
      const list = await changeWaiting($, l => l)
      const signature = reminderSignature(list)

      if (signature === remindedSignature) {
        return ''
      }

      remindedSignature = signature

      return reminderText(list, await $.clock.now())
    })

    return next(note ? { ...e, context: [...(e.context ?? []), note] } : e)
  })

  // --- the band above the prompt ---------------------------------------------

  // Shows while the main todos are open, or without its bar while an agent runs.
  // What it says first is what is being done now: the count and the crew follow.
  //
  // Open Waiting items add a "● 2 waiting" button. With nothing else to show
  // and Claude idle, the band says them alone, with the oldest: the one just
  // asked is in the reply above, the one forgotten for days is not. Not while Claude
  // works: then nothing waits on the person yet. Closed, it comes back with the
  // next new item.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const [list, rows, name, isHidden, chosenSkin, waitList, isWaitingHidden] = await Promise.all([
      read($, todos),
      read($, agents),
      read($, title),
      read($, isBandHidden),
      read($, skin),
      read($, waiting),
      read($, isWaitingBandHidden),
    ])
    const { done, total } = summarize(list)
    const running = rows.filter(isRunning).length
    const hasOpenTodos = total > 0 && done < total
    // Demo items preview the pane, not the band.
    const waitingOpen = realOpen(waitList)
    const isWork = hasOpenTodos || running > 0
    const isWaitingOnly = !isWork && waitingOpen.length > 0 && !e.props.isWorking && !isWaitingHidden

    if (e.props.hasSurvey || (isWork ? isHidden : !isWaitingOnly)) {
      return next(e)
    }

    const headline = hasOpenTodos ? currentStep(list) || name || 'Tasks' : `${plural(running, 'agent')} working`
    const crew = running > 0 ? `${running} running` : rows.length > 0 ? plural(rows.length, 'agent') : 'Agents'
    const close = () => update($, isBandHidden, () => true)
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const waitingLabel = `● ${waitingOpen.length} waiting`
    const isFlat = e.surface === 'terminal' || !('Svg' in els)

    if (isWaitingOnly) {
      // Its own flag: closing it leaves the todo band alone, and a new item brings it back.
      const closeWaiting = () => update($, isWaitingBandHidden, () => true)
      const lead = `${waitingOpen.length} waiting on you`
      const oldest = waitingOpen.at(-1)!
      const t = await quiet(() => $.clock.now())
      const oldestLine = t === undefined ? oldest.question : `${oldest.question} (${fmtAge(t - oldest.askedAt)})`

      if (isFlat) {
        return (
          <Box gap={1}>
            <Text color={ACCENT}>●</Text>
            <Box flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">
                <Text bold>{lead}</Text>
                <Text dimColor> · {oldestLine}</Text>
              </Text>
            </Box>
            <Button key="waiting" plain dimColor hotkey="w" onPress={() => void showWaiting($)} label="Open" />
            <Button key="close" plain dimColor role="dismiss" onPress={closeWaiting} label="✕" />
          </Box>
        )
      }

      const { Svg } = els

      return (
        <Box borderStyle="round" borderColor="claude" paddingX={1} columnGap={1} flexWrap="nowrap" alignItems="center">
          <Svg source={avatarSvg(chosenSkin, { seed: MASCOT, mood: 'idle' })} alt="Waiting on you" width={40} />
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">
              {lead}
            </Text>
            <Text size="caption" color="secondaryText" wrap="truncate-end">
              {oldestLine}
            </Text>
          </Box>
          <Button key="waiting" plain onPress={() => void showWaiting($)} label="Open" />
          <Button key="close" plain dimColor role="dismiss" onPress={closeWaiting} label="✕" />
        </Box>
      )
    }

    if (isFlat) {
      const [full, empty] = textBar(total === 0 ? 0 : done / total, 16)

      return (
        <Box gap={1}>
          <Text color={ACCENT}>●</Text>
          <Box flexShrink={1} minWidth={0}>
            <Text bold wrap="truncate-end">
              {headline}
            </Text>
          </Box>
          {hasOpenTodos && (
            <Text>
              <Text color={ACCENT}>{full}</Text>
              <Text dimColor>{empty}</Text>
            </Text>
          )}
          {hasOpenTodos && (
            <Text>
              {done}/{total}
            </Text>
          )}
          {waitingOpen.length > 0 && <Button key="waiting" plain dimColor hotkey="w" onPress={() => void showWaiting($)} label={waitingLabel} />}
          <Button key="agents" plain dimColor hotkey="a" onPress={() => openPane($)} label={crew} />
          <Button key="close" plain dimColor role="dismiss" onPress={close} label="✕" />
        </Box>
      )
    }

    const { Svg } = els
    const mood = e.props.isWorking || running > 0 ? 'working' : 'idle'

    return (
      <Box borderStyle="round" borderColor="claude" paddingX={1} columnGap={1} flexWrap="nowrap" alignItems="center">
        <Svg source={avatarSvg(chosenSkin, { seed: MASCOT, mood })} alt={mood === 'working' ? 'Working' : 'Waiting'} width={40} />
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate-end">
            {headline}
          </Text>
          {hasOpenTodos && segments(Box, list)}
        </Box>
        {hasOpenTodos && (
          <Text tabular color="secondaryText">
            {done}/{total}
          </Text>
        )}
        {waitingOpen.length > 0 && <Button key="waiting" plain onPress={() => void showWaiting($)} label={waitingLabel} />}
        <Button key="agents" plain onPress={() => openPane($)} label={crew} />
        <Button key="close" plain dimColor role="dismiss" onPress={close} label="✕" />
      </Box>
    )
  })

  // --- the agents panel ------------------------------------------------------
  //
  // The editor draws every Button as a bordered native button, so the actions
  // inside the body are Markdown links, which it draws as plain links. The
  // terminal gets Buttons with hotkeys instead, and no avatars.
  //
  // Each row leads with what a glance is for: who (the avatar, the name), what
  // it is doing or what it answered, then the small print (model, cost).

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [chosenView, snap, contextOpened, waitList, copiedId] = await Promise.all([
      read($, view),
      read($, context),
      read($, contextOpen),
      read($, waiting),
      read($, waitingCopied),
    ])
    const [rows, mainTokens, archived, clock, list, name, opened, chosenId, chosenSkin] = await Promise.all([
      read($, agents),
      read($, main),
      read($, archive),
      read($, now),
      read($, todos),
      read($, title),
      read($, expanded),
      read($, selected),
      read($, skin),
    ])
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = els
    const isTerminal = e.surface === 'terminal'
    const Svg = !isTerminal && 'Svg' in els ? els.Svg : undefined
    const Select = 'Select' in els ? els.Select : undefined
    const chosen = rows.find(a => a.id === chosenId)
    const detail = chosen ? await read($, atom({ plugin: 'progress', key: 'detail', id: chosen.id } as const, EMPTY_DETAIL, { shape: 'detail-1' })) : EMPTY_DETAIL

    const toggle = (key: string) => update($, expanded, f => (f.includes(key) ? f.filter(s => s !== key) : [...f, key]))
    const select = (id: string) => update($, selected, () => id)
    const copy = (text: string) => $.ui.copy({ text, surface: e.surface })
    const elapsedOf = (a: AgentRow) => (isRunning(a) ? Math.max(clock, a.startedAt) : a.endedAt) - a.startedAt

    // --- pieces ---

    const link = (key: string, label: string, onPress: () => unknown, hotkey?: string, isStrong = false) => {
      if (isTerminal) {
        return <Button key={key} plain dimColor={!isStrong} hotkey={hotkey} onPress={() => void onPress()} label={label} />
      }

      const href = linkHref(key)
      // The editor draws a pressable link as a <button>, which centres its text:
      // a label that wraps came out centred. One link per word keeps each button
      // a single word, so the wrapping happens in the left-aligned block around them.
      const text = label
        .split(/\s+/)
        .filter(Boolean)
        .map(word => `[${isStrong ? `**${escapeMd(word)}**` : escapeMd(word)}](${href})`)
        .join(' ')

      return <Markdown key={key} text={text} pressableLinks={[href]} onLinkPress={() => void onPress()} />
    }

    // One line of actions: Markdown links in the editor, which draws a Button
    // as a bordered native button; Buttons in the terminal. Several links share
    // one Markdown, so the line stays one block the row's nowrap can hold.
    const actions = (key: string, parts: readonly Action[], lead?: string) => {
      if (isTerminal) {
        return (
          <Box key={key} flexWrap="nowrap" columnGap={2}>
            {lead !== undefined && (
              <Box flexShrink={1} minWidth={0}>
                <Text dimColor wrap="truncate-end">
                  {lead}
                </Text>
              </Box>
            )}
            {parts.map(p => (
              <Button key={`${key}-${p.id}`} plain dimColor onPress={() => void p.onPress()} label={p.label} />
            ))}
          </Box>
        )
      }

      const hrefOf = (p: Action) => linkHref(`${key}-${p.id}`)
      const links = parts.map(p => `[${escapeMd(p.label)}](${hrefOf(p)})`).join(' · ')
      const text = lead !== undefined ? `~~${escapeMd(lead)}~~ · ${links}` : links

      return (
        <Markdown
          key={key}
          text={text}
          dimColor={lead !== undefined}
          pressableLinks={parts.map(hrefOf)}
          onLinkPress={pressed => void parts.find(p => hrefOf(p) === pressed.href)?.onPress()}
        />
      )
    }

    // --- the switch between the views ---
    // Each tab says its news, so the other view need not be opened to see it:
    // how many agents run, how full the window is, how much waits on the person.
    const runningCount = rows.filter(isRunning).length
    const waitingCount = openItems(waitList).length
    const tabNews: Record<PaneView, string> = {
      agents: runningCount > 0 ? `● ${runningCount}` : rows.length > 0 ? `${rows.length}` : '',
      context: snap.tokens !== null && snap.window > 0 ? percent(snap.tokens, snap.window) : '',
      waiting: waitingCount > 0 ? `● ${waitingCount}` : '',
    }
    // The badge that asks for the person: agents running in green, items
    // waiting on them in the accent, the rest quiet.
    const newsColor = (id: PaneView) =>
      id === 'agents' && runningCount > 0 ? 'success' : id === 'waiting' && waitingCount > 0 ? ACCENT : 'secondaryText'
    const TABS: [PaneView, string, string][] = [
      // Letters: the agent rows on the Agents view already take 1-9.
      ['agents', 'Agents', 'a'],
      ['context', 'Context', 'c'],
      ['waiting', 'Waiting', 'w'],
    ]
    const tab = ([id, label, hotkey]: [PaneView, string, string]) => {
      const isOn = chosenView === id
      const news = tabNews[id]

      if (isTerminal) {
        return (
          <Button key={`view-${id}`} plain dimColor={!isOn} hotkey={hotkey} onPress={() => void showView($, id)} label={news ? `${label} ${news}` : label} />
        )
      }

      // The editor: a segmented row of native buttons, the shown view the
      // primary one. One element kind for every tab keeps them on one line and
      // one baseline; a Markdown link beside bold Text sat lower and let the
      // badge wrap under its dot.
      return (
        <Button
          key={`view-${id}`}
          variant={isOn ? 'primary' : 'secondary'}
          onPress={() => void showView($, id)}
          label={news ? `${label} ${news}` : label}
        >
          {label}
          {news ? ' ' : null}
          {news ? (
            <Text tabular color={isOn ? undefined : newsColor(id)} weight={id === 'waiting' && waitingCount > 0 ? 'semibold' : undefined}>
              {news}
            </Text>
          ) : null}
        </Button>
      )
    }
    const tabs = isTerminal ? (
      <Box key="tabs" flexWrap="nowrap" columnGap={2}>
        {TABS.map(tab)}
      </Box>
    ) : (
      <Box key="tabs" flexWrap="nowrap" columnGap={0.5}>
        {TABS.map(tab)}
      </Box>
    )

    if (chosenView === 'context') {
      return (
        <Box flexDirection="column" rowGap={1}>
          {tabs}
          {contextView({
            els,
            isTerminal,
            bodyColumns: e.props.bodyColumns,
            s: snap,
            open: contextOpened,
            toggle: name_ => update($, contextOpen, l => (l.includes(name_) ? l.filter(n => n !== name_) : [...l, name_])),
            link: (key, label, onPress) => link(key, label, onPress),
          })}
        </Box>
      )
    }

    if (chosenView === 'waiting') {
      const at = (await quiet(() => $.clock.now())) ?? clock
      const resolveNow = async (ids: number[]) => {
        const t = await $.clock.now()

        await changeWaiting($, l => resolveIds(l, ids, 'you', t).list)
      }

      return (
        <Box flexDirection="column" rowGap={1}>
          {tabs}
          {waitingView({
            els,
            isTerminal,
            list: waitList,
            now: at,
            accent: ACCENT,
            hover: HOVER,
            mascot: Svg ? <Svg source={avatarSvg(chosenSkin, { seed: MASCOT, mood: 'happy' })} alt="Nothing waiting" width={60} /> : null,
            actions,
            copiedId,
            // The reply goes out with the id, so Claude resolves the right item.
            // Where no prompt box takes it (the editor draws its own), the
            // clipboard does, and the row says so for a few seconds.
            reply: async item => {
              const text = `Re #${item.id} (${item.question}): `
              const box = await quiet(() => $.prompt.read())
              const filled = await quiet(() => $.prompt.fill(box?.text.trim() ? { text: `\n${text}`, mode: 'append' } : { text }))

              if (filled?.isFilled) {
                return
              }

              const copied = await quiet(() => copy(text))

              if (copied?.isCopied) {
                await update($, waitingCopied, () => item.id)
                $.clock.after(5000, () => void update($, waitingCopied, id => (id === item.id ? 0 : id)).catch(() => undefined))
              }
            },
            done: item => resolveNow([item.id]),
            undo: item => changeWaiting($, l => reopenId(l, item.id)),
            clearAll: () => resolveNow(openItems(waitList).map(i => i.id)),
          })}
        </Box>
      )
    }

    const avatar = (a: AgentRow, size: number) =>
      Svg ? (
        <Svg
          source={avatarSvg(chosenSkin, { seed: a.id, order: a.order, tier: a.effort ? tierOf(a.effort) : undefined, role: a.role as Role, mood: moodOf(a) })}
          alt={`${a.role}, ${a.status}`}
          width={size}
        />
      ) : null

    const bar = (fraction: number, color = ACCENT, width = 24) =>
      isTerminal ? (
        <Text>
          <Text color={color}>{textBar(fraction, width)[0]}</Text>
          <Text dimColor>{textBar(fraction, width)[1]}</Text>
        </Text>
      ) : (
        <Box width="100%" height={0.3} marginTop={0.25} backgroundColor={TRACK}>
          <Box width={`${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`} height={0.3} backgroundColor={color} />
        </Box>
      )

    const statusMark = (a: AgentRow) =>
      isRunning(a) ? (
        <Text color="success">●</Text>
      ) : a.status === 'done' ? (
        <Text color="success">✓</Text>
      ) : a.reason === 'lost' ? (
        <Text color="inactive">–</Text>
      ) : (
        <Text color="error">✗</Text>
      )

    const heading = (label: string, aside?: string) => (
      <Text size="caption" color="inactive">
        <Text weight="semibold">{label.toUpperCase()}</Text>
        {aside ? `  ${aside}` : ''}
      </Text>
    )

    const small = (key: string, text: RenderChildren, color: string = 'secondaryText') => (
      <Text key={key} size="caption" color={color} wrap="truncate-end">
        {text}
      </Text>
    )

    const REASON_WORD: Record<EndReason, string> = {
      '': 'Done',
      aborted: 'Interrupted',
      refusal: 'Refused',
      error: 'Error',
      lost: 'Ended unobserved',
    }

    const highContext = (a: AgentRow) => {
      const pct = contextPct(a.model, a.context)

      return a.context > 0 && pct >= CONTEXT_WARN ? `context ${pct}%` : ''
    }

    // A row's first line: its name takes the room, its state and time keep the edge.
    const titleLine = (a: AgentRow, hotkey: string | undefined) => (
      <Box flexWrap="nowrap" columnGap={1}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {link(`open-${a.id}`, a.label, () => select(a.id), hotkey, isRunning(a))}
        </Box>
        {statusMark(a)}
        <Text tabular color={isRunning(a) ? undefined : 'secondaryText'}>
          {fmtTime(elapsedOf(a))}
        </Text>
      </Box>
    )

    const row = (a: AgentRow, lines: RenderChildren) => (
      <Box key={`row-${a.id}`} hover={{ backgroundColor: HOVER }} flexWrap="nowrap" columnGap={1} alignItems="flex-start" paddingY={0.25}>
        {avatar(a, 40)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {lines}
        </Box>
      </Box>
    )

    // --- the detail view ---

    if (chosen) {
      const a = chosen
      const live = isRunning(a)
      const isDone = a.status === 'done'
      const ctx = contextPct(a.model, a.context)
      const isCtxHigh = a.context > 0 && ctx >= CONTEXT_WARN
      const statusLine = live
        ? `Running · ${fmtTime(elapsedOf(a))}`
        : isDone
          ? `Done in ${fmtTime(elapsedOf(a))}`
          : `${REASON_WORD[a.reason]} after ${fmtTime(elapsedOf(a))}`
      const statusColor = live || isDone ? 'success' : a.reason === 'lost' ? 'inactive' : 'error'
      const tools = [...detail.tools].reverse()
      const isToolsOpen = opened.includes(`${a.id}:tools`)
      const clampLines = (text: string, key: string, lines: number) => {
        const all = text.trim().split('\n')
        const isOpen = opened.includes(key)

        return { text: isOpen || all.length <= lines ? text.trim() : `${all.slice(0, lines).join('\n')}…`, isCut: all.length > lines }
      }
      const block = (key: string, children: RenderChildren) => (
        <Box key={key} flexDirection="column">
          {children}
        </Box>
      )
      const doneTodos = detail.todos.filter(t => t.status === 'completed').length
      const openTodos = doneTodos < detail.todos.length

      // The four numbers a glance wants, each over its name.
      const tile = (key: string, value: string, label: string, color?: string) => (
        <Box key={key} flexDirection="column">
          <Text weight="semibold" tabular color={color}>
            {value}
          </Text>
          <Text size="caption" color="inactive">
            {label}
          </Text>
        </Box>
      )

      const tiles = (
        <Box key="tiles" flexWrap="nowrap" justifyContent="space-between" columnGap={2}>
          {tile('cost', fmtCost(costOf(a.model, a.tokens)), 'cost')}
          {tile('steps', `${a.steps}`, a.steps === 1 ? 'step' : 'steps')}
          {tile('tokens', fmtTokens(totalTokens(a.tokens)), 'tokens')}
          {tile('context', a.context > 0 ? `${ctx}%` : '–', 'context', isCtxHigh ? 'warning' : undefined)}
        </Box>
      )

      const now_ = live && a.activity && block('now', [heading('Now'), <Text key="activity">{a.activity}</Text>])

      const result = (() => {
        if (live || !detail.answer) {
          return null
        }

        const key = `${a.id}:result`
        const isOpen = opened.includes(key)
        const asText = hasTable(detail.answer)
        const clamped = asText ? clampLines(detail.answer, key, 12) : clampMarkdown(detail.answer, isOpen ? 16_000 : 1200)

        return block('result', [
          heading(isDone ? 'Result' : 'Last message'),
          asText ? (
            <Text key="answer" wrap="wrap">
              {clamped.text}
            </Text>
          ) : (
            <Markdown key={`answer-${a.id}`} text={clamped.text} />
          ),
          <Box key="actions" columnGap={2}>
            {(clamped.isCut || isOpen) && link(`more-${key}`, isOpen ? 'Show less' : 'Show full result', () => toggle(key))}
            {link(`copy-${key}`, 'Copy result', () => copy(detail.answer))}
          </Box>,
        ])
      })()

      const todoList = detail.todos.length > 0 && (live || openTodos) &&
        block('todos', [
          heading('Todos', `${doneTodos}/${detail.todos.length}`),
          <Box key="todo-bar" flexDirection="column" marginBottom={0.25}>
            {isTerminal ? bar(doneTodos / detail.todos.length) : segments(Box, detail.todos)}
          </Box>,
          ...detail.todos.map((t, i) => (
            <Text key={`todo-${i}`} wrap="truncate-end" color={t.status === 'completed' ? 'secondaryText' : undefined} weight={t.status === 'in_progress' ? 'semibold' : undefined}>
              <Text color={t.status === 'in_progress' ? ACCENT : t.status === 'completed' ? 'success' : 'inactive'}>
                {t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '●' : '○'}
              </Text>{' '}
              {t.content}
            </Text>
          )),
        ])

      const activity = detail.toolCount > 0 &&
        block('activity', [
          heading('Activity', `${plural(detail.toolCount, 'call')}${detail.errorCount ? ` · ${detail.errorCount} failed` : ''}`),
          ...(isToolsOpen ? tools : tools.slice(0, TOOLS_SHOWN)).map((t, i) => (
            <Box key={`tool-${i}`} flexWrap="nowrap" columnGap={1}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">
                  <Text weight="semibold" color={t.isError ? 'error' : undefined}>
                    {t.tool}
                  </Text>
                  <Text color="secondaryText"> {t.target}</Text>
                </Text>
              </Box>
              <Text tabular size="caption" color={t.isError ? 'error' : 'secondaryText'}>
                {t.isError ? '✗ ' : ''}
                {fmtDuration(t.ms)}
              </Text>
            </Box>
          )),
          tools.length > TOOLS_SHOWN ? link(`more-${a.id}:tools`, isToolsOpen ? 'Show less' : `Show all ${tools.length}`, () => toggle(`${a.id}:tools`)) : null,
        ])

      const files = detail.files.length > 0 &&
        block('files', [
          heading('Files changed', `${detail.files.length}`),
          !isTerminal ? (
            <Markdown
              key={`files-${a.id}`}
              text={detail.files.map(f => `- \`${shortPath(f.path).replace(/`/g, "'")}\`${f.edits > 1 ? ` ×${f.edits}` : ''}`).join('\n')}
            />
          ) : (
            <Text key="paths">{detail.files.map(f => `${shortPath(f.path)}${f.edits > 1 ? ` ×${f.edits}` : ''}`).join('\n')}</Text>
          ),
          link(`copy-${a.id}:files`, 'Copy paths', () => copy(detail.files.map(f => f.path).join('\n'))),
        ])

      const task = detail.prompt &&
        (() => {
          const key = `${a.id}:task`
          const clamped = clampLines(detail.prompt, key, live ? 4 : 2)

          return block('task', [
            heading('Task'),
            <Text key="prompt" wrap="wrap" color="secondaryText">
              {clamped.text}
            </Text>,
            clamped.isCut ? link(`more-${key}`, opened.includes(key) ? 'Show less' : 'Show full task', () => toggle(key)) : null,
          ])
        })()

      const usage = block('usage', [
        heading('Tokens'),
        a.context > 0 ? (
          <Box key="context" flexDirection="column">
            {bar(a.context / contextWindow(a.model), isCtxHigh ? 'warning' : ACCENT)}
            {small('window', `context ${ctx}% · ${fmtTokens(a.context)} of ${fmtTokens(contextWindow(a.model))}`, isCtxHigh ? 'warning' : 'secondaryText')}
          </Box>
        ) : null,
        <Text key="split" size="caption" color="secondaryText" wrap="wrap">
          in {fmtTokens(a.tokens.input)} · out {fmtTokens(a.tokens.output)} · cache read {fmtTokens(a.tokens.cacheRead)} · cache write{' '}
          {fmtTokens(a.tokens.cacheWrite)}
        </Text>,
      ])

      const meta = (
        <Text key="meta" size="caption" color="inactive" wrap="truncate-end">
          {a.id.slice(0, 12)} · {fmtClock(a.startedAt)}
          {a.endedAt ? ` → ${fmtClock(a.endedAt)}` : ''}
        </Text>
      )

      // A dev's order: what it is doing (running), what it produced (done),
      // what went wrong (failed); then the how.
      const body = live
        ? [now_, todoList, activity, task, files, usage]
        : isDone
          ? [result, todoList, files, task, activity, usage]
          : [result, activity, todoList, files, task, usage]

      return (
        <Box flexDirection="column" rowGap={1}>
          {tabs}
          {link('back', '‹ All agents', () => select(''), 'b')}

          <Box flexWrap="nowrap" columnGap={1} alignItems="center">
            {avatar(a, 60)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="heading" weight="semibold" wrap="wrap">
                {a.label}
              </Text>
              <Text color={statusColor}>
                {live ? '● ' : isDone ? '✓ ' : a.reason === 'lost' ? '– ' : '✗ '}
                {statusLine}
              </Text>
              {small('who', [a.effort && `${a.effort} effort`, modelName(a.model), detail.type].filter(Boolean).join(' · '))}
            </Box>
          </Box>

          {tiles}
          {body.filter(Boolean)}
          {meta}
        </Box>
      )
    }

    // --- the overview ---

    const byModel = [mainTokens, archived.tokens]
    const cost =
      byModel.reduce((sum, m) => sum + Object.entries(m).reduce((s, [model, t]) => s + costOf(model, t), 0), 0) +
      rows.reduce((sum, a) => sum + costOf(a.model, a.tokens), 0)
    const firstStart = Math.min(...rows.map(a => a.startedAt), archived.firstStart || Infinity)
    const lastEnd = Math.max(0, ...rows.map(a => a.endedAt))
    const span = Number.isFinite(firstStart) ? (rows.some(isRunning) ? Math.max(clock, lastEnd) : lastEnd) - firstStart : 0
    const todo = summarize(list)

    const taken = new Set(rows.map(a => a.task))
    const planned = list
      .map((t, i) => ({ t, n: i + 1 }))
      .filter(({ t }) => t.status === 'pending' && !taken.has(t.content))
    const running = rows.filter(isRunning)
    const finished = sortFinished(rows.filter(a => !isRunning(a)))
    const isFinishedOpen = opened.includes('finished')
    const family = modelName(Object.keys(mainTokens)[0] ?? rows[0]?.model ?? '').split(' ')[0] ?? ''
    const tally = crewTally(rows)
    const money = [cost > 0 && `${fmtCost(cost)} session`, span > 0 && `agents ${fmtTime(span)}`].filter(Boolean)
    const step = currentStep(list)

    // Hotkeys 1-9 on the terminal, in the order drawn.
    const drawn = [...running, ...(isFinishedOpen ? finished : finished.slice(0, FINISHED_SHOWN))]
    const hotkeyOf = (a: AgentRow) => {
      const i = drawn.indexOf(a)

      return i >= 0 && i < 9 ? String(i + 1) : undefined
    }

    const runningRow = (a: AgentRow) => {
      const warn = highContext(a)

      return row(a, [
        titleLine(a, hotkeyOf(a)),
        <Text key="doing" wrap="truncate-end">
          {a.activity || (a.steps > 0 ? `Thinking · step ${a.steps}` : 'Starting…')}
        </Text>,
        a.todos?.total ? small('todo', `${a.todos.done}/${a.todos.total}${a.todos.current ? ` · ${a.todos.current}` : ''}`) : null,
        a.todos?.total ? bar(a.todos.done / a.todos.total) : null,
        <Text key="meta" size="caption" color="secondaryText" wrap="truncate-end">
          {[a.effort, modelName(a.model), fmtCost(costOf(a.model, a.tokens))].filter(Boolean).join(' · ')}
          {warn ? <Text color="warning"> · {warn}</Text> : ''}
        </Text>,
      ])
    }

    const finishedRow = (a: AgentRow) => {
      const isFailed = a.status === 'failed' && a.reason !== 'lost'
      const warn = highContext(a)

      return row(a, [
        titleLine(a, hotkeyOf(a)),
        a.status === 'done' && a.result ? (
          <Text key="result" wrap="truncate-end" color="secondaryText">
            {a.result}
          </Text>
        ) : a.status === 'failed' ? (
          <Text key="reason" wrap="truncate-end" color={isFailed ? 'error' : 'inactive'}>
            {REASON_WORD[a.reason]}
          </Text>
        ) : null,
        small('meta', [a.effort, modelName(a.model), fmtCost(costOf(a.model, a.tokens)), warn].filter(Boolean).join(' · ')),
      ])
    }

    const skinPicker = Select ? (
      <Select
        key="skin"
        label="Avatars"
        value={chosenSkin}
        options={SKINS.map(s => ({ value: s, label: SKIN_LABEL[s] }))}
        onSelect={value => {
          if (isSkin(value)) {
            void update($, skin, () => value)
            void $.store.set('skin', value)
          }
        }}
      />
    ) : (
      <Button
        key="skin"
        dimColor
        onPress={() => {
          const next = SKINS[(SKINS.indexOf(chosenSkin) + 1) % SKINS.length]!

          void update($, skin, () => next)
          void $.store.set('skin', next)
        }}
        label={`Avatars: ${SKIN_LABEL[chosenSkin]}`}
      />
    )

    return (
      <Box flexDirection="column" rowGap={1}>
        {tabs}
        {(name || tally.length > 0 || todo.total > 0 || money.length > 0) && (
          <Box flexDirection="column">
            {name && (
              <Text size="heading" weight="semibold" wrap="truncate-end">
                {name}
              </Text>
            )}
            {tally.length > 0 && (
              <Text wrap="truncate-end">
                {tally.flatMap((part, i) => [
                  i > 0 ? ' · ' : '',
                  <Text key={part.text} color={part.color}>
                    {part.text}
                  </Text>,
                ])}
              </Text>
            )}
            {todo.total > 0 && (isTerminal ? bar(todo.done / todo.total) : segments(Box, list))}
            {todo.total > 0 && (
              <Text wrap="truncate-end">
                <Text tabular color="secondaryText">
                  Tasks {todo.done}/{todo.total}
                </Text>
                {step && todo.done < todo.total ? ` · ${step}` : ''}
              </Text>
            )}
            {money.length > 0 && small('money', money.join(' · '))}
          </Box>
        )}

        {rows.length === 0 && planned.length === 0 && (
          <Box flexWrap="nowrap" columnGap={1} alignItems="center">
            {Svg && <Svg source={avatarSvg(chosenSkin, { seed: MASCOT, mood: 'asleep' })} alt="Nobody working" width={60} />}
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text weight="semibold">No agents yet</Text>
              <Text color="secondaryText" wrap="wrap">
                Subagents you start show up here, live. /progress-demo previews it.
              </Text>
            </Box>
          </Box>
        )}

        {running.length > 0 && (
          <Box flexDirection="column">
            {heading('Running', `${running.length}`)}
            {running.map(runningRow)}
          </Box>
        )}

        {finished.length > 0 && (
          <Box flexDirection="column">
            {heading('Finished', `${finished.length}`)}
            {(isFinishedOpen ? finished : finished.slice(0, FINISHED_SHOWN)).map(finishedRow)}
            {finished.length > FINISHED_SHOWN &&
              link('more-finished', isFinishedOpen ? 'Show less' : `Show ${finished.length - FINISHED_SHOWN} more`, () => toggle('finished'))}
          </Box>
        )}

        {planned.length > 0 && (
          <Box flexDirection="column">
            {heading('Up next', `${planned.length}`)}
            {(opened.includes('planned') ? planned : planned.slice(0, PLANNED_SHOWN)).map(({ t, n }) => {
              const { text, after, effort } = splitAfter(t.content)
              const aside = [after && `after ${after}`, effort && [family, effort].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')

              return (
                <Box key={`planned-${n}`} flexWrap="nowrap" columnGap={1} paddingY={0.25}>
                  <Box minWidth={2}>
                    <Text color="inactive">○</Text>
                  </Box>
                  <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text wrap="truncate-end">
                      {n}. {text}
                    </Text>
                    {aside && small('aside', aside)}
                  </Box>
                </Box>
              )
            })}
            {planned.length > PLANNED_SHOWN &&
              link('more-planned', opened.includes('planned') ? 'Show less' : `Show ${planned.length - PLANNED_SHOWN} more`, () => toggle('planned'))}
          </Box>
        )}

        <Box justifyContent="flex-end">{skinPicker}</Box>
      </Box>
    )
  })
}
