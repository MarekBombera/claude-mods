// Pure: the engine's usage boiled down to what the Context panel draws.
import type { SessionContextBreakdown, SessionUsage } from 'claude-code'

import type { Category, ContextSnapshot, DetailGroup, DetailItem } from '../types'

// Fields the engine sends in its `summary` breakdown that the bundled typings
// can lag behind on. All optional: a missing one only drops that detail group.
export type Breakdown = SessionContextBreakdown & {
  messageBreakdown?: {
    toolResultTokens: number
    toolCallTokens: number
    assistantMessageTokens: number
    userMessageTokens: number
    attachmentTokens: number
    redirectedContextTokens: number
    unattributedTokens: number
    toolCallsByType: { name: string; callTokens: number; resultTokens: number }[]
    attachmentsByType: DetailItem[]
  }
  systemPromptSections?: DetailItem[]
  deferredBuiltinTools?: { name: string; tokens: number; isLoaded?: boolean }[]
  systemTools?: DetailItem[]
  modelLabel?: string
}

export const EMPTY: ContextSnapshot = {
  at: 0,
  tokens: null,
  window: 0,
  model: '',
  categories: [],
  compactAt: null,
  costUsd: null,
  limits: [],
}

/** 950 -> "950", 1234 -> "1.2k", 123456 -> "123k", 1200000 -> "1.2M". */
export const kTokens = (n: number): string =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : `${n}`

const TRACK = '#8080802e'
const BUFFER = '#80808070'

// One colour per category, readable on dark and light; the engine's own are theme
// keys that the editor mostly draws as greys. Keyed by the name less " (deferred)".
const COLORS: Record<string, string> = {
  Messages: '#d97757',
  'System prompt': '#8e8ce0',
  'System tools': '#5b9bd5',
  'MCP tools': '#3fb7a5',
  'MCP server instructions': '#2e8f83',
  'Memory files': '#e0a83a',
  Skills: '#c77dba',
  'Custom agents': '#7cb46b',
  'Slash commands': '#b39b6b',
}

const ABOUT: Record<string, string> = {
  'System prompt': "Claude Code's base instructions, sent with every request.",
  'System tools': 'Schemas of the built-in tools that are always loaded.',
  'MCP tools': "Schemas of connected MCP servers' tools.",
  'MCP server instructions': 'Usage notes MCP servers send when they connect, in every request.',
  'Custom agents': 'Descriptions of the subagent types the Agent tool can start.',
  'Memory files': 'CLAUDE.md, AGENTS.md, rules and auto-memory, loaded into every request.',
  Skills: 'Skill names and descriptions listed for the model; a body loads only when invoked.',
  'Slash commands': 'The command listing the Skill tool carries.',
  Messages: 'The conversation: prompts, replies, tool calls and their results. /compact summarizes it.',
  'Autocompact buffer': 'Kept free so the conversation can be summarized when the window fills.',
  'Free space': 'Room left before the auto-compact buffer.',
}

const DEFERRED_ABOUT =
  'Loaded on demand through tool search: outside the window until a tool is first used. Disconnect servers you do not use to shrink the listing.'

const PER_GROUP = 8

/** Heaviest first, cut to PER_GROUP lines with the rest summed. */
export const groupOf = (items: DetailItem[], title?: string): DetailGroup => {
  const sorted = [...items].sort((x, y) => (y.tokens ?? 0) - (x.tokens ?? 0))
  const cut = sorted.slice(PER_GROUP)

  return {
    ...(title ? { title } : {}),
    items: sorted.slice(0, PER_GROUP),
    ...(cut.length > 0 ? { more: { count: cut.length, tokens: cut.reduce((n, i) => n + (i.tokens ?? 0), 0) } } : {}),
  }
}

const tail = (path: string) => path.split('/').slice(-2).join('/')

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const mcpByServer = (b: Breakdown, isLoadedOnly: boolean): DetailGroup => {
  const servers = new Map<string, { tokens: number; count: number; loaded: number }>()
  for (const t of b.mcpTools) {
    if (isLoadedOnly && !t.isLoaded) continue
    const s = servers.get(t.serverName) ?? { tokens: 0, count: 0, loaded: 0 }
    servers.set(t.serverName, { tokens: s.tokens + t.tokens, count: s.count + 1, loaded: s.loaded + (t.isLoaded ? 1 : 0) })
  }

  return groupOf(
    [...servers].map(([name, s]) => ({
      name,
      tokens: s.tokens,
      hint: isLoadedOnly ? plural(s.count, 'tool') : `${plural(s.count, 'tool')}${s.loaded > 0 ? ` · ${s.loaded} loaded` : ''}`,
    })),
    'By server',
  )
}

const messageGroups = (b: Breakdown): DetailGroup[] => {
  const m = b.messageBreakdown
  if (!m) return []
  const kinds: DetailItem[] = [
    { name: 'Tool results', tokens: m.toolResultTokens },
    { name: 'Tool calls', tokens: m.toolCallTokens },
    { name: "Claude's replies", tokens: m.assistantMessageTokens },
    { name: 'Your messages', tokens: m.userMessageTokens },
    { name: 'Attachments', tokens: m.attachmentTokens },
    { name: 'Injected context', tokens: m.redirectedContextTokens },
    { name: 'Other', tokens: m.unattributedTokens },
  ].filter(i => (i.tokens ?? 0) > 0)
  const tools = m.toolCallsByType.map(t => ({
    name: t.name,
    tokens: t.callTokens + t.resultTokens,
    hint: `in ${kTokens(t.callTokens)} · out ${kTokens(t.resultTokens)}`,
  }))

  return [
    groupOf(kinds, 'By kind'),
    ...(tools.length > 0 ? [groupOf(tools, 'By tool')] : []),
    ...(m.attachmentsByType.length > 0 ? [groupOf(m.attachmentsByType, 'Attachments')] : []),
  ]
}

const groupsFor = (base: string, isDeferred: boolean, b: Breakdown, compactAt: number | null, tokens: number | null): DetailGroup[] => {
  if (base === 'System prompt') return b.systemPromptSections ? [groupOf(b.systemPromptSections, 'Sections')] : []
  if (base === 'System tools') {
    if (isDeferred) {
      const tools = (b.deferredBuiltinTools ?? []).map(t => ({ name: t.name, tokens: t.tokens, ...(t.isLoaded ? { hint: 'loaded' } : {}) }))

      return tools.length > 0 ? [groupOf(tools)] : []
    }

    return b.systemTools ? [groupOf(b.systemTools)] : []
  }
  if (base === 'MCP tools') return b.mcpTools.length > 0 ? [mcpByServer(b, !isDeferred)] : []
  if (base === 'Custom agents') return [groupOf(b.agents.map(a => ({ name: a.agentType, tokens: a.tokens, hint: a.source })))]
  if (base === 'Memory files') return [groupOf(b.memoryFiles.map(f => ({ name: tail(f.path), tokens: f.tokens, hint: f.type })))]
  if (base === 'Skills' && b.skills) {
    const s = b.skills

    return [groupOf(s.skillFrontmatter.map(k => ({ name: k.name, tokens: k.tokens, hint: k.pluginName ?? k.source })), `${s.includedSkills} of ${s.totalSkills} listed`)]
  }
  if (base === 'Slash commands' && b.slashCommands) {
    return [{ title: `${b.slashCommands.includedCommands} of ${b.slashCommands.totalCommands} listed`, items: [] }]
  }
  if (base === 'Messages') return messageGroups(b)
  if (base === 'Autocompact buffer' && compactAt !== null) {
    return [{ items: [{ name: 'Compacts at', tokens: compactAt }, ...(tokens !== null ? [{ name: 'To go', tokens: Math.max(0, compactAt - tokens) }] : [])] }]
  }

  return []
}

// ponytail: categories are told apart by their /context label, which the engine
// may reword; an unknown label still draws, just with no details and a grey dot.
const categoryOf = (c: SessionContextBreakdown['categories'][number], b: Breakdown, compactAt: number | null, tokens: number | null): Category => {
  const isDeferred = c.kind === 'deferred'
  const base = c.name.replace(/\s*\(deferred\)\s*$/i, '')

  return {
    name: c.name,
    tokens: c.tokens,
    kind: c.kind,
    color: c.kind === 'free' ? TRACK : c.kind === 'buffer' ? BUFFER : (COLORS[base] ?? '#9a9a9a'),
    about: isDeferred ? DEFERRED_ABOUT : (ABOUT[base] ?? ''),
    groups: groupsFor(base, isDeferred, b, compactAt, tokens),
  }
}

export const snapshotOf = (u: SessionUsage, at: number): ContextSnapshot => {
  const b = u.context.breakdown as Breakdown | undefined
  const tokens = u.context.tokens ?? b?.totalTokens ?? null
  const compactAt = b?.isAutoCompactEnabled ? (b.autoCompactThreshold ?? null) : null

  return {
    at,
    tokens,
    window: u.context.window,
    model: b?.modelLabel ?? b?.model ?? '',
    categories: (b?.categories ?? []).map(c => categoryOf(c, b!, compactAt, tokens)),
    compactAt,
    costUsd: u.cost?.usd ?? null,
    limits: u.rateLimits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, ...(l.resetsAt ? { resetsAt: l.resetsAt } : {}) })),
  }
}

/** How close the window is to compacting, 0 to 1: drives the warning colours. */
export const pressureOf = (s: ContextSnapshot): number =>
  s.tokens === null ? 0 : s.compactAt ? s.tokens / s.compactAt : s.window > 0 ? s.tokens / s.window : 0
