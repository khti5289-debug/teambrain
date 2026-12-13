# TeamBrain — DESIGN.md

v0.2 (stage 5–6): component specs added (explainer strip, backend badge,
A/B panel, recall callout). Color/typography/spacing tokens are UNCHANGED
since v0.1, so the awesome-design-md consult from slice 1 still governs —
no re-consult was needed.

Design system for the TeamBrain demo console. Tokens in this file are the
single source for the UI; `ui/styles.css` implements them as CSS variables
with the same names.

## Direction board (oil-ui step — 3 directions, one chosen)

The product is a **mission control for an agent team**: the hero is the live
stream of records landing in shared memory. Three directions were boarded:

- **A — Flight deck (CHOSEN).** Near-black blue-charcoal console. Left rail:
  three agent cards with status lights. Main stage: the memory stream as a
  dense operations feed — mono micro-labels, one color per record kind, the
  collision row gets the single motion moment. Reads as an ops tool judges
  can scan in seconds; kind-color coding stays legible at demo distance.
- **B — Newsroom wire.** Light editorial page, serif display, stream as a
  newswire column. Elegant, but the "team at work" signal is weaker and the
  kind-coding washes out on paper white.
- **C — Kanban observatory.** One column per agent, stream as a bottom river.
  Familiar, but splits the hero: the shared memory — the actual product —
  becomes a footer instead of the stage.

Direction A wins because the datapack stream IS the product; everything else
is instrumentation around it.

Token structure follows the organization used by mature developer-tool
design systems (role-named colors, tiered surfaces and hairlines, named type
steps — structure consulted from the awesome-design-md analyses of Linear
and Vercel; no identity, color, or typeface was copied).

## Colors (role-named)

```yaml
colors:
  canvas:        "#0b0e13"  # page background, deep blue-charcoal
  surface-1:     "#11161e"  # panels (agent cards, stream rows)
  surface-2:     "#161d27"  # raised elements, header bar
  surface-3:     "#1d2634"  # hover / active fills
  hairline:      "#232c3a"  # default borders
  hairline-strong: "#33405a"
  ink:           "#e9edf3"  # primary text
  ink-muted:     "#a7b1c0"  # body text
  ink-subtle:    "#67738a"  # labels, timestamps
  kind-claim:    "#f0b44a"  # amber — a task is held
  kind-finding:  "#3ecf8e"  # green — knowledge landed
  kind-decision: "#6e9bff"  # blue — a choice on record
  kind-lesson:   "#c792ea"  # violet — the team got smarter
  signal-reuse:  "#2dd4bf"  # teal — a finding was reused
  signal-alert:  "#fb7185"  # rose — collision moment only
  success:       "#3ecf8e"
  focus:         "#6e9bff"
```

Agent identity is deliberately NOT color-coded (kinds own the color system);
agents are told apart by name, initial monogram, and a status light
(idle = ink-subtle, working = kind-claim pulse, done = success).

## Typography

System stacks only (the demo must run offline): UI sans =
`ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif`; mono =
`ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace`.

```yaml
typography:
  display:    { size: 26px, weight: 650, lineHeight: 1.15, letterSpacing: -0.02em }
  headline:   { size: 17px, weight: 600, lineHeight: 1.3 }
  body:       { size: 14px, weight: 400, lineHeight: 1.55 }
  body-sm:    { size: 13px, weight: 400, lineHeight: 1.5 }
  micro-label:{ size: 11px, weight: 600, letterSpacing: 0.09em, transform: uppercase, family: mono }
  mono:       { size: 12.5px, family: mono, lineHeight: 1.5 }
```

## Spacing, radius, layout

- Spacing scale: 4 · 8 · 12 · 16 · 24 · 32 · 48.
- Radius: panels 12px, rows 8px, chips 999px.
- Desktop grid: `300px rail | 1fr stream`, gap 16, page padding 24, max-width 1440.
- Counters live in a single instrument strip above the stream (mono numerals).
- Mobile (≤760px): single column; agent rail becomes a horizontal snap-scroll
  row of compact cards; stream below; all tap targets ≥ 44px. It must read
  as a purpose-built mobile console, not a squeezed desktop page.

## Components

- **Agent card**: monogram tile, name (headline), role line (body-sm, muted),
  status light + status text (micro-label), current task (mono, truncated).
- **Stream row**: left rule 3px in the kind color; kind chip (micro-label,
  kind color on 12% tint); title (body, ink); body text (body-sm, muted);
  meta line (mono, subtle: agent · task · time · record id).
- **Special rows**: reuse rows carry a signal-reuse chip "REUSED"; the
  collision row carries a signal-alert chip "COLLISION AVOIDED" and is the
  one animated moment (see Motion).
- **Counter strip**: five instruments — reads · writes · searches ·
  collisions avoided · findings reused — mono numerals, micro-label captions.
- **Run bar**: mission line + primary button "Run the demo" (surface-3 fill,
  hairline-strong border, ink text; disabled while running).
- **Explainer strip** (stage 5–6): a slim 3-cell panel under the top bar —
  what this is · what to watch · the team — surface-1 panels, micro-label
  heads, body-sm text. It orients a first-time judge in under ten seconds;
  on mobile it stacks. No new tokens.
- **Backend badge** (stage 5–6): a pill in the top bar naming the ACTIVE
  backend honestly — "Local demo data" (idle-dot, ink-subtle) or "Meko live"
  (success dot) — with the LLM lane named next to it in mono subtle text.
  The badge is fed by `/api/state`, never hard-coded.
- **A/B panel** (stage 5–6): surface-1 panel between the counter strip and
  the stream. Header row (micro-label title + run button), then a table:
  metric rows × Shared / Isolated / Delta columns, mono numerals. Delta ink:
  signal-reuse when the shared run is better, kind-claim when it is worse,
  ink-subtle at zero. A one-line verdict under the table states the cost of
  no shared memory in plain words. signal-alert stays reserved for the
  collision moment and is never used here.
- **Recall callout** (stage 5–6, upgraded): the session-2 recall row is the
  second visual anchor after the collision row — surface-3 fill, full ink
  border, filled-ink chip "REMEMBER EVERYTHING", headline-size title. It
  must read as the payoff moment from across the room; no animation (the
  collision row keeps the single motion moment).

## Motion

One hero moment only: when the collision row lands, its left rule flashes
signal-alert once (600ms). All other rows enter with a 120ms fade/slide.
`prefers-reduced-motion` disables both.

## Break-ui rules (stress before shipping)

Long agent task titles truncate with ellipsis (never wrap into the chip);
empty stream shows a designed empty state ("No records yet — run the demo");
counters render 0, never NaN; record bodies wrap anywhere (long ids/URLs);
no element may overlap at 360px width.
