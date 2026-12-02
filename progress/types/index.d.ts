export type TodoItem = {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm: string
  /** The task's id, for a list built from TaskCreate/TaskUpdate; TodoWrite items have none. */
  id?: string
}

export type Tokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** A subagent's own todo list, boiled down for its row. */
export type TodoSummary = { done: number; total: number; current: string }

/**
 * Why a finished row did not answer: the turn's reason, or `lost` when the
 * mod never heard its end (a restart, or a reload mid-turn).
 */
export type EndReason = '' | 'aborted' | 'refusal' | 'error' | 'lost'

export type SkinId = 'crab' | 'bot' | 'ghost'

export type AgentRow = {
  id: string
  /** Its place in the spawn order, from 0: deals its avatar's color, so neighbours differ. */
  order: number
  label: string
  role: string
  model: string
  /** The effort of its latest model call (`low` ... `max`), when the model takes one. */
  effort: string
  status: 'running' | 'done' | 'failed'
  reason: EndReason
  startedAt: number
  endedAt: number
  steps: number
  tokens: Tokens
  /** Prompt tokens of its latest model call: what its context holds. */
  context: number
  todos: TodoSummary | null
  /** The main todo this agent took on, by its text; '' when none matched. */
  task: string
  /** Its latest tool call in words ("Editing register.tsx"); '' before the first. */
  activity: string
  /** The first line of its answer, for its finished row; '' until it ends. */
  result: string
  /** A workflow's agent: `$.agent.list()` never lists it. */
  isWorkflow: boolean
}

export type ToolEntry = { tool: string; target: string; isError: boolean; ms: number; at: number }

export type FileEntry = { path: string; edits: number }

/** What the detail view shows of one agent; written by that agent's events alone. */
export type AgentDetail = {
  prompt: string
  type: string
  todos: TodoItem[]
  /** Newest last, the latest 50. */
  tools: ToolEntry[]
  toolCount: number
  errorCount: number
  files: FileEntry[]
  answer: string
}

/** Usage of rows trimmed past the cap, so the totals never shrink. */
export type Archive = { tokens: Record<string, Tokens>; firstStart: number }

// --- the Context view ---

/** One line inside an expanded category. */
export type DetailItem = { name: string; tokens?: number; hint?: string }

export type DetailGroup = {
  title?: string
  items: DetailItem[]
  /** What the cut left out: how many lines, and their tokens. */
  more?: { count: number; tokens: number }
}

export type Category = {
  name: string
  tokens: number
  color: string
  kind: 'used' | 'free' | 'buffer' | 'deferred'
  /** One line on what it is and what to do about it. */
  about: string
  groups: DetailGroup[]
}

export type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

/** One measurement of the live context window, boiled down for the panel. */
export type ContextSnapshot = {
  /** `$.clock.now()` when it was taken; 0 before the first. */
  at: number
  /** Input tokens of the last response; null before the window's first response. */
  tokens: number | null
  window: number
  model: string
  categories: Category[]
  compactAt: number | null
  costUsd: number | null
  limits: RateLimit[]
}

/** Which view of the panel shows. */
export type PaneView = 'agents' | 'context' | 'waiting'

// --- the Waiting view: what Claude is blocked on the person for ---

/** One question, decision or approval Claude left for the person. */
export type WaitItem = {
  /** Per project, from 1, never reused: what Claude and the person call it by (`#4`). */
  id: number
  /** The question in short, as asked. */
  question: string
  /** One line on what it is about; '' when none was given. */
  context: string
  /** The git branch checked out when it was asked; '' outside a repository. */
  branch: string
  askedAt: number
  /** The latest time it was asked again; `askedAt` until then. */
  lastAskedAt: number
  /** How often it was asked: a question asked again is not added twice. */
  asks: number
  /** Who put it on the list: Claude through the tool, or the mod reading Claude's reply. */
  by: 'tool' | 'reply'
  /** 0 while open. */
  resolvedAt: number
  /** Who cleared it: the person in the panel, or Claude once it was answered. */
  resolvedBy: '' | 'you' | 'claude'
  /** A /progress-demo item: drawn, never stored, never told to Claude. */
  isDemo?: boolean
}

/** One project's list, as stored under `waiting:<root>` and drawn. */
export type WaitList = {
  /** The project root it belongs to. */
  root: string
  /** Bumped on every change: of two copies, the higher is the newer. */
  rev: number
  /** The id the next item takes. */
  next: number
  items: WaitItem[]
}

declare module 'claude-code' {
  // The mod's own tool, so a `tool.call` hook can match it by name.
  interface McpToolInputs {
    /** Add to or resolve on the person's Waiting list. */
    mcp__progress__waiting: {
      add?: ({ question: string; context?: string } | string)[]
      resolve?: (number | string)[]
    }
  }

  interface PluginState {
    progress: {
      todos: Shaped<TodoItem[]>
      agents: Shaped<AgentRow[]>
      archive: Shaped<Archive>
      detail: StateFamily<Shaped<AgentDetail>>
      /** Main-thread tokens by model id, and any agent's the mod has no row for. */
      main: Shaped<Record<string, Tokens>>
      /** Last tick of the clock, ms; redraws running elapsed times. */
      now: number
      /** The session's title, the heading of the band and the panel. */
      title: string
      /** Clamped blocks opened in full: `finished`, `planned`, `<id>:task`, `<id>:result`, `<id>:tools`. */
      expanded: string[]
      /** The agent the panel shows in detail; '' for the overview. */
      selected: string
      skin: SkinId
      /** The band was closed; it comes back with the next todo update. */
      isBandHidden: boolean
      /** Which view of the panel shows: the agents, the context window or what waits on the person. */
      view: PaneView
      /** The latest measurement of the context window. */
      context: Shaped<ContextSnapshot>
      /** Names of the context categories the person expanded. */
      contextOpen: Shaped<string[]>
      /** This project's waiting list, loaded from the store; what the Waiting view draws. */
      waiting: Shaped<WaitList>
      /** The item whose reply was just copied, for where no prompt box takes it; 0 for none. */
      waitingCopied: number
      /** The waiting band was closed; it comes back with the next new item. The todo band has its own flag. */
      isWaitingBandHidden: boolean
    }
  }
}
