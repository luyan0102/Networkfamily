# NetworkFamily Design System

## 1. Atmosphere & Identity

NetworkFamily is a dense, dark technical command center. It should feel exact and operational rather than promotional: layered navy surfaces, compact readable controls, mint primary actions, and restrained purple source/reference cues. The existing signature is the thin mint-to-purple edge over a softly layered panel. Connection planning and implementation extend this language inside the existing project workspace; they do not create a new landing page or visual theme.

## 2. Color

### Palette

| Role | Existing token | Value | Usage |
|---|---|---|---|
| Page background | `--bg` | `#070a10` | App canvas |
| Secondary background | `--bg-2` | `#090d16` | Table headers, inset areas |
| Panel | `--panel` | `rgba(14, 19, 29, 0.88)` | Primary panels |
| Solid panel | `--panel-solid` | `#0d121b` | Dialogs and elevated panels |
| Secondary panel | `--panel-2` | `#111826` | Nested cards and hover surfaces |
| Default border | `--line` | `rgba(174, 197, 230, 0.13)` | Structural outlines |
| Strong border | `--line-strong` | `rgba(190, 210, 245, 0.25)` | Focus-adjacent and dashed boundaries |
| Primary text | `--text` | `#eef3fb` | Headings and values |
| Secondary text | `--text-2` | `#c9d4e6` | Body and controls |
| Muted text | `--muted` | `#8a99b2` | Labels and descriptions |
| Subtle metadata | `--muted-2` | `#8391aa` | Dates and secondary metadata |
| Primary accent | `--mint`, `--green` | `#54f0b8` | Primary actions, focus, selected state |
| Mint tint | `--green-dim` | `rgba(84, 240, 184, 0.12)` | Soft selected and success surfaces |
| Reference accent | `--purple`, `--blue` | `#a77bff` | Reference identity and derived views |
| Reference tint | `--blue-dim` | `rgba(167, 123, 255, 0.12)` | Reference surfaces |
| Information | `--cyan` | `#5ad7ff` | Informational data |
| Warning | `--amber` | `#ffc46b` | Draft and incomplete state |
| Warning tint | `--amber-dim` | `rgba(255, 196, 107, 0.12)` | Draft surfaces |
| Error | `--rose` | `#ff7f94` | Server, validation, and lock errors |
| Error tint | `--rose-dim`, `--nf-error-bg` | `rgba(255, 127, 148, 0.12/0.07)` | Error surfaces |
| Control background | `--nf-control-bg` | `rgba(7, 10, 16, 0.68)` | Inputs and table controls |
| Overlay | `--nf-overlay-bg` | `rgba(3, 7, 13, 0.9)` | Modal and drawer backdrop |

Rules: use these existing variables only. Mint marks current editable intent and keyboard focus. Purple marks references, never success. Amber marks drafts and caution. Rose marks errors and conflicts. No additional raw colors may be added to connection or implementation CSS.

## 3. Typography

### Scale

| Token introduced for the new modules | Size / line height | Weight | Usage |
|---|---|---|---|
| `--pc-font-title` | `20px / 1.4` | 650 | Workspace feature title and dialog title |
| `--pc-font-section` | `14px / 1.5` | 650 | Section and table group headings |
| `--pc-font-body` | `14px / 1.6` | 400 | Main instructions and dialog content |
| `--pc-font-control` | `12px / 1.5` | 400-600 | Inputs, buttons, table cells |
| `--pc-font-label` | `11px / 1.5` | 500-600 | Labels and metadata |
| `--pc-font-overline` | `10px / 1.4` | 600 | Existing technical kicker style |

Font stacks remain `--font` (`SF Pro Display`, platform CJK fallbacks) and `--mono` for IDs, lock versions, numeric paging, and machine data. The new modules do not load fonts or introduce a third stack.

## 4. Spacing & Layout

All new spacing uses a 4px base. Scoped aliases are declared on `.pc-root` and `.pi-root`:

| Token | Value | Usage |
|---|---|---|
| `--pc-space-1` | 4px | Icon/label and tight metadata |
| `--pc-space-2` | 8px | Compact control and table gaps |
| `--pc-space-3` | 12px | Input padding and nested stacks |
| `--pc-space-4` | 16px | Standard panel padding and gaps |
| `--pc-space-5` | 20px | Dialog section separation |
| `--pc-space-6` | 24px | Major panel padding |

The existing app shell owns document scrolling and its maximum width. New panels have `min-width: 0`; form grids use intrinsic `minmax(min(...), 100%)` columns. Tables own clearly labelled horizontal scrolling when their many columns cannot reflow; all primary forms collapse to one readable column below the existing 720px breakpoint. A native dialog owns its vertical overflow at `calc(100dvh - 32px)`. Long IDs and imported errors wrap with `overflow-wrap: anywhere`.

Existing breakpoints remain 640px for compact authentication/project forms, 720px for cloud tool panels, 760px for app-shell changes, and 1080/1100px for dense grids. New feature CSS uses only 720px and pointer capability for larger touch targets.

## 5. Components

### Layered cloud panel
- **Structure**: panel, fine mint-purple top edge, heading, description, actions, content.
- **Variants**: planning, implementation, gate/error.
- **Spacing**: `--pc-space-4` to `--pc-space-6`.
- **States**: default, loading, empty, endpoint error, published/read-only.
- **Accessibility**: real headings and `aria-labelledby`; errors in live regions.
- **Layout**: document stack; no nested vertical scroll owner except dialogs/tables.

### Buttons and action clusters
- **Structure**: existing `.btn`, `.btn-primary`, `.btn-small`, `.btn-ghost` with native `button`.
- **States**: default, hover, pressed (`translateY(1px)`), visible focus, disabled/busy.
- **Accessibility**: action names describe the result, all reachable by Tab; touch controls reach 44px.
- **Motion**: existing 180ms color/border transitions; reduced motion disables transform.

### Labelled field and responsive field grid
- **Structure**: `label` above input/select/textarea, optional help and validation below.
- **Variants**: required, optional, read-only/disabled, cascading NIC and port selectors, free-text unknown port.
- **States**: default, focus, invalid, disabled.
- **Accessibility**: explicit `for`/`id`, required text, instructions linked with `aria-describedby`; no placeholder-only labels.

### Badge and state banner
- **Structure**: compact status label plus optional separate explanatory banner.
- **Variants**: draft/amber, published/mint, reference/purple, conflict/error/rose.
- **States**: neutral, dirty, saving, saved, lock conflict.
- **Accessibility**: text conveys status, never color alone; lock recovery actions are real buttons.

### Data table, filters, and pagination
- **Structure**: labelled filter grid, table with caption/header cells, previous/next controls and current range.
- **Variants**: links, devices, ports, implementation rows, 422 import issues.
- **States**: loading, empty, filtered empty, populated, disabled published plan.
- **Accessibility**: labelled horizontally scrollable wrapper with `tabindex="0"`; edit controls identify target rows; stable IDs in data attributes.
- **Layout**: table wrapper is the scroll owner, page owns vertical flow.

### Native dialog / drawer
- **Structure**: native `dialog`, header, close button, scrollable form body, sticky action footer where useful.
- **Variants**: plan/revision creation, device, port, link, conflict review, implementation edit.
- **States**: open, validation error, saving, server error, closed.
- **Accessibility**: `aria-labelledby`, browser focus containment, Escape close, focus returned to invoker; no positive tabindex.

### Revision and implementation editors
- **Structure**: plan selector, revision selector, lock/status metadata, separate source/reference identities, save/publish/derive actions.
- **Variants**: draft editable, published plan read-only with next-draft action, independent published implementation editing.
- **States**: clean, dirty, saving, conflict with reload/review only, server publish errors.
- **Accessibility**: lock and dirty state announced; destructive recovery is never automatic.

### Import preview and non-mutating review
- **Structure**: file picker, mandatory dry-run action, issue table, apply only after a successful preview, blob download actions.
- **Variants**: plan document and implementation document; separate reference JSON review output.
- **States**: no file, checking, 422 issues, ready, applied, transport/API failure.
- **Accessibility**: precise row/sheet/field errors in a table, summary in `role="alert"`; apply cannot run before preview.

### Current cloud project management
- **Structure**: `nf-cloud-current` is one compact current-project summary. `data-cloud-other-projects` then lists only other selectable non-archived records with an accurate other-project count; the selected current ID never repeats as an ordinary row. A closed `nf-cloud-archived` disclosure and closed `nf-cloud-create-fold` retain their existing records and creation form. `nf-cloud-local-note` identifies the separate browser-local Rack library after the cloud planning/implementation mounts.
- **States**: no current project, active current project, archived current project held read-only, and an unknown/preserved context that keeps its literal status rather than inheriting active styling. `data-cloud-other-empty` gives a compact no-other-records state rather than repeating the current summary. Archived rows are disabled and non-selectable; clear remains an explicit enabled action for a held archived context.
- **Behavior**: selecting another active record promotes it to current and restores the previous current as an other choice; with no current, every real active record remains selectable. Selection uses only existing project events and auth APIs; archive listing, archive selection attempts, and opening the archive disclosure never mutate records. Creation retains `#nfCloudProjectForm`, `#nfCloudProjectError`, `data-cloud-*`, and delegated submit handling exactly once.
- **Accessibility**: native `details`/`summary` support keyboard disclosure without added handlers; selected state and read-only state are textual, and all long names/errors wrap. At the existing 640px compact breakpoint, the projects workspace hides the duplicate header `nf-project-chip` because the adjacent current summary already carries the complete project identity; auth, other workspaces, and explicit project events are unchanged. No repeated full-page current-project card or static phase-card empty state.

### T3-owned live connection source workflow
- **Structure**: `pc-steps` communicates the actual source → draft → editor workflow inside the connection mount. `pc-source-card` and `pc-source-picker` expose live source choices and prefill state. The `设备预填与合并` heading, explicit merge/workbook actions, real device table, and source facts precede `pc-source-warnings`. `pc-merge-summary` is the single authoritative added/existing/conflicts and manual-save result.
- **Warnings**: `pc-source-warnings` is a native `details` element, closed by default. Its summary reports total warning rows and `(code, message)` group count; `pc-source-warning-groups` shows per-group count and `data-pc-warning-path` retains every original path. Empty warnings retain their explicit no-warnings message; no backend code, message, path, exclusion, or incomplete device fact is discarded.
- **States**: unset, detected, selected, prefilled, partially valid, and real error states only. The closed/open warning disclosure is progressive detail, not suppression. While a merge summary exists, only the duplicate global `.pc-notice` merge result is hidden; server errors and lock-conflict regions remain visible. Never use a static success chip or infer progress from the existence of markup.
- **Layout**: cluster/stepper scrolls or wraps only inside its labelled component where necessary; primary content reflows with the existing 720px cloud-tool breakpoint. Below 720px the source-device caption uses sticky inline-start positioning and a viewport-bounded token-based width so it wraps readably while the existing table wrapper alone owns horizontal table scrolling. All colors, type, and spacing use the existing tokens above.
- **Accessibility**: source choices are real form controls with labels and explicit state text. Native warning summary/details supports keyboard disclosure; expanded paths and messages wrap without color-only meaning. Preview does not imply physical execution.
- **Source-mode segmented choice**: `#pcAssetSourceKind` is the existing `.segmented` primitive as a labelled `role="group"` with exactly three native buttons: `资产注册表`, `资产文档`, and `Rack落位版本`. Each button carries its real source kind in `data-pc-source-kind` / `data-pc-source-kind-value`, a native `value`, and current `aria-pressed`; loading disables all three and sets `aria-busy`. A hidden select is only an event bridge into the unchanged `actions.change(target)` contract, not a second visible choice. QA and users activate `#pcAssetSourceKind [data-pc-source-kind="…"]`; no direct state injection or `select_option` remains.
- **Asset-document binding truth**: on every render, the preview badge and `data-pc-step="rack"` workflow compare the current revision's `reference_asset_file_id` with this preview's `source.asset_file_id`. The same DB-backed identity renders `已关联资产文档` for a draft and bound/read-only text for a published revision; a different current ID renders preview-only/mismatched text with both identities. A differing local `bindingSelection` is selected/pending, never committed. Files, filenames, and 64-hex SHA metadata alone never imply association; unbound and no-revision previews remain explicit.

## 6. Motion & Interaction

| Type | Duration | Easing | Usage |
|---|---|---|---|
| Micro | 180ms | ease | Existing button, input, and row state changes |
| Dialog | No custom entry animation | Native | Avoid focus and content instability |

Only color, border, opacity, and the existing 1px press/hover transforms may change. Motion signals direct interaction only. No loading shimmer, decorative pulse, autonomous animation, or scroll-driven effect is introduced. `prefers-reduced-motion: reduce` disables all new transitions and transforms.

## 7. Depth & Surface

Strategy: **mixed**, matching the existing app. Use `1px solid var(--line)` borders with tonal nesting and the existing `--shadow` for elevated dialogs/panels. New panels inherit radial mint/purple layers through existing tokens, not new gradients or colors. Main content avoids elevated cards for every row; structural separators and tables carry dense data. Native dialogs use `--panel-solid`, `--line-strong`, and `--shadow`.

## 8. Accessibility Constraints & Accepted Debt

### Constraints

Target WCAG 2.2 AA: visible mint focus, explicit labels, complete keyboard workflows, semantic tables/buttons/forms, status text in addition to color, native dialog focus management, reduced-motion behavior, and reflow of primary forms at 375px. Read-only published plans use disabled editing controls with a separate enabled next-draft action. All API failures remain visible and actionable. Endpoint availability is never inferred from a static/offline fallback.

### Accepted Debt

| Item | Location | Why accepted | Owner / Exit |
|---|---|---|---|
| Dense 10-12px overline, label, table and control typography is smaller than the new 14px body scale | Existing cloud modules and the new dense tables | Matches the existing operational interface and user requirement to avoid redesign; values are explicitly accepted rather than silently inconsistent | Revisit in a separately approved accessibility/density pass; do not reduce these extracted values further |
| Deployed connection and implementation routes still depend on runtime auth, API discovery, and proxy configuration | Runtime API integration | Backend routes are deployed, but the reference-known path-prefixed proxy/UI error can still make a request unavailable in a particular deployment | Preserve and surface the real HTTP/path error; never convert it to a success chip or fabricate a local authority |
| Source preview is deterministic, not physical cabling automation | `pc-merge-summary` and T3 source workflow | A preview can compare and prefill planned data, but cannot claim cables were installed, verified, or physically connected | Apply remains explicit; implementation evidence comes from the existing backend workflow |
| At <=760px, transient toasts and the shown back-to-top control move to document flow at the document end instead of overlaying content | Direct-body `#toast`, `#nfToast`, and `.to-top` only | Preventing fixed mobile obstruction takes priority; a toast triggered far above the document end may be less noticeable. Actual `.show` success/error content remains rendered, origin/component errors remain inline, timers are unchanged, and back-to-top click/`hidden` behavior is preserved | Revisit only through an approved non-obscuring mobile notification design; do not restore fixed blockers or hide error content |

## 10. Task-first workbench

The workbench is a task launcher, not a second dashboard. It must answer three questions before exposing a dense project editor: **Where do I start a project? How do I bring in an existing BOM? Where is my current project?**

### Layout and information hierarchy

- A compact project header identifies the selected project and current stage; project selection is the only always-visible selector.
- Three primary start actions are content-first cards, not nav links: **新建项目**, **导入 BOM**, **打开已有项目**. They use direct verbs and one-line outcomes; advanced modes and examples are secondary text actions, never a parallel button row.
- Progress is a four-block stepper (BOM calculation, design planning, delivery, operations) with one result button: **继续下一步**. Each block has a short state, no nested table or long hint. For delivery-free accounts the next step becomes operations, rather than a permission error.
- A quiet text link opens operations independently for accounts with only operations permission. No permissions screen blocks all cards when a project is not selected.
- Uses existing palette tokens: mint only for primary next action and selected progress, purple only for references. Use 4px spacing increments, existing `--line`, `--panel`, and typography tokens. Card surfaces use restrained backgrounds and borders, not heavier shadows or a new branding gradient.
- Buttons remain real native buttons; start actions provide descriptive `data-hw-go`/`data-hw-action` values and keyboard focus. Mobile layout is one column with start action buttons full width; progress remains meaningful through text, not color alone.
- Offline is visible in the project selector, not a warning banner. No non-interactive animations, progress spinners, fake sample metrics, or extra modal dialogs for the default landing action.

### Interaction decisions

- `新建项目` opens the existing two-stage wizard and preserves its inputs and result review.
- `导入 BOM` opens design planning and transfers to the third-party import dialog in the unified source hub; it does not open a second independent upload flow.
- `打开已有项目` expands a compact inline list of cloud projects and browser drafts; choosing a cloud project keeps the user on the workbench and updates progress and stage instead of redirecting to another workspace.
- `继续下一步` opens the first incomplete available stage. Existing workspace selectors remain stable (`data-workspace`, `data-hw-*`) so browser tests and specialist tools remain usable.
