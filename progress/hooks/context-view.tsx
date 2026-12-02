// The Context half of the panel: how full the window is, what fills it, how far
// to auto-compact. It shares the one pane with the other views: two panes made
// the editor draw its own tab strip over the header.
import type { EngineInterface, RenderChildren } from 'claude-code'

import type { Category, ContextSnapshot } from '../types'
import { kTokens, pressureOf } from './context-model'

type Elements = ReturnType<EngineInterface['ui']['resolve']>

const TRACK = '#8080802e'
const HOVER = '#8080801a'

export const toneOf = (pressure: number) => (pressure >= 0.85 ? 'error' : pressure >= 0.65 ? 'warning' : undefined)

export const percent = (part: number, whole: number) => {
  if (whole <= 0) return ''
  const p = (part / whole) * 100

  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`
}

const LIMIT_LABEL: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit', spend_limit: 'Spend limit' }

const clockTime = (ms: number) => new Date(ms).toTimeString().slice(0, 5)

const resetLabel = (iso: string | undefined, now: number) => {
  if (!iso) return ''
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''

  return at - now < 86_400_000 ? ` · resets ${clockTime(at)}` : ` · resets ${new Date(at).toDateString().slice(0, 10)}`
}

export type ContextViewArgs = {
  els: Elements
  isTerminal: boolean
  bodyColumns: number | undefined
  s: ContextSnapshot
  open: readonly string[]
  toggle: (name: string) => unknown
  link: (key: string, label: string, onPress: () => unknown) => RenderChildren
}

export const contextView = ({ els, isTerminal, bodyColumns, s, open, toggle, link }: ContextViewArgs): RenderChildren => {
  const { Box, Text } = els
  const Progress = 'Progress' in els ? els.Progress : undefined

  if (s.at === 0) {
    return <Text color="inactive">Measuring after the first turn…</Text>
  }

  // A bar of coloured parts, each a share of `whole`; the rest is track.
  const stacked = (key: string, parts: { color: string; tokens: number }[], whole: number, tail?: { color: string; tokens: number }) => {
    const share = (n: number) => (whole > 0 ? Math.min(1, n / whole) : 0)
    // Whole percentages only; a part that holds anything keeps 1% so it shows.
    const pct = (n: number) => `${n > 0 ? Math.max(1, Math.round(share(n) * 100)) : 0}%`
    if (isTerminal) {
      const width = Math.max(10, Math.min(40, (bodyColumns ?? 40) - 2))
      const cells = parts.map(p => ({ color: p.color, n: Math.round(share(p.tokens) * width) }))
      const tailN = tail ? Math.max(1, Math.round(share(tail.tokens) * width)) : 0
      const used = cells.reduce((n, c) => n + c.n, 0)

      return (
        <Text key={key}>
          {cells.map(c => (c.n > 0 ? <Text color={c.color}>{'█'.repeat(c.n)}</Text> : ''))}
          <Text dimColor>{'░'.repeat(Math.max(0, width - used - tailN))}</Text>
          {tail ? <Text dimColor>{'▒'.repeat(tailN)}</Text> : ''}
        </Text>
      )
    }

    return (
      <Box key={key} flexDirection="row" width="100%" height={0.5} marginTop={0.25} backgroundColor={TRACK} overflow="hidden">
        {parts.map((p, i) => (
          <Box key={`${key}-${i}`} width={pct(p.tokens)} height={0.5} backgroundColor={p.color} />
        ))}
        {tail && <Box flexGrow={1} height={0.5} />}
        {tail && <Box width={pct(tail.tokens)} height={0.5} backgroundColor={tail.color} />}
      </Box>
    )
  }

  const heading = (key: string, label: string, aside?: string) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" marginTop={1}>
      <Text size="caption" color="inactive" weight="semibold">
        {label.toUpperCase()}
      </Text>
      {aside ? (
        <Text size="caption" color="inactive" tabular>
          {aside}
        </Text>
      ) : null}
    </Box>
  )

  const figures = (key: string, main: string, aside: string, dim = false) => (
    <Text key={key} tabular color={dim ? 'inactive' : 'secondaryText'}>
      {main}
      {aside ? <Text color="inactive">{`  ${aside.padStart(4)}`}</Text> : ''}
    </Text>
  )

  const details = (c: Category) => (
    <Box key={`d-${c.name}`} flexDirection="column" paddingLeft={2} marginBottom={0.5}>
      {c.about ? (
        <Text size="caption" color="secondaryText" wrap="wrap">
          {c.about}
        </Text>
      ) : null}
      {c.groups.map((g, gi) => (
        <Box key={`g-${c.name}-${gi}`} flexDirection="column" marginTop={0.25}>
          {g.title ? (
            <Text size="caption" color="inactive" weight="semibold">
              {g.title}
            </Text>
          ) : null}
          {g.items.map((it, ii) => (
            <Box key={`i-${c.name}-${gi}-${ii}`} flexDirection="row" flexWrap="nowrap" columnGap={1}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text size="caption" wrap="truncate-end">
                  {it.name}
                  {it.hint ? <Text color="inactive">{`  ${it.hint}`}</Text> : ''}
                </Text>
              </Box>
              <Box flexShrink={0}>
                <Text size="caption" tabular color="secondaryText">
                  {it.tokens !== undefined ? kTokens(it.tokens) : ''}
                </Text>
              </Box>
            </Box>
          ))}
          {g.more ? (
            <Text size="caption" color="inactive">
              +{g.more.count} more · {kTokens(g.more.tokens)}
            </Text>
          ) : null}
        </Box>
      ))}
    </Box>
  )

  // One category on one line: dot, name (a toggle when it has more to say),
  // figures at the edge. nowrap + a shrinking name box keeps the editor's
  // block-level Markdown link from pushing the row onto three lines.
  const row = (c: Category, aside: string, dim = false) => {
    const hasMore = c.about !== '' || c.groups.length > 0
    const isOpen = hasMore && open.includes(c.name)
    const chevron = hasMore ? (isOpen ? '▾' : '▸') : ' '
    const dot: RenderChildren = c.kind === 'used' ? <Text color={c.color}>●</Text> : <Text color="inactive">○</Text>
    // The terminal's Button carries the arrow in its label; the editor draws it
    // beside the link so the underline covers the name only.
    const name = isTerminal
      ? hasMore
        ? link(`t-${c.name}`, `${chevron} ${c.name}`, () => toggle(c.name))
        : <Text color={dim ? 'secondaryText' : undefined}>{`  ${c.name}`}</Text>
      : hasMore
        ? link(`t-${c.name}`, c.name, () => toggle(c.name))
        : <Text color={dim ? 'secondaryText' : undefined}>{c.name}</Text>

    return (
      <Box key={`c-${c.name}`} flexDirection="column">
        <Box key={`r-${c.name}`} flexDirection="row" flexWrap="nowrap" columnGap={1} alignItems="center" hover={{ backgroundColor: HOVER }}>
          {dot}
          {!isTerminal && (
            <Box flexShrink={0} width={1}>
              <Text color="inactive">{chevron}</Text>
            </Box>
          )}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            {name}
          </Box>
          <Box flexShrink={0}>{figures(`f-${c.name}`, kTokens(c.tokens), aside, dim)}</Box>
        </Box>
        {isOpen ? details(c) : null}
      </Box>
    )
  }

  const used = s.categories.filter(c => c.kind === 'used').sort((x, y) => y.tokens - x.tokens)
  const room = s.categories.filter(c => c.kind === 'free' || c.kind === 'buffer')
  const deferred = s.categories.filter(c => c.kind === 'deferred').sort((x, y) => y.tokens - x.tokens)
  const usedTotal = used.reduce((n, c) => n + c.tokens, 0)
  const buffer = s.categories.find(c => c.kind === 'buffer')
  const tone = toneOf(pressureOf(s))
  const toGo = s.compactAt !== null && s.tokens !== null ? s.compactAt - s.tokens : null

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" alignItems="flex-end">
        <Text>
          <Text size="title" weight="semibold" tabular color={tone}>
            {s.tokens === null ? '–' : percent(s.tokens, s.window)}
          </Text>
          <Text color="secondaryText">
            {'  '}
            {s.tokens === null ? 'no reply yet' : `${kTokens(s.tokens)} of ${kTokens(s.window)}`}
          </Text>
        </Text>
        {s.model ? (
          <Text size="caption" color="inactive">
            {s.model}
          </Text>
        ) : null}
      </Box>
      {stacked('fill', used, s.window, buffer)}
      {toGo !== null && (
        <Text size="caption" color={tone ?? 'inactive'}>
          {toGo > 0 ? `Auto-compact in ${kTokens(toGo)}` : 'Auto-compact due'} · at {kTokens(s.compactAt ?? 0)}
        </Text>
      )}

      {heading('h-in', 'In the window', `${kTokens(usedTotal)} used`)}
      {used.map(c => row(c, percent(c.tokens, usedTotal)))}

      {/* Free space and the buffer are shares of the whole window, not of what is used: their own section. */}
      {room.length > 0 && heading('h-room', 'Room left', `of ${kTokens(s.window)}`)}
      {room.map(c => row(c, percent(c.tokens, s.window), true))}

      {deferred.length > 0 && heading('h-out', 'Loaded on demand', 'outside the window')}
      {deferred.map(c => row(c, '', true))}

      {(s.costUsd !== null || s.limits.length > 0) && heading('h-session', 'Session', s.costUsd !== null ? `≈ $${s.costUsd.toFixed(2)} estimate` : undefined)}
      {s.limits.map(l => {
        const label = LIMIT_LABEL[l.kind] ?? l.kind
        const valueText = `${Math.round(l.percentUsed)}%${resetLabel(l.resetsAt, s.at)}`
        const color = toneOf(l.percentUsed / 100)

        return Progress ? (
          <Progress key={`l-${l.kind}`} label={label} value={l.percentUsed} max={100} valueText={valueText} {...(color ? { color } : {})} />
        ) : (
          <Box key={`l-${l.kind}`} flexDirection="column">
            <Text color="secondaryText">
              {label} <Text color={color ?? 'inactive'}>{valueText}</Text>
            </Text>
            {stacked(`lb-${l.kind}`, [{ color: color ?? '#d97757', tokens: l.percentUsed }], 100)}
          </Box>
        )
      })}

      <Box marginTop={1}>
        <Text size="caption" color="inactive">
          Updated {clockTime(s.at)} · estimates, as /context counts them
        </Text>
      </Box>
    </Box>
  )
}
