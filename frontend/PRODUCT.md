# PRODUCT.md — CoRe (College Recommendation & CAP Option Form Planner)

> **Scope:** Product specification for the CoRe React 19 web frontend (`frontend/`), synchronized with the FastAPI backend contracts documented in [`docs/API.md`](../docs/API.md).

---

## 1. Product Identity & Mission

**CoRe** is an MHT-CET Engineering College Explorer and CAP (Centralized Admission Process) Option Form Planner built for Class 12 engineering aspirants and their parents across Maharashtra.

During MHT-CET CAP results week, students make high-stakes preference decisions using official cutoff lists spanning hundreds of colleges, branches, seat categories, and multi-round allocations. Existing PDFs and generic predictor portals force families to decode cryptic CET seat codes (`GOPENS`, `LOBCH`, `DEFRNT1S`), squint at rounded percentiles, and manually track preferences in spreadsheets.

CoRe turns official historical Stage I CAP cutoff records into a calm, fast, trustworthy decision instrument:
1. **Immediate eligibility lookup** down to 7 decimal places of MHT-CET percentile.
2. **Plain-English seat category decoding** alongside official CAP codes.
3. **Clean historical trend inspection** across admission years, CAP rounds (`R1`–`R4`), and seat allocation levels (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`).
4. **Zero-friction CAP Option Form planning** with instant guest persistence on-device, optional account sync, drag-and-drop & step reordering, CSV export with DTE Choice Codes, and A4 print formatting.

---

## 2. Target Users & Operating Context

| Dimension | Reality & Design Implication |
|---|---|
| **Primary Users** | Class 12 MHT-CET engineering aspirants (ages 17–19) and their parents reviewing choices together. |
| **Device Split** | **80%+ mobile traffic** on mid-range Android smartphones over 4G/5G connections; **~20% desktop/laptop** used for side-by-side family comparison and printing Option Forms. |
| **Emotional State** | High-stakes, time-pressured, anxious during CAP Round 1–4 windows. Zero patience for marketing fluff, slow hydration, or cryptic errors. |
| **Core Success Metric** | Time from page load to seeing accurate eligible colleges and opening a trend or adding to the Option Form (< 5 seconds on 4G). |
| **Entry Point** | Opens **directly into the live Percentile & Category Explorer**. No hero banner, no feature carousel, no login wall. |

---

## 3. Core User Jobs & Flows

### Job 1 — Check Eligible Colleges & Branches
- **Inputs:**
  - **MHT-CET Percentile (`0.0000000` – `100.0000000`):** Accepts precise percentile values, uses a decimal keypad on mobile (`inputMode="decimal"`), preserves precision, and never forces integer rounding.
  - **Seat Category:** Keyboard-navigable searchable selector displaying decoded plain-English meaning alongside the official CAP code (e.g., `GOPENS — General, Open, State Level`). Defaults to `GOPENS` (if present in `/catalog/filters`, else `All`). Selecting `All` displays a clear inline advisory: *"Showing all seat types combined (General, Reserved, Defence, PWD, and Orphan). Pick your exact category for accurate eligibility."*
  - **Preferred Branch (optional):** Defaults to `All`; keyboard-navigable searchable list from `/catalog/filters`.
  - **Maharashtra Division (optional):** Defaults to `All`; lists divisions from `/catalog/filters` (`Amravati Division`, `Aurangabad Division`, `Mumbai Division`, `Nagpur Division`, `Nashik Division`, `Pune Division`).
  - **Institute Type (optional):** Non-exclusive attribute filter (`All`, `Government`, `Autonomous`, `University`, `Minority`, `Un-Aided`) covering 100% of catalog colleges.
  - **College or Choice Code Search (optional):** Filters matching college names or 10-digit DTE choice codes directly on the backend.
  - **Sort Order:** Supports Highest Peak Cutoff (max_cutoff_desc), Highest Floor Cutoff (min_cutoff_desc), and Closest to My Score (closest_match).
- **Execution:** `GET /recommender/` with `page` (`>= 1`) and `page_size` (`5`–`30`, user-selectable `10 / 20 / 30`).
- **Output & Ranking:**
  - Displays total matching choices (`count`) ordered by the selected sort mode.
  - Each row/item shows: **Branch Code** (`tabular-nums`), **College Name**, **Branch Name**, **Institution Status**, **Division**, **Merit Rank Range** (`Rank #best – #closing`), **Min Cutoff** & **Max Cutoff**, and a colorblind-safe **Margin Indicator** comparing the student's entered percentile against `[min_cutoff, max_cutoff]` across the latest admission years (`Safe margin`, `In range`, `Borderline`).
  - Zero-result state guides action calmly without dead ends (suggesting clearing search or widening branch/division/institute type to `All`).

### Job 2 — Inspect Multi-Year CAP Round Cutoff Trends & Side-by-Side Comparison
- **Cutoff History (`TrendsSheet`):** Selecting **"Cutoff History"** on any row opens a slide-over drawer plotting **CAP Rounds (`R1`–`R4`)** vs **Cutoff Percentile** using a custom zero-dependency accessible SVG `<CutoffLineChart />` (`circle`, `square`, `diamond` markers + dashed/dotted multi-year strokes + `Your percentile` reference line), clean **Seat Level** tabs (`SL`, `HU_HU`, `HU_OHU`, `OHU_HU`, `OHU_OHU`), and an exact-value reference table below.
- **Side-by-Side Comparison (`CompareDrawer`):** Checking `Compare` on 2–3 eligible choices activates a sticky bottom tray with **"Compare Side-by-Side"**, opening a drawer with parallel historical queries, Year and Seat Level selectors, overlaid `<CutoffLineChart />` comparison curves, a full side-by-side matrix (Min/Max Cutoffs, Merit Rank Range, Institution Status, Margin), and 1-click Save buttons.

### Job 3 — Build, Reorder & Export the CAP Option Form Shortlist
- **Capacity:** Up to **100** college-branch choices (enforced locally and by backend `MAX_SAVED_LIST_ITEMS = 100`).
- **Two-Tier Frictionless Shortlisting (Implemented):**
  - **Guest / Local Draft Mode:** Unauthenticated visitors immediately save, reorder, print, and export a **Local Draft Option Form** persisted in `localStorage` (`core_local_shortlist_v1`, with in-memory fallback when storage is blocked) so they never hit an account wall while comparing options with parents.
  - **Account-Synced Mode:** Signing in (`POST /auth/login`) or creating an account (`POST /auth/register`) switches to `/saved-lists/` (`GET`, `POST`, `PUT`, `DELETE`).
  - **Auth & Draft Import Rules:** Username (`3–50` chars, letters, digits, `.`, `_`, `-`) and password (`8–128` chars) validated inline before submission. When a signed-in user has local draft choices created before login, ShortlistView offers a calm one-click **"Import into account"** banner (or **"Discard local draft"**) that imports items in priority order, skips duplicates gracefully, and respects the 100-item cap without leaking account items back into `localStorage`.
- **Reordering & Management:**
  - Clear numbered priority (`#1`, `#2`, `#3`...) and 10-digit **DTE Choice Code** (`branch_code`) matching CAP Option Form submission order.
  - **Accessible multi-modal reordering:** Clicking any `#N` badge opens a **Move to Position #N** quick-jump editor; paired with touch-friendly `Move Up` / `Move Down` buttons (disabled during pending reorder mutations to prevent rapid-click races) and `@dnd-kit` drag-and-drop / keyboard reordering, all persisted locally or via `PUT /saved-lists/` with `{ ordered_list: [id, ...] }`.
  - Remove choice (`DELETE /saved-lists/{id}` or local removal) with immediate feedback.
- **Print & Export (Critical CAP Workflow):**
  - **Print Option Form (`@media print`):** Dedicated A4 clean ledger print layout stripping navigation/filters and printing numbered priority (`#`), DTE Choice Code, College Name, and Branch Name.
  - **Download Option Form (CSV):** One-tap CSV download (`Preference Order,Choice Code,College Name,Branch Name`) with spreadsheet formula-injection escaping (`^[=+\-@]`).

---

## 4. Domain Rules & Data Realities

1. **CAP Category Decoding:**
   - The catalog contains 100+ distinct CAP category codes (e.g., `GOPENS`, `LOBCH`, `GNT1H`, `PWDROBCS`, `DEFRSEBC`, `DEFRNT1SS`, `TFWS`, `EWS`, `ORPHAN`, `MI`).
   - Every category selector and badge displays `CODE — Plain English Meaning` (e.g., `LOBCH — Ladies-only, OBC, Home University`).
   - Implemented in [`frontend/src/lib/categoryLabels.ts`](src/lib/categoryLabels.ts) with full unit-test coverage in [`frontend/src/lib/__tests__/categoryLabels.test.ts`](src/lib/__tests__/categoryLabels.test.ts).
2. **Seat Level Decoding:**
   - `SL`: State Level
   - `HU_HU`: Home University Candidate — Home University Seat
   - `HU_OHU`: Home University Candidate — Other than Home University Seat
   - `OHU_HU`: Other than Home University Candidate — Home University Seat
   - `OHU_OHU`: Other than Home University Candidate — Other than Home University Seat
3. **Backend Contract:**
   - `GET /catalog/filters` -> `{ categories, branches, divisions, years, levels, institute_types }` (`Cache-Control: public, max-age=3600`).
   - `GET /recommender/` -> `{ eligible_colleges: [{ college, college_code, branch, branch_code, division, status, min_cutoff, max_cutoff, best_merit_rank, closing_merit_rank }], count }`.
   - `GET /trends/` -> `{ branch_code, count, trends: [{ year, round, level, percentile }] }`.
   - `GET /saved-lists/` -> `{ saved_list: [{ id, college_code, branch_code, college_name, branch_name }] }`.
   - `POST /auth/login` uses `application/x-www-form-urlencoded` (`username`, `password`); `POST /auth/register` uses JSON (`{ username, password }`).
   - `POST /saved-lists/bulk`: Atomically import up to 100 branch codes from guest local draft; returns `{imported, skipped_duplicates, skipped_limit, invalid_codes}`.
   - CORS: Backend `CORE_CORS_ORIGINS` must include the React dev/production origin.

---

## 5. Voice, Copy & Error Translation Rules

### Tone
- **Calm, factual, encouraging, plain Indian English** tailored to Maharashtra engineering admissions.
- Concise labels; zero slang, zero exclamation spam.

### Hard Ban on Technical Jargon
**Never display any of the following words or codes anywhere in user-facing UI, tooltips, or error banners:**
`FastAPI`, `API`, `backend`, `server`, `MySQL`, `database`, `JWT`, `token`, `endpoint`, `ECS`, `AWS`, `SQL`, `JSON`, `401`, `404`, `409`, `422`, `429`, `500`, `503`.

### Error & Status Copy Mapping

| Situation | Forbidden Raw Message | Required User-Facing Copy |
|---|---|---|
| Network failure / backend unreachable | `Could not reach the server` / `Failed to fetch` | *"Couldn't connect right now. Check your internet and try again."* |
| Initial filter load failure | `Unable to load filter options from the backend` | *"Couldn't load college categories and branches right now. Please retry."* |
| Recommender request error (`500` / non-JSON) | `Server returned HTTP 500` / `Internal server error` | *"Couldn't load matching colleges right now. Please try again in a moment."* |
| Trends load failure | `Couldn't load trend: ...` | *"Couldn't load cutoff history for this branch right now."* |
| Trends empty (`count === 0`) | `No rows` | *"Not enough past CAP round data to show a trend for this category."* |
| Invalid login (`401` on `/auth/login`) | `401 Unauthorized` | *"That username or password didn't match. Please check and try again."* |
| Expired session (`401` on authenticated calls) | `JWT expired` / `401` | *"Your session timed out. Sign in again to view and sync your saved Option Form."* |
| Rate limited (`429`) | `429 Too Many Requests` | *"Too many attempts in a short time. Please wait a minute and try again."* |
| Duplicate username (`409` on register) | `409 Conflict` | *"That username is already taken. Try adding a number or choosing another."* |
| Duplicate saved item (`409` on `/saved-lists/`) | `409` / `You already saved this Item` | *"This college and branch is already in your Option Form."* |
| Saved list 100-item limit (`400`) | `HTTP 400` | *"Your Option Form has reached the 100-choice limit. Remove an option to add another."* |
| Stale reorder state (`400` / `404`) | `Invalid Input!` / `Item not found!` | *"Your saved list changed elsewhere. Refreshing your latest Option Form…"* |

---

## 6. Planned Roadmap (Not Yet Implemented)

- **One-Tap Plain-Text Copy Button:** UI button in `ShortlistView` wired to `buildShortlistPlainText` for quick WhatsApp sharing alongside CSV download and A4 print.
