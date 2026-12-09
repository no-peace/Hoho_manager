# HoHo Manager — Full Application Audit

**Audit date:** 2026-12-10  
**Repository:** `no-peace/Hoho_manager`  
**Branch:** `main`  
**Source revision after this audit's fixes:** `e77c8730055530e05f6a4987f92eb28822e3b21e`  
**Audit type:** source review; rendered browser verification is pending.

## Scope and evidence

The review covers the four workspaces and the production boundary:

- `client`: React/Vite Studio, editor, preview, inspector, responsive navigation, Zustand state, import/export, dnd-kit, and Lenis.
- `server`: Express routes, authorization, Discord REST calls, interaction acknowledgement, automation, database repositories, migrations, and Turso HTTP v2.
- `bot`: Sapphire gateway, interaction relay, sticky-message listener, command permissions, and process lifecycle.
- `shared`: shared Discord payload and action contracts.
- Root scripts, deployment configuration, environment validation, and design documentation.

The existing `docs/REPOSITORY_AUDIT_LEDGER.md` records a previous repository-wide pass of 376 source-reviewed files. This refresh checked the current main branch against the V17 findings and re-inspected the current Studio layout and the critical client/API/Discord/automation paths. It does not claim that every file was re-read from scratch in this session.

**Verification limitation:** the connected browser service returned an unavailable response, so no rendered screenshot or live viewport interaction could be inspected. This report separates source-confirmed defects from items requiring browser/runtime verification. No npm commands, tests, typechecks, builds, or GitHub Actions were run.

## Application architecture

```mermaid
flowchart LR
  Client["React + Vite Studio"] -->|"relative /api requests"| API["Express API"]
  Shared["shared contracts"] --- Client
  Shared --- API
  Shared --- Bot["Sapphire gateway worker"]
  API --> DB[("Turso HTTP v2 / local SQLite")]
  API --> Discord["Discord REST API"]
  Bot <-->|"Gateway events"| Discord
  Bot -->|"authenticated relay / automation calls"| API
```

The client owns authoring and preview state. The API is the authorization and execution boundary. The gateway worker receives Discord events and relays supported component/modal interactions to the API. The server owns persistence and outbound Discord operations.

## Studio layout map

```mermaid
flowchart TB
  Header["Studio header"]
  subgraph Desktop["Desktop workspace — 1200px and wider"]
    Editor["Message editor"]
    Splitter["Resizable separator"]
    Preview["Live Discord preview"]
    Inspector["Floating inspector — right overlay"]
    Editor --- Splitter --- Preview
    Inspector -. "overlays preview edge" .-> Preview
  end
  subgraph Mobile["Mobile / tablet workspace"]
    Pane["One mounted pane at a time"]
    Dock["Editor | Preview navigation"]
    Dispatch["Dispatch action"]
    Sheet["Inspector bottom sheet"]
    Pane --- Dock --- Dispatch
    Sheet -. "modal-style overlay" .-> Pane
  end
  Header --> Desktop
  Header --> Mobile
```

The mobile editor and preview remain mounted while pane visibility changes. The desktop editor/preview split is resizable. The inspector is a separate fixed overlay rather than a width-reserving third column.

## Audit health score

| Dimension | Score | Evidence |
|---|---:|---|
| Accessibility | 2/4 | Semantic controls and keyboard support exist, but the mobile inspector still lacks complete modal focus/announcement behavior. |
| Performance | 2/4 | Narrow Zustand selectors, lazy-loaded inspector, bounded maintenance batches, and serialized Turso transaction work are positive; sticky-message caches and active-row loading remain unbounded. |
| Theming | 3/4 | A coherent dark Studio palette and shared token config exist; inspector and feature styles still contain substantial hard-coded values. |
| Responsive design | 2/4 | Separate mobile pane navigation and a 1200px transition exist; the desktop inspector can cover most of the preview at common laptop widths. Rendered 320–1440px QA is still pending. |
| Implementation integrity | 3/4 | Server-side permission checks, mention scrubbing, safe secret comparison, and non-idempotent Discord send retry protection are present; some imported data and sortable identity boundaries still need tightening. |
| **Total** | **12/20** | **Acceptable — address the remaining major interaction and resource-boundary issues before calling the UI finished.** |

The score is source-based and provisional until the rendered checks listed below are completed.

## Executive summary

- **P0:** 0 source-confirmed blockers.
- **P1:** 2 major UI issues remain.
- **P2:** 4 resource, data-boundary, and identity issues remain.
- **Fixed in this pass:** mobile inspector autofocus, split-pane keyboard/drag handling, and unbounded concurrent sticky refresh requests.

## Findings

### P1 — Major

#### 1. Desktop inspector obscures the live preview

- **Location:** `client/src/components/editor/PropertyPanel.tsx:220-224`; `client/src/components/layout/StudioLayout.tsx:307-314`.
- **Category:** Responsive design / layout.
- **Evidence:** the inspector is fixed to the right edge with `width: min(440px, 42vw)`. The editor/preview split still uses the full workspace width at a 50/50 ratio.
- **Impact:** at a 1200px workspace, the preview is approximately 600px wide and the inspector covers 440px of it, leaving about 160px visible. At 1440px, only about 280px remains visible. This makes the preview difficult to inspect while editing.
- **Recommendation:** choose one deliberate topology: dock the inspector as a third column that reserves width, keep it floating but reduce/reposition it responsively, or remove it. Do not change this without confirming the intended inspector behavior.
- **Suggested command:** `/impeccable layout`.

#### 2. Mobile inspector is not fully exposed as a modal interaction

- **Location:** `client/src/components/editor/PropertyPanel.tsx:89-103`, `160-174`, `214-230`.
- **Category:** Accessibility.
- **Evidence:** on narrow screens the inspector is a bottom sheet with a full-screen dismiss backdrop, but the panel is rendered as an ordinary `aside`; it does not establish dialog semantics, modal state, or a contained focus path.
- **Impact:** assistive technology may not announce the sheet as a modal task, and keyboard focus can move behind the visible overlay.
- **Recommendation:** implement a responsive dialog/sheet contract with a labelled dialog, focus entry, focus containment, Escape handling, and focus restoration. Keep desktop inspector semantics non-modal.
- **Suggested command:** `/impeccable harden`.

### P2 — Minor / next repair pass

#### 3. Sticky-message caches and active sticky listing are unbounded

- **Location:** `server/src/services/automationService.ts:12`, `161-170`, `230-255`; `server/src/repositories/automationRepository.ts:145-147`; `bot/src/listeners/stickyMessage.ts:12-18`, `26-43`.
- **Category:** Performance / resource safety.
- **Evidence:** the API keeps every active sticky row in `stickyCache`; `listActiveSticky()` reads every enabled row. The gateway worker copies the returned list into another unbounded `Map`.
- **Impact:** memory use and startup refresh payload size grow with every active sticky channel. This conflicts with the Render Free memory budget and the repository's bounded-cache rule.
- **Recommendation:** design a bounded, paginated or lazy-loaded sticky index before imposing a hard cache cap. A simple cap would silently stop refreshing channels outside the cap, so it is not a safe one-line fix.
- **Suggested command:** `/impeccable optimize` for client impact; backend follow-up should use the Node.js/Turso skills.

#### 4. Sortable identities still have index fallbacks

- **Location:** `client/src/components/layout/StudioLayout.tsx:237-249`; `client/src/components/actions/StepList.tsx:825-846`; `client/src/components/editor/ComponentForms.tsx:320-348`.
- **Category:** Implementation integrity / interaction reliability.
- **Evidence:** sortable IDs and React keys fall back to values such as `message-${idx}`, `step-${index}`, and `option-${index}` when imported records lack IDs. The message store later normalizes some IDs, but the first render still uses index-derived identities.
- **Impact:** reordering or deleting legacy/imported content can change identity when array positions shift, risking drag-state and component-state mismatches.
- **Recommendation:** assign stable IDs at import/load normalization boundaries for messages, flow steps, select options, and gallery items. Remove index-derived identities from sortable items and React keys.
- **Suggested command:** `/impeccable harden`.

#### 5. Imported JSON enters client state through weakly typed boundaries

- **Location:** `client/src/utils/exportImport.ts:68-138`; `client/src/store/messageStore.ts:152`, `1031-1116`.
- **Category:** Implementation integrity / data integrity.
- **Evidence:** `fromQueryData`, `parseImportedJson`, and `messageStore.load` accept `any` and inspect loosely shaped records before mapping them into editor state.
- **Impact:** malformed or unexpected imported documents can create incomplete state or fail later in rendering, rather than being rejected at the import boundary with a useful error.
- **Recommendation:** parse as `unknown`, validate the supported QueryData/backup variants once, normalize IDs and defaults, then pass a trusted domain shape to the store. Preserve all supported message and dispatch fields during round trips.
- **Suggested command:** `/impeccable harden`.

#### 6. Interaction relay has limited acknowledgement headroom under failure

- **Location:** `bot/src/listeners/interactionRelay.ts:45-70`; `server/src/routes/interactions.ts:155-180`.
- **Category:** Reliability / Discord interaction handling.
- **Evidence:** the gateway relay aborts after 2600ms while the API's callback budget is 2500ms. The fallback response is attempted only after the relay fails.
- **Impact:** normal successful API callbacks have a defined budget, but a stalled API/network path can leave only about 400ms before Discord's 3-second initial-response deadline for the worker's fallback. This is a failure-path timing risk, not proof that normal acknowledgements are late.
- **Recommendation:** add a deterministic timeout/failure test and tune the worker/API budgets together so the fallback has a comfortable margin without racing a still-running API callback and sending a duplicate initial response.
- **Suggested command:** `/impeccable harden` is not applicable to the backend; use the Discord.js + Sapphire skill for this repair.

## Fixes committed during this audit

| File | Change |
|---|---|
| `client/src/components/editor/PropertyPanel.tsx` | Prevent automatic field focus below 1200px so opening the mobile inspector does not summon the virtual keyboard. |
| `client/src/components/layout/SplitPane.tsx` | Added Home/End keyboard resizing, prevented arrow-key page scrolling, ignored non-primary pointer buttons, added touch-safe drag behavior, and clears drag state on window blur or document visibility loss. Added an accessible split ratio description. |
| `client/src/components/layout/__tests__/SplitPane.test.tsx` | Added regression coverage for arrow keys, Home/End bounds, non-primary pointer rejection, and interrupted-drag cleanup. |
| `bot/src/listeners/stickyMessage.ts` | Capped simultaneous sticky refreshes at two and capped the per-channel counter at its configured threshold so a burst of messages cannot create unbounded concurrent refresh requests. |

## V17 plan reconciliation

The V17 plan is a candidate checklist, not a current-state patch list. The following findings were rechecked and their original failure modes are no longer present in current source:

- **C-01–C-06:** gateway message intent, production startup process layout, sticky guild resolution/security checks, empty-expiration-batch recovery, Turso pipeline URL normalization, and index-based deletion of legacy select/gallery items.
- **H-02:** `/status` is admin-gated, rate-limited, and defers before the health request.
- **H-06–H-09:** admin-key comparison uses `crypto.timingSafeEqual`; send automation checks staff permission; expiration failures distinguish permanent from retryable errors; recurring schedules use the configured timezone and an anchored next-run time.
- **H-12:** Discord REST retry logic only retries non-429 network/5xx failures for idempotent operations.
- **H-13:** the client validates every message in a multi-message send and checks unauthorized mentions across all payloads.
- **H-23–H-25:** FlowBuilder generates unique custom IDs, preview configuration controls stop event propagation, and tracked-message edit mode is derived from the source Discord payload.

Do not reapply the old V17 patches for these already-addressed issues.

## Positive findings to preserve

- `DESIGN.md` documents a product-specific Discord-inspired dark Studio system and a 1200px workspace transition.
- `UI_THEME_CONFIG` centralizes core surfaces, controls, motion, and semantic colors.
- The mobile Studio keeps editor and preview panes mounted while changing visibility, avoiding state loss on pane switches.
- Lenis behavior is isolated in `client/src/utils/editorSmoothScroll.ts`; preserve it.
- The splitter and sortable lists use dedicated controls and dnd-kit rather than dragging entire content cards.
- The API resolves channel ownership with `getChannelGuildId`, applies staff permissions server-side, scrubs mentions, and uses a timing-safe admin-key comparison.
- Discord REST calls do not automatically retry ambiguous non-idempotent message sends after network or 5xx failures.
- Turso transactions use a serialized AsyncLocalStorage context; maintenance work has explicit batch-size limits.

## Remaining verification

Run these only in the maintainer's local environment, in accordance with the repository instructions:

1. Run the existing typecheck, tests, and production build.
2. Browser-check 1440, 1200, 768, 390, and 320px for login/auth, Studio editor/preview/inspector, dispatch, Docs, and Settings.
3. Exercise splitter dragging with mouse and touch, including pointer cancellation and tab/window switching.
4. Exercise mobile component selection and confirm the virtual keyboard stays closed until the user taps a field.
5. Test interaction relay timeout, API rejection, callback delivery, and fallback behavior under controlled network delays.
6. Load a workspace containing legacy records without IDs and verify reorder/delete behavior after normalization.
7. Load a large sticky-message set and confirm API response size, worker memory, and refresh concurrency remain bounded.

**No environment variables or database migrations were changed by this audit.** The desktop inspector topology remains an owner decision; production deployment status is not confirmed.
