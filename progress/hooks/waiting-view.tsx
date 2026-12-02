// The Waiting view of the panel: every question, decision and approval Claude
// is blocked on the person for, until it is answered.
//
// Each row reads like an agent's: what (the question), then the small print
// (what it is about, the branch it was asked on), then what to do about it.
// Its age keeps the edge, as an agent's time does; a day or older turns amber,
// since an item forgotten for days is what this view is for.
//
// Two actions a row: Reply puts `Re #4 (question): ` in the prompt box (or on
// the clipboard where the surface draws its own box), so the answer goes out
// with the id Claude resolves it by; Done ticks it off. A
// cleared item stays a moment under "Recently cleared" with an Undo, so a slip
// costs nothing and Clear all is safe to offer.
import type { EngineInterface, RenderChildren } from 'claude-code'

import type { WaitItem, WaitList } from '../types'
import { MAX_OPEN, clearedItems, fmtAge, isStale, openItems, realOpen } from './waiting-model'

type Elements = ReturnType<EngineInterface['ui']['resolve']>

export type Action = { id: string; label: string; onPress: () => unknown }

export type WaitingViewArgs = {
  els: Elements
  isTerminal: boolean
  list: WaitList
  now: number
  accent: string
  hover: string
  /** The item whose reply was just copied to the clipboard; 0 for none. */
  copiedId: number
  /** The empty state's picture; null where none is drawn (the terminal). */
  mascot: RenderChildren
  /**
   * One line of actions under `key`: Markdown links in the editor (a Button
   * there is a bordered native button), Buttons in the terminal. `lead` is
   * plain text drawn struck through and dim before the links, as done.
   */
  actions: (key: string, parts: readonly Action[], lead?: string) => RenderChildren
  reply: (item: WaitItem) => unknown
  done: (item: WaitItem) => unknown
  undo: (item: WaitItem) => unknown
  clearAll: () => unknown
}

const CLEARED_SHOWN = 3
// Clear all is offered from this many open items: below it, Done is as quick.
const CLEAR_ALL_FROM = 3

export const waitingView = (a: WaitingViewArgs): RenderChildren => {
  const { Box, Text } = a.els
  const open = openItems(a.list)
  const cleared = clearedItems(a.list)
  // A Clear all shows its whole batch, so every item it took can be undone.
  const batch = cleared.filter(i => i.resolvedAt === cleared[0]?.resolvedAt)
  const recent = batch.length > CLEARED_SHOWN ? batch : cleared.slice(0, CLEARED_SHOWN)

  const heading = (key: string, label: string, aside?: string) => (
    <Text key={key} size="caption" color="inactive">
      <Text weight="semibold">{label.toUpperCase()}</Text>
      {aside ? `  ${aside}` : ''}
    </Text>
  )

  const openRow = (item: WaitItem) => {
    const meta = [item.context, item.branch, item.asks > 1 ? `asked ${item.asks}×` : ''].filter(Boolean).join(' · ')

    return (
      <Box key={`wait-${item.id}`} hover={{ backgroundColor: a.hover }} flexWrap="nowrap" columnGap={1} alignItems="flex-start" paddingY={0.25}>
        <Box minWidth={2} flexShrink={0}>
          <Text color={a.accent}>●</Text>
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Box flexWrap="nowrap" columnGap={1}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text key="question" wrap="wrap">
                {item.question}
              </Text>
            </Box>
            <Text size="caption" tabular color={isStale(item, a.now) ? 'warning' : 'secondaryText'}>
              {fmtAge(a.now - item.askedAt)}
            </Text>
          </Box>
          {meta ? (
            <Text key="meta" size="caption" color="secondaryText" wrap="truncate-end">
              {meta}
            </Text>
          ) : null}
          {/* nowrap, the links in a shrinking box: the editor's block-level Markdown must not push the row onto more lines. */}
          <Box key={`actions-${item.id}`} flexWrap="nowrap" columnGap={1}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              {a.actions(`w-${item.id}`, [
                { id: 'reply', label: 'Reply', onPress: () => a.reply(item) },
                { id: 'done', label: 'Done', onPress: () => a.done(item) },
              ])}
            </Box>
            <Text size="caption" tabular color="inactive">
              #{item.id}
            </Text>
          </Box>
          {a.copiedId === item.id ? (
            <Text key="copied" size="caption" color="success" wrap="wrap">
              Copied. Paste it into the prompt and answer.
            </Text>
          ) : null}
        </Box>
      </Box>
    )
  }

  const clearedRow = (item: WaitItem) => (
    <Box key={`cleared-${item.id}`} flexWrap="nowrap" columnGap={1} alignItems="flex-start">
      <Box minWidth={2} flexShrink={0}>
        <Text color="inactive">✓</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        {a.actions(`u-${item.id}`, [{ id: 'undo', label: 'Undo', onPress: () => a.undo(item) }], item.question)}
      </Box>
      <Text size="caption" color="inactive">
        {item.resolvedBy === 'claude' ? 'answered' : 'cleared'}
      </Text>
    </Box>
  )

  return (
    <Box flexDirection="column" rowGap={1}>
      {open.length === 0 ? (
        <Box key="empty" flexWrap="nowrap" columnGap={1} alignItems="center">
          {a.mascot}
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text weight="semibold">Nothing waiting on you</Text>
            <Text color="secondaryText" wrap="wrap">
              Questions and approvals Claude leaves for you collect here until they are answered. /progress-demo previews it.
            </Text>
          </Box>
        </Box>
      ) : (
        <Box key="open" flexDirection="column">
          {heading('h-open', 'Waiting on you', `${open.length}`)}
          {realOpen(a.list).length >= MAX_OPEN ? (
            <Text key="full" size="caption" color="warning" wrap="wrap">
              The list is full ({MAX_OPEN} open): new questions are not added until some are cleared.
            </Text>
          ) : null}
          {open.map(openRow)}
          {open.length >= CLEAR_ALL_FROM && a.actions('clear-all', [{ id: 'all', label: `Clear all ${open.length}`, onPress: a.clearAll }])}
        </Box>
      )}

      {recent.length > 0 && (
        <Box key="cleared" flexDirection="column">
          {heading('h-cleared', 'Recently cleared')}
          {recent.map(clearedRow)}
        </Box>
      )}
    </Box>
  )
}
