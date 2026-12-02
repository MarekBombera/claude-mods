import type { SessionUsage } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { groupOf, kTokens, snapshotOf } from './context-model'
import type { Breakdown } from './context-model'

const PANE = {
  plugin: 'progress',
  component: 'Pane',
  requestId: 'agents',
  props: {
    title: 'Progress',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const href = (key: string) => ({ href: `https://progress.invalid/${encodeURIComponent(key)}` })

const cat = (name: string, tokens: number, kind: 'used' | 'free' | 'buffer' | 'deferred') =>
  ({ name, tokens, color: 'inactive', isDeferred: kind === 'deferred', kind }) as const

const USAGE: SessionUsage = {
  startedAt: 0,
  context: {
    tokens: 124_000,
    window: 200_000,
    percent: 62,
    breakdown: {
      categories: [
        cat('System prompt', 4_000, 'used'),
        cat('Messages', 98_000, 'used'),
        cat('Memory files', 2_100, 'used'),
        cat('MCP tools (deferred)', 47_000, 'deferred'),
        cat('Autocompact buffer', 33_000, 'buffer'),
        cat('Free space', 43_000, 'free'),
      ],
      totalTokens: 124_000,
      maxTokens: 200_000,
      rawMaxTokens: 200_000,
      autocompactSource: 'auto',
      percentage: 62,
      gridRows: [],
      model: 'claude-opus-5-5',
      modelLabel: 'Opus 5.5',
      memoryFiles: [{ path: '/repo/.claude/rules/00-core.md', type: 'Project', tokens: 2_100 }],
      mcpTools: [
        { name: 'a', serverName: 'figma', tokens: 30_000, isLoaded: false },
        { name: 'b', serverName: 'figma', tokens: 10_000, isLoaded: true },
        { name: 'c', serverName: 'notion', tokens: 7_000, isLoaded: false },
      ],
      agents: [],
      autoCompactThreshold: 167_000,
      isAutoCompactEnabled: true,
      apiUsage: null,
      messageBreakdown: {
        toolCallTokens: 900,
        toolResultTokens: 21_000,
        attachmentTokens: 0,
        assistantMessageTokens: 5_000,
        userMessageTokens: 2_000,
        redirectedContextTokens: 0,
        unattributedTokens: 0,
        toolCallsByType: [
          { name: 'Read', callTokens: 100, resultTokens: 9_000 },
          { name: 'Bash', callTokens: 400, resultTokens: 12_000 },
        ],
        attachmentsByType: [],
      },
    } as Breakdown,
  },
  rateLimits: [{ kind: 'five_hour', percentUsed: 23.5 }],
  cost: { usd: 4.12 },
}

test('kTokens', async () => {
  expect(kTokens(950)).toBe('950')
  expect(kTokens(1_234)).toBe('1.2k')
  expect(kTokens(123_456)).toBe('123k')
  expect(kTokens(1_200_000)).toBe('1.2M')
})

test('groupOf keeps the heaviest 8 and sums the rest', async () => {
  const g = groupOf(Array.from({ length: 10 }, (_, i) => ({ name: `t${i}`, tokens: i })))
  expect(g.items.map(i => i.name)).toEqual(['t9', 't8', 't7', 't6', 't5', 't4', 't3', 't2'])
  expect(g.more).toEqual({ count: 2, tokens: 1 })
})

test('details: messages by kind and tool, MCP by server, memory by path', async () => {
  const s = snapshotOf(USAGE, 1)
  const byName = Object.fromEntries(s.categories.map(c => [c.name, c]))

  const [kinds, tools] = byName['Messages']!.groups
  expect(kinds!.items.map(i => i.name)).toEqual(['Tool results', "Claude's replies", 'Your messages', 'Tool calls'])
  expect(tools!.items.map(i => [i.name, i.tokens])).toEqual([['Bash', 12_400], ['Read', 9_100]])

  const servers = byName['MCP tools (deferred)']!.groups[0]!.items
  expect(servers).toEqual([
    { name: 'figma', tokens: 40_000, hint: '2 tools · 1 loaded' },
    { name: 'notion', tokens: 7_000, hint: '1 tool' },
  ])
  expect(byName['MCP tools (deferred)']!.about).toMatch(/on demand/)

  expect(byName['Memory files']!.groups[0]!.items[0]!.name).toBe('rules/00-core.md')
  expect(byName['Autocompact buffer']!.groups[0]!.items).toEqual([
    { name: 'Compacts at', tokens: 167_000 },
    { name: 'To go', tokens: 43_000 },
  ])
})

test('the panel draws the fill, the share of used, and a category opens on press', async ($, on) => {
  on('session.usage', () => ({ value: USAGE }))
  on('clock.now', () => ({ value: Date.UTC(2026, 10, 27, 15, 20) }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  // The engine measures after a turn; the mod then reads the breakdown.
  await $.session.measure({ context: USAGE.context, rateLimits: [], changed: ['context'] })

  // The pane opens on Agents; its Context tab already says how full the window is.
  const first = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await first.find({ type: 'Text', text: /^62%$/ })).toBeTruthy()
  await first.press({ key: 'view-context' })
  await first.unmount()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect((await ui.find({ type: 'Text', text: /124k of 200k/ }))?.text).toMatch(/^62%/)
    expect((await ui.find({ type: 'Text', text: /Auto-compact/ }))?.text).toBe('Auto-compact in 43k · at 167k')
    // Messages is 98k of the 104.1k in use.
    expect((await ui.find({ type: 'Text', text: /^98k/ }))?.text).toContain('94%')
    expect(await ui.find({ type: 'Text', text: /Tool results/ })).toBeUndefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // A category stays one line: the editor's Markdown link must not wrap the row.
  expect((await ui.find({ key: 'r-Messages' }))?.props.flexWrap).toBe('nowrap')
  expect(await ui.find({ type: 'Text', text: /ROOM LEFT/ })).toBeTruthy()
  await ui.press({ key: 't-Messages', link: href('t-Messages') })
  expect(await ui.find({ type: 'Text', text: /Tool results/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /in 400 · out 12k/ })).toBeTruthy()
  await ui.press({ key: 't-Messages', link: href('t-Messages') })
  expect(await ui.find({ type: 'Text', text: /Tool results/ })).toBeUndefined()
  await ui.unmount()
})

test('before any measurement the Context view says so', async $ => {
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'view-context' })

  expect(await ui.find({ type: 'Text', text: /Measuring/ })).toBeTruthy()
  await ui.unmount()
})
