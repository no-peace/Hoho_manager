# HoHo Manager — Full Application Audit & Remediation

**Initial audit:** 2026-12-10  
**Remediation pass:** 2026-12-12  
**Repository:** `no-peace/Hoho_manager`  
**Branch:** `main`  
**Code revision reviewed:** `4329bf7a59b66d4d93f22dddea9a2d62c5c5e32b`  
**Audit type:** source review with regression-test updates; rendered browser verification is pending.

## Scope and evidence

The review covers the four workspaces and production boundaries:

- `client`: React/Vite Studio, editor, preview, inspector, responsive navigation, Zustand state, import/export, dnd-kit, and Lenis.
- `server`: Express routes, authorization, Discord REST calls, interaction acknowledgement, automation, repositories, migrations, and Turso HTTP v2.
- `bot`: Sapphire gateway, interaction relay, sticky-message listener, command permissions, and process lifecycle.
- `shared`: Discord payload and action contracts.
- Root scripts, deployment configuration, environment validation, and design documentation.

The existing `docs/REPOSITORY_AUDIT_LEDGER.md` records a previous repository-wide pass of 376 source-reviewed files. This audit refreshed the V17 findings and re-inspected the current Studio layout and critical client/API/Discord/automation paths. It does not claim that every file in the monorepo was re-read from scratch during this pass.

**Verification limitation:** the connected browser service was unavailable, so I could not capture rendered screenshots or inspect real viewport interactions. Findings and fixes below are source-reviewed, not runtime-verified. No npm/npx commands, tests, typechecks, builds, or GitHub Actions were run.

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
  Bot -->|"authenticated relay + channel-scoped automation lookups"| API
```

The client owns authoring and preview state. The API is the authorization and execution boundary. The gateway worker receives Discord events and relays supported component/modal interactions to the API. The server owns persistence and outbound Discord operations.

## Studio layout map

```mermaid
flowchart TB
  Header["Studio header"]
  subgraph Desktop["Desktop workspace — 1200px and wider"]
    Editor["Message editor"]
    Splitter["Resizable separator"]
    subgraph PreviewWorkspace["Preview workspace"]
      Preview["Live Discord preview"]
      Inspector["Docked component / embed inspector"]
      Preview --- Inspector
    end
    Editor --- Splitter --- PreviewWorkspace
  end
  subgraph Mobile["Mobile / tablet workspace"]
    Pane["Editor or preview — mounted panes"]
    Dock["Editor | Preview navigation"]
    Dispatch["Dispatch action"]
    Sheet["Inspector bottom-sheet dialog"]
    Pane --- Dock --- Dispatch
    Sheet -. "modal overlay with contained focus" .-> Pane
  end
  Header --> Desktop
  Header --> Mobile
```

Desktop uses the existing editor/preview splitter. The inspector now occupies a dedicated column beside the preview instead of covering it. Mobile retains the existing pane navigation and uses a bottom-sheet dialog for inspector tasks.

## Updated audit health score

| Dimension | Score | Evidence |
|---|---:|---|
| Accessibility | 3/4 | Mobile inspector has dialog semantics, focus entry/containment/restoration, Escape handling, and labelled headings. Rendered screen-reader QA remains pending. |
| Performance | 3/4 | Sticky state is loaded per channel with a 1,000-entry LRU, bounded lookup/refresh concurrency, and no startup full-table scan. Browser profiling remains pending. |
| Theming | 3/4 | Existing dark Studio palette and shared theme configuration are preserved; no visual redesign was made. |
| Responsive design | 3/4 | Desktop inspector reserves preview width; mobile sheet and pane navigation remain. Actual 320–1440px browser QA remains pending. |
| Implementation integrity | 4/4 | Import boundaries now validate `unknown`, editor identities normalize before sorting, and interaction fallback avoids ambiguous duplicate callback POSTs. Runtime validation remains pending. |
| **Total** | **16/20** | **Source-reviewed improvement; not a runtime certification.** |

The score is provisional until the verification checklist below is completed on the maintainer's machine.

## Executive summary

- **P0:** 0 source-confirmed blockers.
- **P1:** 0 outstanding source-confirmed findings from the previous audit.
- **P2:** 0 outstanding source-confirmed findings from the previous audit.
- **Remaining:** browser verification, local typecheck/tests/build, and a production smoke test after the server and bot deploy together.

## Findings and remediation

### 1. Desktop inspector obscured the live preview — fixed

- **Files:** `client/src/components/editor/PropertyPanel.tsx`, `client/src/components/layout/StudioLayout.tsx`.
- **Root cause:** the inspector was fixed to the viewport's right edge while the editor/preview splitter used the full workspace width.
- **Change:** moved the inspector into the preview workspace as a docked sibling. At desktop widths it reserves a 280–360px column, so it no longer overlays the Discord preview. The mobile sheet remains an overlay.
- **Design constraint:** preserved the established Studio dark theme, typography, palette, and editor/preview structure.

### 2. Mobile inspector lacked modal semantics and focus management — fixed

- **File:** `client/src/components/editor/PropertyPanel.tsx`.
- **Change:** introduced a shared inspector surface with a labelled `dialog` role and `aria-modal` on mobile; focus moves to the inspector heading, Tab/Shift+Tab remain inside the sheet, Escape closes it, and focus returns to the previously focused element when the sheet closes. Desktop remains a non-modal labelled region.
- **Keyboard behavior:** automatic field focus remains desktop-only, so selecting a component on a phone does not summon the virtual keyboard.

### 3. Sticky-message caches and active sticky listing were unbounded — fixed

- **Files:** `server/src/services/automationService.ts`, `server/src/repositories/automationRepository.ts`, `server/src/routes/automation.ts`, `bot/src/listeners/stickyMessage.ts`, `bot/src/listeners/ready.ts`.
- **Root cause:** the API materialized all active sticky rows at startup and the bot retained all rows in an unbounded map.
- **Change:** removed the full-table sticky listing and API-side sticky cache. The bot now looks up a channel only when a message arrives in that channel, using the authenticated `GET /api/automation/sticky/:channelId` endpoint.
- **Resource bounds:** bot cache maximum 1,000 entries with a 60-second TTL; failed lookups use a 10-second negative TTL; no more than 4 lookups and 2 sticky refreshes run concurrently. The API selects only the three required summary columns instead of loading stored payload JSON. Cache eviction does not silently disable a channel: an evicted channel is looked up again on its next message.
- **Polling:** removed the startup and 60-second full-cache refresh from the Ready listener. No migration or new background loop was added.

### 4. Sortable identities used array-index fallbacks — fixed

- **Files:** `client/src/store/messageStore.ts`, `client/src/store/actionStore.ts`, `client/src/components/layout/StudioLayout.tsx`, `client/src/components/actions/StepList.tsx`, `client/src/components/editor/ComponentForms.tsx`.
- **Change:** stable IDs are normalized for messages, poll answers, embeds, embed fields, component trees/accessories, select options, and gallery items. Normalization runs for imported data and persisted legacy state. Action steps and nested branches receive IDs when assigned to the action store.
- **Sortable UI:** removed message-, step-, and option-index fallback IDs. The UI now relies on the normalized domain IDs.

### 5. Imported JSON entered client state through weakly typed boundaries — fixed

- **Files:** `client/src/utils/exportImport.ts`, `client/src/store/messageStore.ts`, `client/src/components/layout/BackupsModal.tsx`, `client/src/components/layout/StudioLayout.tsx`.
- **Change:** JSON parsing and store loading now accept `unknown`, validate root documents, message collections, component types, select options, gallery media, embed fields, and poll structure, then normalize IDs and defaults.
- **Data preservation:** the original message object is retained while editor-only IDs and defaults are added, preserving supported fields such as allowed mentions, poll data, message references, link mode, and dispatch metadata.
- **Failure behavior:** unrelated or malformed JSON is rejected with a specific error instead of silently replacing the workspace with a blank message. The store validates before clearing attached files. The Discord import response is typed as `unknown` until it reaches the same validation boundary.

### 6. Interaction relay acknowledgement and fallback behavior — fixed at source level

- **Files:** `bot/src/listeners/interactionRelay.ts`, `server/src/routes/interactions.ts`.
- **Budgets:** server callback work is limited to 2,200ms with a 150ms callback request timeout; the gateway relay waits up to 2,500ms, leaving time before Discord's 3-second initial-response deadline.
- **Duplicate prevention:** the worker sends a fallback only when the API explicitly confirms callback delivery was not attempted, or the connection is known to have failed before reaching the API. Unknown network outcomes and callback REST failures suppress the fallback to avoid a second non-idempotent initial-response POST.
- **Fallback delivery:** one direct Discord API request with a 350ms timeout; native fetch does not automatically retry it.
- **Important trade-off:** if the API outcome is genuinely unknown, the worker deliberately does not risk a duplicate callback. That path still needs controlled network-delay testing.

## Additional fixes retained from the first audit pass

| File | Change |
|---|---|
| `client/src/components/layout/SplitPane.tsx` | Home/End keyboard resizing, arrow-key scroll prevention, non-primary pointer rejection, touch-safe drag behavior, and cleanup on blur/visibility loss. |
| `client/src/components/layout/__tests__/SplitPane.test.tsx` | Regression coverage for keyboard bounds and interrupted dragging. |
| `client/src/components/editor/PropertyPanel.tsx` | Mobile inspector does not autofocus a text field. |
| `server/tests/automationService.test.ts` | Removed the full sticky-list mock, updated channel lookup behavior, and added a channel-scoped lookup test. |
| `client/src/store/__tests__/exportImport.test.ts` | Added tests for malformed imports, empty-backup fallback, select/gallery IDs, legacy persisted IDs, and action-step IDs. |

## V17 plan reconciliation

The V17 plan is a candidate checklist, not a current-state patch list. The following findings were rechecked and their original failure modes are already addressed in current source:

- **C-01–C-06:** gateway message intent, production startup process layout, sticky guild resolution/security checks, empty-expiration-batch recovery, Turso pipeline URL normalization, and index-based deletion of legacy select/gallery items.
- **H-02:** `/status` is admin-gated, rate-limited, and defers before the health request.
- **H-06–H-09:** admin-key comparison uses `crypto.timingSafeEqual`; send automation checks staff permission; expiration failures distinguish permanent from retryable errors; recurring schedules use the configured timezone and an anchored next-run time.
- **H-12:** Discord REST retry logic only retries non-429 network/5xx failures for idempotent operations.
- **H-13:** the client validates every message in a multi-message send and checks unauthorized mentions across all payloads.
- **H-23–H-25:** FlowBuilder generates unique custom IDs, preview configuration controls stop event propagation, and tracked-message edit mode is derived from the source Discord payload.

Do not reapply old V17 patches for these already-addressed issues.

## Positive findings to preserve

- `DESIGN.md` documents the product-specific Discord-inspired dark Studio system and 1200px workspace transition.
- `UI_THEME_CONFIG` centralizes core surfaces, controls, motion, and semantic colors.
- Mobile Studio editor and preview panes remain mounted while pane visibility changes.
- Lenis behavior remains isolated in `client/src/utils/editorSmoothScroll.ts`; it was not changed.
- dnd-kit still uses dedicated sortable controls and stable domain IDs.
- The API resolves channel ownership with `getChannelGuildId`, applies staff permissions server-side, scrubs mentions, and uses a timing-safe admin-key comparison.
- Stored scheduled/sticky Discord payloads are revalidated at the service boundary before use; malformed persisted JSON no longer silently becomes an empty message.
- Discord message sends are not automatically retried after ambiguous network or 5xx outcomes.
- Turso transactions use serialized AsyncLocalStorage context; maintenance work has explicit batch-size limits.

## Required local verification

Run these in the maintainer's local environment. They were not run during this work because the repository instructions prohibit the assistant from running them:

1. `npm run typecheck`
2. `npm test`
3. `npm run build`
4. Browser-check 1440, 1200, 768, 390, and 320px for login/auth, Studio editor/preview/inspector, dispatch, Docs, and Settings.
5. Confirm the inspector remains docked without obscuring the preview at 1200px and wider; verify mobile dialog focus, Escape, close-button, backdrop, and focus restoration.
6. Exercise splitter mouse/touch resizing, pointer cancellation, blur, and tab switching.
7. Import valid QueryData and Discohook backups; reject malformed JSON; verify all supported fields round-trip and legacy IDs remain stable through reorder/delete.
8. Test sticky refresh on multiple channels, cache eviction, lookup failures, and refresh concurrency. Confirm the new per-channel endpoint is served by the API.
9. Test interaction relay success, pre-callback API rejection, callback REST failure, connection refusal, timeout, and unknown network outcome under controlled delays.

**Deployment note:** the bot now uses `GET /api/automation/sticky/:channelId` instead of the old `/api/automation/sticky/active` endpoint. Deploy the updated server and bot from the same commit/release. No environment variables or database migrations were added or changed.

**No production deployment is claimed.** The repository changes are committed to `main`; local validation and browser verification remain with the maintainer.
