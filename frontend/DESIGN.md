> Reference only for UI/CSS tasks — do not auto-load for backend/ETL changes.

# DESIGN.md — CoRe Frontend Design System & Architecture

> **Aesthetic Thesis:** *Warm Editorial Precision* — a Swiss-Indian academic reference ledger crossed with a crisp modern examination gazette. Built for anxious Class 12 families on 4G Android phones and desktop side-by-side reviews.

---

## 1. Non-Negotiable Anti-Slop Rules

Every screen, component, and CSS rule in `frontend/` obeys:
- **NO** `Inter`, `Roboto`, or generic system-SaaS default stacks.
- **NO** purple-to-blue gradients, mesh blobs, neon accents, or decorative hero illustrations.
- **NO** glassmorphism (`backdrop-filter: blur`), heavy drop shadows, or floating pill clouds.
- **NO** rounded-square icon tiles sitting above section headings.
- **NO** cards nested inside cards inside cards — uses **hairline rules (`1px solid`)**, crisp typographic hierarchy, and subtle warm surface steps instead.
- **NO** marketing hero landing page blocking the Explorer tool.
- **NO** red/green-only status coding; every semantic margin state pairs hue + distinct luminance + text label + geometric glyph.

---

## 2. Color System (OKLCH, Light-First)

All colors are defined in **OKLCH** inside [`frontend/src/index.css`](src/index.css) with perceptual contrast verified for bright outdoor mobile screens (`>= 4.5:1` for body text, `>= 3:1` for UI borders/graphics). Light-first archival paper palette; print styles inherit pure white paper.

### Surfaces & Ink
| Token | OKLCH Value | Role |
|---|---|---|
| `--color-canvas` | `oklch(0.976 0.004 252)` | Archival mineral-slate paper background |
| `--color-surface` | `oklch(1 0 0)` | Primary ledger sheet, filter bar, results rows, shortlist panel |
| `--color-recessed` | `oklch(0.955 0.005 252)` | Input wells, table column headers, secondary recessed controls |
| `--color-hover` | `oklch(0.968 0.004 252)` | Row hover & subtle active surface |
| `--color-ink` | `oklch(0.205 0.015 260)` | Headlines, college names, cutoff numerals |
| `--color-ink-secondary` | `oklch(0.425 0.014 260)` | Branch names, category descriptions, helper text |
| `--color-ink-muted` | `oklch(0.545 0.012 260)` | Micro-labels, column captions, metadata |
| `--color-rule` | `oklch(0.892 0.006 252)` | Internal row dividers, hairline ledger rules |
| `--color-rule-strong` | `oklch(0.785 0.010 252)` | Input borders, panel frames, focus container edges |

### Single Authoritative Accent — Deep Gazette Indigo
| Token | OKLCH Value | Role |
|---|---|---|
| `--color-accent` | `oklch(0.390 0.115 262)` | Primary CTA (`Find Colleges`), saved row badges, focus ring |
| `--color-accent-hover` | `oklch(0.330 0.118 262)` | Primary CTA hover/pressed |
| `--color-accent-tint` | `oklch(0.952 0.020 262)` | Subtle active filter pill, saved badge & banner background |
| `--color-accent-ink` | `oklch(0.990 0.004 252)` | Text on `--color-accent` |

### Colorblind-Safe Semantic Cutoff Margins
Used strictly for comparing the student's entered percentile ($P$) against a branch's historical `[min_cutoff, max_cutoff]` range:

| State | Rule | Token (Ink) | Token (Tint) | Required Label & Marker |
|---|---|---|---|---|
| **Safe margin** | $P \ge \text{max\_cutoff}$ | `oklch(0.410 0.095 178)` (Deep Spruce Teal) | `oklch(0.952 0.022 178)` | `● Safe margin` (`+X.XXXX` above past peak) |
| **In range** | $\text{min\_cutoff} + 0.5 \le P < \text{max\_cutoff}$ | `oklch(0.500 0.115 74)` (Warm Ochre) | `oklch(0.958 0.028 82)` | `◐ In range` (within recent round range) |
| **Borderline** | $\text{min\_cutoff} \le P < \text{min\_cutoff} + 0.5$ | `oklch(0.470 0.125 34)` (Muted Terracotta) | `oklch(0.954 0.024 36)` | `△ Borderline` (close to lowest recent cutoff) |
| **Status / Alert** | Error banners | `oklch(0.450 0.145 25)` | `oklch(0.956 0.024 25)` | Calm inline notice with retry action |

### Trend Series Palette (Multi-Year Separation)
When plotting multiple years inside a single selected Seat Level (`SL`, `HU_HU`, etc.) inside `TrendsSheet`:
- **Year Series:** Distinct strokes and point markers per admission year (solid Indigo `oklch(0.390 0.115 262)`, dashed Burnt Sienna `oklch(0.520 0.110 42)`, dotted Teal-Slate `oklch(0.470 0.080 178)`).
- **Student Percentile Reference Line:** Horizontal dashed rule labeled with the user's percentile.

---

## 3. Typography & Numeric Precision

### Font Stack
Loaded via **Google Fonts CDN** in [`frontend/index.html`](index.html) (`preconnect` + `display=swap`) with fallback system fonts:
1. **Editorial Masthead (`--font-display`):** `'Newsreader', Georgia, 'Times New Roman', serif`
   - Used *sparingly* for the compact **CoRe** masthead title, print-view sheet header, and empty-state headings.
2. **UI & Body (`--font-sans`):** `'IBM Plex Sans', ui-sans-serif, system-ui, -apple-system, sans-serif`
   - Crisp legibility for Maharashtra college names, branch names, and decoded category labels.
3. **Numeric & Code (`--font-mono`):** `'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace`
   - Enforced with `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1;` (`.tabular-nums`) on **every** percentile input, 7-decimal cutoff readout, 10-digit DTE Choice Code, CAP round badge, Option Form priority index (`#1`, `#2`, ...), and pagination indicator.

---

## 4. Layout & Component Architecture

### Workspace Structure (`Explorer` / `My Shortlist` Tabbed Workspace)
- **Max Container Width:** `1320px` centered (`px-4 sm:px-6`).
- **Sticky Header (`Header.tsx`):**
  - Left: `CoRe` masthead mark + `MHT-CET Engineering Explorer` subtitle.
  - Right: Segmented view switcher (`Explorer` | `My Shortlist` with live `savedCount` badge whenever `savedCount > 0`) + account control (`Sign in` or `@username` + `Sign out`).
- **Explorer Tab (`FilterBar.tsx` + `CollegeResults.tsx`):**
  - **Filter Strip:** `inputMode="decimal"` percentile input, searchable `SearchableSelect` comboboxes (`ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter`/`Escape` keyboard support) for Seat Category (`CODE — Plain English`) and Engineering Branch, Maharashtra Division selector, Institute Type attribute selector, Sort Results selector, College / Choice Code search input, and `Find Colleges` primary button (`min-h-[44px]`).
  - **Desktop Table (`>= md`):** Hairline-divided rows showing `Code`, `College & Branch` (with subtle Institution Status badge, Division, and `Rank #best – #closing` merit range), `Min Cutoff`, `Max Cutoff`, `Margin` badge, and `Compare`, `Cutoff History` + `Save` / `Saved #N` actions.
  - **Mobile Stacked Cards (`< md`):** Touch-friendly stacked ledger cards with 2-column cutoff readouts and `44px`-tall action buttons.
  - **Pagination Footer:** `Previous`, `Page X of Y`, `Next`, plus `Per page` (`10 / 20 / 30`) selector.
- **Sticky Comparison Tray & Side-by-Side Comparison Drawer (`CompareDrawer.tsx`):**
  - Selecting 2–3 choices enables `Compare Side-by-Side` in a sticky bottom tray, opening a drawer with parallel historical queries, Year & Seat Level selectors, an overlaid `<CutoffLineChart />` SVG series graph, a side-by-side comparison matrix (Cutoffs, Merit Rank range, Status, Margin), and 1-click Save actions.
- **Cutoff History Slide-Over Drawer (`TrendsSheet.tsx`):**
  - Triggered from `Cutoff History` on any row without losing scroll position.
  - Seat-level segmented tabs (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`), custom zero-dependency accessible SVG `<CutoffLineChart />` (`viewBox="0 0 560 240"`, distinct marker shapes + strokes + horizontal reference line for the user's percentile, clamped Y-axis `[max(0, min - 1), min(100, max + 1)]`, keyboard/hover/tap tooltips), and a compact exact-value table below.
- **My Shortlist Tab (`ShortlistView.tsx`):**
  - **Zero-Login-Wall Draft Mode:** Guests immediately manage their local Option Form with a subtle non-blocking sync banner (`"Saved on this device only. Sign in to sync your Option Form across devices."`).
  - **Authenticated Draft Import Banner:** When signed in with local draft items present, shows a calm top banner with `Import into account` and `Discard local draft`.
  - **Ordered List:** Interactive priority badge (`#1`, `#2`, ... clicking opens an inline `Move to Position #N` quick-jump editor), 10-digit DTE Choice Code (`Choice Code: XXXXXXXXXX`), College Name, Branch Name, `@dnd-kit` drag handle, `Move Up` / `Move Down` buttons (`disabled` while reordering), and `Remove` button.
  - **Export & Print:** `Download Option Form (CSV)` (including `Choice Code` and formula-injection escaping) and `Print` (`@media print` A4 portrait checklist).
  - **Fault Isolation (`ErrorBoundary.tsx`):** Root React `ErrorBoundary` wrapping `<QueryClientProvider>` so unexpected client render errors show a calm recovery card with zero stack-trace jargon.

---

## 5. Performance & Accessibility Guardrails

1. **Request Hygiene:** TanStack Query v5 (`staleTime: 5m` for recommendations, `1h` browser cache for `/catalog/filters`), `AbortController` signal cancellation on rapid filter changes, and 15-second request timeout with plain-English error mapping.
2. **Accessibility (`WCAG 2.1 AA`):** `44px` minimum touch targets on mobile controls, `aria-live="polite"` status announcements, `aria-current="page"` navigation state, keyboard-navigable comboboxes, and `@dnd-kit` keyboard + pointer sorting.
3. **Strict Copy Compliance:** Plain admissions English throughout—never exposing technical stack names or raw HTTP status codes to end users.
