import type { SkinId } from '../types'

// Pixel avatars. One skin draws many individuals: the agent's id seeds its
// colors, shape, eyes and marks, so a crew of crabs is told apart at a glance
// and an agent keeps its face from running to finished to its detail view.
//
// The canvas is 20x16: the body takes columns 0-15, the role's prop and the
// mood's effect columns 16-19. Draw it at a multiple of 20 px (40, 60) so every
// pixel stays crisp. Colors are mid-tones: each reads on a light and a dark theme.
//
// Motion says "live": only `working`, `idle` and `asleep` animate, with CSS
// inside the SVG (the editor and the desktop draw it as an image, where CSS
// animation runs). Every loop starts on its rest pose and moves by whole
// pixels, and `prefers-reduced-motion` stops them all.

export type Tier = 'light' | 'medium' | 'careful' | 'heavy'

export type Role = 'dev' | 'designer' | 'researcher' | 'reviewer' | 'other'

/** working: scuttles, its prop busy. idle: blinks. happy: done. failed: dizzy and grey. asleep: z's. */
export type Mood = 'working' | 'idle' | 'happy' | 'failed' | 'asleep'

/**
 * `order` is the agent's place in the spawn order: it deals the skin's colors in
 * turn, so the agents side by side never share one; the seed picks the rest.
 */
export type Look = { seed: string; order?: number; tier?: Tier; role?: Role; mood?: Mood }

const W = 20
const H = 16

// --- the grid ------------------------------------------------------------------

type Grid = string[][]

const blank = (): Grid => Array.from({ length: H }, () => Array<string>(W).fill('.'))

/** Paints `rows` at (x, y); '.' leaves what is under it. */
const paint = (grid: Grid, rows: readonly string[], x: number, y: number): Grid => {
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx += 1) {
      const line = grid[y + dy]

      if (row[dx] !== '.' && line && x + dx >= 0 && x + dx < W) {
        line[x + dx] = row[dx]!
      }
    }
  })

  return grid
}

const mirror = (rows: readonly string[]) => rows.map(row => [...row].reverse().join(''))

// One path per color, a run of pixels per segment: about 1 KB a sprite, where
// a rect per pixel was 7 KB and 30 of them overran the webview's 256 KB tree.
const paths = (grid: Grid, colors: Record<string, string>) => {
  const runs = new Map<string, string[]>()

  grid.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x]!
      let n = 1

      while (row[x + n] === c) {
        n += 1
      }

      const fill = colors[c]

      if (fill) {
        runs.set(fill, [...(runs.get(fill) ?? []), `M${x} ${y}h${n}v1h-${n}z`])
      }

      x += n
    }
  })

  return [...runs].map(([fill, d]) => `<path fill="${fill}" d="${d.join('')}"/>`).join('')
}

// --- the seed ------------------------------------------------------------------

// FNV-1a, then one more scramble per pick so the traits vary independently.
const picker = (seed: string) => {
  let h = 2166136261

  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  }

  return <T>(list: readonly T[]): T => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
    h ^= h >>> 15

    return list[(h >>> 0) % list.length]!
  }
}

// --- colors --------------------------------------------------------------------

const SHARED: Record<string, string> = {
  K: '#2a1a14', // eyes, outlines
  W: '#ffffff',
  P: '#e06c88', // cheeks, mouths
  Y: '#f2c14e',
  g: '#9aa0a6',
  G: '#5f6670',
  N: '#9a6a3c',
  E: '#3fb37f',
  C: '#5b8fd1',
  Z: '#8a93a6',
}

const TIER_COLOR: Record<Tier, string> = {
  light: '#3fb37f',
  medium: '#4a90e2',
  careful: '#e0a030',
  heavy: '#e0603a',
}

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)

const mix = (hex: string, toward: string, share: number) =>
  `#${[0, 1, 2]
    .map(i => Math.round(channel(hex, i) * (1 - share) + channel(toward, i) * share).toString(16).padStart(2, '0'))
    .join('')}`

// A failed agent's avatar: every color but the ink washed toward grey.
const washed = (colors: Record<string, string>) =>
  Object.fromEntries(Object.entries(colors).map(([k, hex]) => [k, k === 'K' ? hex : mix(hex, '#8f8f8f', 0.62)]))

// --- faces ---------------------------------------------------------------------

// The left eye in a 3x3 cell; the right eye is its mirror.
const EYES = {
  square: ['KK.', 'KK.', '...'],
  tall: ['.K.', '.K.', '...'],
  shine: ['WK.', 'KK.', '...'],
  dot: ['...', '.K.', '...'],
} as const

const MOOD_EYES: Partial<Record<Mood, readonly string[]>> = {
  happy: ['.K.', 'K.K', '...'],
  // squeezed shut: > <
  failed: ['K..', '.K.', 'K..'],
  asleep: ['...', 'KKK', '...'],
}

type Face = { open: Grid; shut: Grid | undefined }

// The eyes drawn at two cells, and what a blink swaps them for.
const face = (style: keyof typeof EYES, mood: Mood, left: number, right: number, y: number): Face => {
  const eyes = MOOD_EYES[mood] ?? EYES[style]
  // A blink keeps the eye's lower row; a dot eye just goes out.
  const lid = ['...', style === 'dot' ? '...' : eyes[1]!, '...']
  const at = (rows: readonly string[]) => paint(paint(blank(), rows, left, y), mirror(rows), right, y)

  return { open: at(eyes), shut: MOOD_EYES[mood] ? undefined : at(lid) }
}

// --- props and effects -----------------------------------------------------------

const PROPS: Record<Role, readonly string[]> = {
  // a hammer, a pencil, a magnifier, a check
  dev: ['gggg', 'GGGG', '.N..', '.N..', '.N..'],
  designer: ['...P', '..Y.', '.Y..', 'K...'],
  researcher: ['CCC.', 'C.C.', 'CCC.', '...N'],
  reviewer: ['...E', '..E.', 'E.E.', '.E..'],
  other: [],
}

// How the prop moves while its agent works: taps, scribbles, scans, flashes.
const PROP_MOTION: Record<Role, string> = {
  dev: '.p{animation:a .5s steps(1) infinite}',
  designer: '.p{animation:x .5s steps(1) infinite}',
  researcher: '.p{animation:o 2s steps(1) infinite}',
  reviewer: '.p{animation:b 1s steps(1) infinite}',
  other: '',
}

const SPARKLE = ['.Y.', 'YYY', '.Y.']
const Z_BIG = ['ZZZ', '.Z.', 'ZZZ']
const Z_SMALL = ['Z.', '.Z']

const KEYFRAMES: Record<string, string> = {
  a: '@keyframes a{50%{transform:translateY(1px)}}',
  u: '@keyframes u{50%{transform:translateY(-1px)}}',
  x: '@keyframes x{50%{transform:translateX(-1px)}}',
  o: '@keyframes o{25%{transform:translateX(-1px)}50%{transform:translate(-1px,1px)}75%{transform:translateY(1px)}}',
  b: '@keyframes b{50%{opacity:0}}',
  d: '@keyframes d{50%{opacity:1}}',
  e: '@keyframes e{95%{opacity:0}}',
  f: '@keyframes f{95%{opacity:1}}',
}

// Only the keyframes the rules name are written.
const style = (rules: string) => {
  const used = Object.keys(KEYFRAMES).filter(name => new RegExp(`animation:${name} `).test(rules))

  return rules
    ? `<style>${rules}${used.map(name => KEYFRAMES[name]).join('')}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>`
    : ''
}

// --- a figure: what each skin hands back -------------------------------------------

type Figure = {
  colors: Record<string, string>
  /** Everything that never moves against the body. */
  body: Grid
  /** Two frames swapped twice a second while working (legs, a hem, treads); the first is the rest pose's. */
  steps: readonly [Grid, Grid]
  rest: Grid
  /** Lifted against the body on the off-beat while working: claws, an antenna. */
  limbs: Grid | undefined
  face: Face
}

type Build = (pick: ReturnType<typeof picker>, look: Required<Omit<Look, 'tier' | 'order'>> & { tier: Tier | undefined; order: number | undefined }) => Figure

// The pick is always made, so the traits after it stay the seed's with or without an order.
const dealt = <T>(list: readonly T[], order: number | undefined, picked: T): T => (order === undefined ? picked : list[order % list.length]!)

// --- crab ----------------------------------------------------------------------

const SHELLS = [
  ['#e58a6e', '#c96f55', '#f3b29c'],
  ['#f0a04b', '#cf7f2e', '#f7c588'],
  ['#e8829a', '#c7607a', '#f3adbd'],
  ['#a98be0', '#8668c4', '#c9b6ee'],
  ['#4fb8a8', '#37958a', '#8ed6ca'],
  ['#d9b27c', '#b98f58', '#ecd2a8'],
] as const

const CRAB_SHAPES = [
  // the classic block
  {
    rows: ['....BBBBBBBB....', ...Array<string>(6).fill('...BBBBBBBBBB...'), '...DDDDDDDDDD...'],
    legs: [3, 5, 10, 12],
  },
  // rounded under
  {
    rows: ['.....BBBBBB.....', ...Array<string>(6).fill('...BBBBBBBBBB...'), '....DDDDDDDD....'],
    legs: [4, 6, 9, 11],
  },
  // a dome
  {
    rows: ['.....BBBBBB.....', '....BBBBBBBB....', ...Array<string>(5).fill('...BBBBBBBBBB...'), '...DDDDDDDDDD...'],
    legs: [3, 5, 10, 12],
  },
] as const

// The left claw at columns 0-2, from row 4 down; the right is its mirror.
const CLAWS = {
  nub: [['...', '...', '...', '...', 'DD.', 'DDB'], undefined],
  raised: [['...', 'D.D', 'DD.', 'DD.', '.D.', '.DB'], undefined],
  // a fiddler: one big claw, one small
  fiddler: [['...', 'D.D', 'DDD', 'DD.', 'DD.', 'DDB'], ['...', '...', '...', '...', 'DD.', 'DDB']],
} as const

const CRAB_MARKS = {
  none: [],
  cheeks: [{ rows: ['P......P'], x: 4, y: 8 }],
  belly: [{ rows: ['LLLL', 'LLLL'], x: 6, y: 9 }],
  spots: [{ rows: ['D....D', '......', '......', '......', '.D..D.'], x: 5, y: 5 }],
} as const

const HATS: Record<Tier, { rows: readonly string[]; H: string; h: string }> = {
  // a cap, a beanie, a hard hat, a wizard's hat
  light: { rows: ['................', '.....HHHHHH.....', '....HHHHHHHH....', '....hhhhhhhhhhh.'], H: '#3fb37f', h: '#2e8a60' },
  medium: { rows: ['................', '.....HHHHHH.....', '....hhhhhhhh....', '...HHHHHHHHHH...'], H: '#4a90e2', h: '#2f6db5' },
  careful: { rows: ['................', '.....HHHHHH.....', '....HHHHHHHH....', '..hhhhhhhhhhhh..'], H: '#f2c14e', h: '#c9951a' },
  heavy: { rows: ['........H.......', '.......HH.......', '......HYHH......', '....hhhhhhhhh...'], H: '#8b6fd6', h: '#6a50b3' },
}

const legs = (cols: readonly number[], short: (i: number) => boolean) => {
  const grid = blank()

  cols.forEach((x, i) => paint(grid, short(i) ? ['D', 'D'] : ['D', 'D', 'D'], x, 12))

  return grid
}

const crab: Build = (pick, look) => {
  const [B, D, L] = dealt(SHELLS, look.order, pick(SHELLS))
  const shape = pick(CRAB_SHAPES)
  const eyes = pick(Object.keys(EYES) as (keyof typeof EYES)[])
  const [left, right] = CLAWS[pick(Object.keys(CLAWS) as (keyof typeof CLAWS)[])]
  const marks = CRAB_MARKS[pick(Object.keys(CRAB_MARKS) as (keyof typeof CRAB_MARKS)[])]
  const hat = look.tier ? HATS[look.tier] : undefined
  const body = paint(blank(), shape.rows, 0, 4)

  // The dizzy eyes take the cheeks' row.
  marks.forEach(m => (look.mood === 'failed' && m.rows[0] === 'P......P' ? body : paint(body, m.rows, m.x, m.y)))

  if (hat) {
    paint(body, hat.rows, 0, 0)
  }

  return {
    colors: { ...SHARED, B, D, L, ...(hat ? { H: hat.H, h: hat.h } : {}) },
    body,
    steps: [legs(shape.legs, i => i % 2 === 1), legs(shape.legs, i => i % 2 === 0)],
    rest: legs(shape.legs, () => false),
    limbs: paint(paint(blank(), left, 0, 4), mirror(right ?? left), 13, 4),
    face: face(eyes, look.mood, 4, 9, 6),
  }
}

// --- bot -----------------------------------------------------------------------

const METALS = [
  ['#aab4bf', '#7d8894'],
  ['#8793a3', '#5d6877'],
  ['#c9a86a', '#a3834a'],
  ['#8fc7b5', '#6aa593'],
  ['#d6a3ad', '#b07a86'],
] as const

const BOT_HEADS = [
  // square, round, eared
  ['...BBBBBBBBBB...', ...Array<string>(6).fill('..BBBBBBBBBBBB..'), '...DDDDDDDDDD...'],
  ['....BBBBBBBB....', '...BBBBBBBBBB...', ...Array<string>(4).fill('..BBBBBBBBBBBB..'), '...BBBBBBBBBB...', '....DDDDDDDD....'],
  ['...BBBBBBBBBB...', '..BBBBBBBBBBBB..', '..BBBBBBBBBBBB..', 'DDBBBBBBBBBBBBDD', 'DDBBBBBBBBBBBBDD', '..BBBBBBBBBBBB..', '..BBBBBBBBBBBB..', '...DDDDDDDDDD...'],
] as const

// The screen behind the eyes, rows 4-6.
const VISORS = [
  ['VVVVVVVVVV', 'VVVVVVVVVV', 'VVVVVVVVVV'],
  ['VVVV..VVVV', 'VVVV..VVVV', 'VVVV..VVVV'],
  ['.VVVVVVVV.', 'VVVVVVVVVV', '.VVVVVVVV.'],
] as const

// The bulb is `A`, lit on the off-beat.
const ANTENNAS = [
  ['.......AA.......', '.......DD.......'],
  ['....A......A....', '....D......D....'],
  ['......AAAA......', '.....DDDDDD.....'],
] as const

const BOT_MOUTHS = [
  ['WWWW', '.WW.'],
  ['W.WW.W', '.W..W.'],
  ['WWWWWW', '..WW..'],
] as const

const CHESTS = [['.AA.'], ['A.A.'], ['AAAA']] as const

const bot: Build = (pick, look) => {
  const [B, D] = dealt(METALS, look.order, pick(METALS))
  const head = pick(BOT_HEADS)
  const visor = pick(VISORS)
  const antenna = pick(ANTENNAS)
  const mouth = pick(BOT_MOUTHS)
  const chest = pick(CHESTS)
  const eyes = pick(['square', 'tall', 'shine'] as const)
  const V = look.tier ? TIER_COLOR[look.tier] : '#56c2c9'
  const body = paint(blank(), head, 0, 2)

  paint(body, visor, 3, 4)
  paint(body, ['.....DDDDDD.....', '..DDDDDDDDDDDD..', '.DDDDDDDDDDDDDD.', '.DDDDDDDDDDDDDD.'], 0, 10)
  paint(body, chest, 6, 12)

  const talk = (rows: string) => paint(blank(), [rows], 8 - rows.length / 2, 8)

  return {
    colors: { ...SHARED, B, D, V, A: V, W: '#4b5563', K: '#14202b' },
    body,
    steps: [talk(mouth[0]), talk(mouth[1])],
    rest: talk(mouth[0]),
    limbs: paint(blank(), antenna, 0, 0),
    face: face(eyes, look.mood, 4, 9, 4),
  }
}

// --- ghost ---------------------------------------------------------------------

const GHOST_TINT: Record<Tier, readonly [string, string]> = {
  light: ['#8fd9b4', '#5fbf8e'],
  medium: ['#9cc0f2', '#6a9fe6'],
  careful: ['#f0cc72', '#d9a520'],
  heavy: ['#ec9b80', '#d9714f'],
}

// No effort known: one of three pale sheets.
const GHOST_PLAIN = [
  ['#b9b4d6', '#9690bd'],
  ['#a9c3d6', '#84a3ba'],
  ['#d8c9a8', '#b8a882'],
] as const

// A silhouette down to its hem, the row its eyes sit on, and its two hems.
const GHOSTS = [
  {
    rows: ['.....BBBBBB.....', '...BBBBBBBBBB...', '..BBBBBBBBBBBB..', '..BBBBBBBBBBBB..', ...Array<string>(6).fill('.BBBBBBBBBBBBBB.')],
    top: 1,
    eyes: 4,
    hems: [
      ['.DDDDDDDDDDDDDD.', '.DD.DDD..DDD.DD.', '.D...D....D...D.'],
      ['.DDDDDDDDDDDDDD.', '.DDD.DD..DD.DDD.', '..D...D..D...D..'],
    ],
  },
  // tall and narrow
  {
    rows: ['......BBBB......', '....BBBBBBBB....', '...BBBBBBBBBB...', ...Array<string>(8).fill('..BBBBBBBBBBBB..')],
    top: 0,
    eyes: 4,
    hems: [
      ['..DDDDDDDDDDDD..', '..DD.DD..DD.DD..', '..D...D..D...D..'],
      ['..DDDDDDDDDDDD..', '..D.DDD..DDD.D..', '....D.D..D.D....'],
    ],
  },
  // squat
  {
    rows: ['....BBBBBBBB....', '..BBBBBBBBBBBB..', ...Array<string>(6).fill('.BBBBBBBBBBBBBB.')],
    top: 3,
    eyes: 5,
    hems: [
      ['.DDDDDDDDDDDDDD.', '.DD.DDD..DDD.DD.', '.D...D....D...D.'],
      ['.DDDDDDDDDDDDDD.', '.DDD.DD..DD.DDD.', '..D...D..D...D..'],
    ],
  },
] as const

// Drawn three rows under the eyes' top, centered.
const GHOST_MOUTHS = [['PP'], ['KK', 'KK'], ['K..K', '.KK.'], []] as const

const ghost: Build = (pick, look) => {
  // A ghost's color is its effort's, so the order deals the silhouettes instead.
  const sheet = dealt(GHOSTS, look.order, pick(GHOSTS))
  const eyes = pick(Object.keys(EYES) as (keyof typeof EYES)[])
  const mouth = pick(GHOST_MOUTHS)
  const hasCheeks = pick([true, false])
  const [B, D] = look.tier ? GHOST_TINT[look.tier] : dealt(GHOST_PLAIN, look.order, pick(GHOST_PLAIN))
  const body = paint(blank(), sheet.rows, 0, sheet.top)

  // A sleeper's and a dizzy one's mouth is shut.
  if (look.mood !== 'asleep' && look.mood !== 'failed') {
    paint(body, mouth, 8 - (mouth[0]?.length ?? 0) / 2, sheet.eyes + 3)
  }

  if (hasCheeks && look.mood !== 'failed') {
    paint(body, ['P........P'], 3, sheet.eyes + 2)
  }

  const hem = (rows: readonly string[]) => paint(blank(), rows, 0, 11)

  return {
    colors: { ...SHARED, B, D },
    body,
    steps: [hem(sheet.hems[0]), hem(sheet.hems[1])],
    rest: hem(sheet.hems[0]),
    limbs: undefined,
    face: face(eyes, look.mood, 4, 9, sheet.eyes),
  }
}

const BUILD: Record<SkinId, Build> = { crab, bot, ghost }

// --- the drawing -----------------------------------------------------------------

const merged = (...grids: (Grid | undefined)[]) =>
  grids.reduce<Grid>((all, grid) => (grid ? paint(all, grid.map(row => row.join('')), 0, 0) : all), blank())

const cache = new Map<string, string>()

/** The avatar of one agent: the same seed draws the same individual in every mood. */
export const avatarSvg = (skin: SkinId, { seed, order, tier, role = 'other', mood = 'idle' }: Look): string => {
  const key = `${skin}/${seed}/${order}/${tier}/${role}/${mood}`
  const cached = cache.get(key)

  if (cached !== undefined) {
    return cached
  }

  const pick = picker(seed)
  // The loops of a crew start apart, so it never moves in step.
  const beat = pick([0, 0.2, 0.4, 0.6, 0.8])
  const blink = pick([0, 0.9, 1.7, 2.6, 3.4])
  const fig = BUILD[skin](pick, { seed, order, tier, role, mood })
  const colors = mood === 'failed' ? washed(fig.colors) : fig.colors
  const prop = paint(blank(), PROPS[role], 16, 7)
  const group = (cls: string, grid: Grid | undefined, isHidden = false) =>
    grid ? `<g class="${cls}"${isHidden ? ' opacity="0"' : ''}>${paths(grid, colors)}</g>` : ''
  const blinks = fig.face.shut
    ? group('e', fig.face.open) + group('f', fig.face.shut, true)
    : paths(fig.face.open, colors)
  const blinkRules = fig.face.shut
    ? `.e{animation:e 4s steps(1) -${blink}s infinite}.f{animation:f 4s steps(1) -${blink}s infinite}`
    : ''
  let rules = ''
  let inner = ''

  if (mood === 'working') {
    rules = `.a{animation:a 1s steps(1) -${beat}s infinite}.b{animation:b .5s steps(1) infinite}.d{animation:d .5s steps(1) infinite}.c{animation:u 1s steps(1) -${beat}s infinite}${blinkRules}${PROP_MOTION[role]}`
    inner = `<g class="a">${group('b', fig.steps[0])}${group('d', fig.steps[1], true)}${paths(fig.body, colors)}${group('c', fig.limbs)}${blinks}</g>${group('p', prop)}`
  } else if (mood === 'idle') {
    rules = blinkRules
    inner = paths(merged(fig.rest, fig.body, fig.limbs, prop), colors) + blinks
  } else if (mood === 'asleep') {
    // Slow breath, and two z's taking turns.
    rules = '.a{animation:a 3s steps(1) infinite}.b{animation:b 3s steps(1) infinite}.d{animation:d 3s steps(1) infinite}'
    inner = `<g class="a">${paths(merged(fig.rest, fig.body, fig.limbs, fig.face.open), colors)}</g>${group('b', paint(blank(), Z_SMALL, 16, 3))}${group('d', paint(blank(), Z_BIG, 17, 0), true)}`
  } else {
    const fx = mood === 'happy' ? paint(blank(), SPARKLE, 17, 1) : undefined

    inner = paths(merged(fig.rest, fig.body, fig.limbs, fig.face.open, prop, fx), colors)
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">${style(rules)}${inner}</svg>`

  // A session's agents come and go; the cache must not grow with them forever.
  if (cache.size > 300) {
    cache.clear()
  }

  cache.set(key, svg)

  return svg
}
