import { expect, test } from 'claude-code/testing'

import type { AgentRow } from '../types'

import {
  addUsage,
  applyTaskCall,
  clampMarkdown,
  costOf,
  crewTally,
  currentStep,
  describeTool,
  fmtTime,
  matchTask,
  modelName,
  moodOf,
  resultLine,
  roleOf,
  settleStale,
  sortFinished,
  splitAfter,
  tierOf,
  trimAgents,
} from './register'
import { avatarSvg } from './sprites'

const cents = (usd: number) => Math.round(usd * 1000)

const BAND_PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
} as const

const PANE = {
  plugin: 'progress',
  component: 'Pane',
  requestId: 'agents',
  props: {
    title: 'Agents',
    isFocused: false,
    bodyColumns: 44,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('cost comes from the pricing table, cache tokens included', () => {
  const t = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 }

  expect(cents(costOf('claude-haiku-5-5', t))).toBe(610)
  expect(cents(costOf('claude-opus-5-5', t))).toBe(24200)
  expect(cents(costOf('claude-opus-4-1-20250805', t))).toBe(91500)
  expect(cents(costOf('claude-opus-4-5', t))).toBe(30500)
  expect(cents(costOf('some-new-model', t))).toBe(18300)
})

test('usage, roles, tiers and names read as the panel shows them', () => {
  const u = { model: 'm', input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 }

  expect(addUsage(addUsage({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, u), u).cacheWrite).toBe(8)
  expect(roleOf('Research competitor launches')).toBe('researcher')
  expect(roleOf('Design the launch graphics')).toBe('designer')
  expect(roleOf('Review the whole kit')).toBe('reviewer')
  expect(roleOf('general-purpose build the landing page')).toBe('dev')
  expect([tierOf('low'), tierOf('medium'), tierOf('high'), tierOf('xhigh')]).toEqual(['light', 'medium', 'careful', 'heavy'])
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(fmtTime(26_000)).toBe('0:26')
  expect(fmtTime(3_725_000)).toBe('1:02:05')
})

test('a subagent takes the todo it is about, and a planned todo says what it waits on', () => {
  const list = [
    { content: 'Research competitor launches', status: 'in_progress', activeForm: '' },
    { content: 'Design the launch graphics', status: 'pending', activeForm: '' },
    { content: 'Review the whole kit (after 1, 2 and 3)', status: 'pending', activeForm: '' },
  ] as const

  expect(matchTask(list, new Set(), 'Design graphics for the launch')).toBe('Design the launch graphics')
  expect(matchTask(list, new Set(['Research competitor launches']), 'unrelated words here')).toBe('')
  expect(splitAfter(list[2].content)).toEqual({ text: 'Review the whole kit', after: '1, 2, 3', effort: '' })
})

test('tool calls read as words', () => {
  expect(describeTool('Edit', { file_path: '/repo/src/hooks/use-x.ts' })).toEqual({
    verb: 'Editing',
    target: 'hooks/use-x.ts',
    file: '/repo/src/hooks/use-x.ts',
  })
  expect(describeTool('Read', { file_path: '/repo/a.ts' }).file).toBe('')
  expect(describeTool('Bash', { command: 'pnpm test\necho done' }).target).toBe('pnpm test')
  expect(describeTool('WebFetch', { url: 'https://docs.expo.dev/x' }).target).toBe('docs.expo.dev')
  expect(describeTool('mcp__sentry__search_issues', {}).verb).toBe('search_issues')
})

test('a long answer is clamped for a narrow pane', () => {
  const md = `# Title\n\n${'word '.repeat(300)}\n\n\`\`\`ts\nconst x = 1\n${'y\n'.repeat(300)}\`\`\``
  const clamped = clampMarkdown(md, 1200)

  expect(clamped.isCut).toBe(true)
  expect(clamped.text.startsWith('**Title**')).toBe(true)
  expect((clamped.text.match(/^```/gm) ?? []).length % 2).toBe(0)
  expect(clampMarkdown('short', 1200)).toEqual({ text: 'short', isCut: false })
})

test('one skin draws many individuals, and each keeps its face', () => {
  for (const skin of ['crab', 'bot', 'ghost'] as const) {
    const crew = new Set(Array.from({ length: 12 }, (_, i) => avatarSvg(skin, { seed: `agent-${i}`, mood: 'happy' })))
    const working = avatarSvg(skin, { seed: 'agent-1', tier: 'careful', role: 'reviewer', mood: 'working' })

    // Twelve agents, at least ten faces: the seed varies the avatar within the skin.
    expect(crew.size).toBeGreaterThan(9)
    expect(avatarSvg(skin, { seed: 'agent-1', tier: 'careful', role: 'reviewer', mood: 'working' })).toBe(working)
    // Dealt in spawn order, the agents side by side never look alike.
    expect(new Set([0, 1, 2].map(order => avatarSvg(skin, { seed: 'same', order }))).size).toBe(3)
    // Thirty rows of them must fit the webview's 256 KB tree.
    expect(working.length).toBeLessThan(3500)
    // Only a live agent moves; a finished one is a still.
    expect(working).toContain('@keyframes')
    expect(working).toContain('prefers-reduced-motion')

    for (const mood of ['happy', 'failed'] as const) {
      expect(avatarSvg(skin, { seed: 'agent-1', mood })).not.toContain('<style>')
    }

    for (const mood of ['working', 'idle', 'happy', 'failed', 'asleep'] as const) {
      // What the surfaces refuse in an Svg: a backslash, a character reference, a comment.
      expect(/[\\&]|<!--/.test(avatarSvg(skin, { seed: 'agent-2', role: 'dev', mood }))).toBe(false)
    }
  }
})

test('the band and the rows say what matters first', () => {
  const list = [
    { content: 'one', status: 'completed', activeForm: 'doing one' },
    { content: 'two [high]', status: 'in_progress', activeForm: 'doing two' },
    { content: 'three (after 1, 2)', status: 'pending', activeForm: '' },
  ] as const

  expect(currentStep(list)).toBe('doing two')
  expect(currentStep(list.slice(2))).toBe('Next: three')
  expect(currentStep([])).toBe('')
  expect(resultLine('## Done\n\nThe page is **built**: `5` sections.\n\n- a')).toBe('Done')
  expect(resultLine('\n---\n\n- Found *three* issues')).toBe('Found three issues')
  expect(resultLine('')).toBe('')

  const rows = [
    row('running', 'running'),
    { ...row('old-done', 'done'), endedAt: 100 },
    { ...row('new-done', 'done'), endedAt: 300 },
    { ...row('failed', 'failed'), reason: 'error' as const, endedAt: 50 },
    { ...row('lost', 'failed'), reason: 'lost' as const, endedAt: 400 },
  ]

  expect(sortFinished(rows.slice(1)).map(a => a.id)).toEqual(['failed', 'lost', 'new-done', 'old-done'])
  expect(crewTally(rows).map(part => part.text)).toEqual(['● 1 running', '✓ 2 done', '✗ 1 failed', '– 1 lost'])
  expect(crewTally([])).toEqual([])
  expect(rows.map(moodOf)).toEqual(['working', 'happy', 'happy', 'failed', 'asleep'])
})

test('the band follows the todo list and the running agents', async ($, on) => {
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'one', status: 'completed', activeForm: 'doing one' },
      { content: 'two', status: 'in_progress', activeForm: 'doing two' },
      { content: 'three', status: 'pending', activeForm: 'doing three' },
      { content: 'four', status: 'pending', activeForm: 'doing four' },
    ],
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ plugin: 'progress', component: 'AbovePrompt', surface, props: BAND_PROPS })

    expect((await ui.find({ type: 'Button', key: 'agents' }))?.props.label).toBe('Agents')
    // What is being done now leads the band.
    expect((await ui.find({ type: 'Text', text: /doing two/ })) !== undefined).toBe(true)
    await ui.unmount()
  }

  // The terminal draws the text bar; the others an avatar and a segment per todo.
  const terminal = await $.ui.mount({ plugin: 'progress', component: 'AbovePrompt', surface: 'terminal', props: BAND_PROPS })

  expect((await terminal.find({ type: 'Text', text: /░/ })) !== undefined).toBe(true)
  expect((await terminal.find({ type: 'Text', text: /1\/4/ })) !== undefined).toBe(true)
  await terminal.unmount()

  const vscode = await $.ui.mount({ plugin: 'progress', component: 'AbovePrompt', surface: 'vscode', props: BAND_PROPS })

  expect((await vscode.findAll({ type: 'Svg' })).length).toBe(1)
  await vscode.unmount()
})

test('an agent opens in detail and goes back', async ($, on) => {
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'agent-1' }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ result: {} }))

  // The kit fills what a real spawn carries; the test names what the row reads.
  await $.agent.spawn({ prompt: 'Review the UI plan for the progress mod.', description: 'Review UI plan', subagentType: 'general-purpose' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/hooks/register.tsx', old_string: 'a', new_string: 'b', agentId: 'agent-1' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const open = await ui.find({ key: 'open-agent-1' })

  expect(open?.type).toBe('Markdown')
  expect((await ui.find({ type: 'Text', text: /Editing hooks\/register\.tsx/ })) !== undefined).toBe(true)

  await ui.press({ key: 'open-agent-1', link: { href: 'https://progress.invalid/open-agent-1' } })
  expect((await ui.find({ key: 'back' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /Running · / })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /1 call/ })) !== undefined).toBe(true)

  await ui.press({ key: 'back', link: { href: 'https://progress.invalid/back' } })
  expect((await ui.find({ key: 'open-agent-1' })) !== undefined).toBe(true)
  await ui.unmount()

  // The terminal gets Buttons with hotkeys, and no Svg.
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect((await terminal.find({ key: 'open-agent-1' }))?.type).toBe('Button')
  expect((await terminal.findAll({ type: 'Svg' })).length).toBe(0)
  await terminal.unmount()
})

const row = (id: string, status: AgentRow['status']): AgentRow => ({
  id,
  order: 0,
  label: id,
  role: 'dev',
  model: 'claude-opus-5-5',
  effort: '',
  status,
  reason: '',
  startedAt: 100,
  endedAt: status === 'running' ? 0 : 200,
  steps: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  context: 0,
  todos: null,
  task: '',
  activity: '',
  result: '',
  isWorkflow: false,
})

test('the cap drops the oldest finished rows, never a running one', () => {
  const rows = [row('old-running', 'running'), ...Array.from({ length: 31 }, (_, i) => row(`done-${i}`, 'done'))]
  const { kept, dropped } = trimAgents(rows)

  expect(kept.length).toBe(30)
  expect(kept[0]!.id).toBe('old-running')
  expect(dropped.map(a => a.id)).toEqual(['done-0', 'done-1'])
})

test('a row the engine no longer runs is settled at start', () => {
  const rows = [
    row('alive', 'running'),
    row('gone', 'running'),
    row('finished', 'running'),
    row('old', 'done'),
    { ...row('workflow', 'running'), isWorkflow: true },
  ]
  const settled = settleStale(rows, new Map([['alive', 'running'], ['finished', 'completed']]), 500)

  expect(settled.map(a => a.status)).toEqual(['running', 'failed', 'done', 'done', 'running'])
  expect(settled[1]!.reason).toBe('lost')
  expect(settled[1]!.endedAt).toBe(500)
  expect(settled[3]).toBe(rows[3])
})

test('TaskCreate and TaskUpdate build the list as TodoWrite did', () => {
  const one = applyTaskCall([], 'TaskCreate', { subject: 'one', description: 'd' }, { task: { id: '1', subject: 'one' } }, '')!
  // No record: the id comes from the reply the model reads.
  const two = applyTaskCall(one, 'TaskCreate', { subject: 'two', activeForm: 'doing two' }, undefined, 'Task #2 created successfully: two')!

  expect(two.map(t => [t.id, t.status])).toEqual([['1', 'pending'], ['2', 'pending']])

  const started = applyTaskCall(two, 'TaskUpdate', { taskId: '2', status: 'in_progress' }, {}, '')!

  expect(currentStep(started)).toBe('doing two')
  expect(applyTaskCall(started, 'TaskUpdate', { taskId: '1', status: 'deleted' }, {}, '')!.map(t => t.id)).toEqual(['2'])
  // An unknown id or another tool changes nothing.
  expect(applyTaskCall(started, 'TaskUpdate', { taskId: '9', status: 'completed' }, {}, '')).toBe(undefined)
  expect(applyTaskCall(started, 'TaskList', {}, {}, '')).toBe(undefined)

  // A create after every task is done starts a fresh list.
  const done = started.map(t => ({ ...t, status: 'completed' as const }))

  expect(applyTaskCall(done, 'TaskCreate', { subject: 'three' }, { task: { id: '3' } }, '')!.map(t => t.content)).toEqual(['three'])
})

test('the band follows TaskCreate and TaskUpdate', async ($, on) => {
  on('tool.call', ($, e) => (e.tool === 'TaskCreate' ? { result: { task: { id: String(e.subject.length), subject: e.subject } } } : { result: {} }) as never)

  await $.tool.call({ tool: 'TaskCreate', subject: 'a', description: 'x', activeForm: 'doing a' } as never)
  await $.tool.call({ tool: 'TaskCreate', subject: 'bb', description: 'x', activeForm: 'doing bb' } as never)
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' } as never)
  await $.tool.call({ tool: 'TaskUpdate', taskId: '2', status: 'in_progress' } as never)

  const ui = await $.ui.mount({ plugin: 'progress', component: 'AbovePrompt', surface: 'terminal', props: BAND_PROPS })

  expect((await ui.find({ type: 'Text', text: /doing bb/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /1\/2/ })) !== undefined).toBe(true)
  await ui.unmount()
})
