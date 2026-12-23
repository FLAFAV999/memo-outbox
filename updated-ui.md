# Updated UI: `apps/web` visual and UX polish

**Date:** 2026-12-23
**Scope:** presentation only, inside `apps/web/src/` and `apps/web/index.html`.

**Not touched:** `contracts/`, `packages/guard-sdk/`, `apps/relay/`, `scripts/`, and all security and validation logic. Every label, route, Stellar Expert link, demo scenario and existing accessibility attribute is unchanged. No fake stats, mock data, decorative charts or countdown timers were added.

**Status:** not committed. Verified by typecheck, tests and build. It has **not** been looked at in a browser yet; see [Not verified](#not-verified).

---

## 1. Design direction

The direction came from the `ui-ux-pro-max` skill (installed under `.claude/skills/`). I ran its design-system search for *"crypto security pre-flight guard escrow relay dark"* with the dials set to variance 3, motion 2, density 6.

| Recommendation | Used? | Why |
|---|---|---|
| Style: **Minimalism & Swiss** (clean, functional, high contrast, grid-based) | ✅ Kept | Suits a professional security tool |
| Pattern: **Trust & Authority** | ✅ Kept | Fits a guard and escrow product |
| Anti-patterns: no playful design, no unclear fees, no purple/pink gradients, no emoji icons | ✅ Followed | |
| Checklist: `cursor-pointer`, 150–300 ms hover transitions, visible focus, `prefers-reduced-motion`, 375–1440 px breakpoints | ✅ Applied | |
| Palette: gold primary `#F59E0B` with a purple CTA `#8B5CF6` on navy | ❌ Not used | Too loud for a calm Rabby/Linear look |
| Fonts: Orbitron + JetBrains Mono (cyberpunk). A narrower retry suggested Fira Code + Fira Sans | ❌ Not used | Orbitron reads as sci-fi gaming rather than a security tool |

**What I used instead:**

- **Background:** neutral charcoal (zinc-like) instead of navy.
- **Accent:** emerald only, which is already the brand colour.
- **Status colours:** green = safe or done, amber = needs review, red = blocked, sky = info or live, violet = smart account `C…`.
- **Fonts:** Inter for text and JetBrains Mono for addresses, hashes and stroops. Both load **only if installed on the user's machine**, with system font fallbacks, so the page makes no network font requests and builds work offline.

---

## 2. What changed

### Colours, fonts and base styles: `src/index.css`

- Tailwind's whole `slate` scale is remapped to a cool-neutral charcoal, so every screen moved off the navy tint at once without editing each class. The background is `#0a0a0c` once minified.
- The mid-grey (`slate-500`) is lifted to 61% lightness so small secondary text stays at or above 4.5:1 contrast on the background.
- New font stacks: Inter with system fallbacks for text, JetBrains Mono with system fallbacks for code.
- Long addresses, IDs and hashes wrap (`overflow-wrap: anywhere`) instead of forcing sideways scrolling.
- Anything clickable shows a pointer cursor.
- One visible keyboard focus ring everywhere: a 2px emerald outline.
- `prefers-reduced-motion` turns off animations and transitions.

### Page head: `index.html`

- Added the `theme-color` and `color-scheme` meta tags. No font links were added.

### Shared components: `src/components/ui.tsx`

| Component | Change |
|---|---|
| `Card` | 1px border, flatter surface with the heavy shadow removed, slightly more padding on wider screens. Titles are now `h2`, so headings go in order. |
| `Pill` | Smaller and denser; never wraps; numbers keep a fixed width; the coloured dot is hidden from screen readers. |
| `Button` | Consistent 40px height, colour transitions, a 1px press nudge (no layout shift), clearer disabled state, and room for a spinner next to the text. |
| `Chip` | Screen readers now hear whether it's on or off (`aria-pressed`); hover feedback; 32px minimum height. |
| `inputCls` | 40px tall, a subtle hover border, a soft emerald glow on focus. |
| `CheckRow` | ✓ / ! / ✕ sits in a round badge, plus hidden text ("passed", "warning", "failed") so status isn't shown by colour alone. |
| `ExtLink` | The ↗ arrow is hidden from screen readers, which hear "(opens in a new tab)" instead. |
| `CopyButton` | Reads as "Copy …" to screen readers, and turns green when copied. |
| **New** `Spinner`, `Skeleton`, `EmptyState`, `SectionLabel` | Loading, empty and grouping building blocks. They only animate when the user allows motion. |

### Header and layout: `src/App.tsx`

- The brand is a real `h1` with a new shield-and-check icon.
- The Testnet badge is neutral instead of violet; violet is now used only for smart accounts.
- A "Skip to content" link appears when you tab to it.
- Tabs: the active tab is marked as the current page for screen readers, they scroll sideways on narrow screens, and the underline indicator has a hover state.
- The header wraps cleanly on narrow screens and blurs the page behind it only where the browser supports that.
- The footer has a top border and higher-contrast text.

### Withdraw tab: `src/tabs/WithdrawTab.tsx`

- **Scenario cards:** report whether they're selected (`aria-pressed`), show a selection dot, and have quieter borders.
- **Memo type selector:** now has a "Memo type" label, and each option reports whether it's selected.
- **SEP-29 "checking Horizon…":** shows a spinner.
- **Receipt verdict:** the small pill became a **verdict banner** with a coloured left edge, a ✓ / ! / ✕ icon, the verdict text ("OK to sign" / "Review" / "Blocked"), the route label, the raw route code and the summary. A "Checks" label now heads the check list.
- **Send button:** shows a spinner while submitting. Errors are announced to screen readers (`role="alert"`). The JSON toggle reports whether it's open.
- **Live timeline:**
  - steps are joined by a vertical line that turns green as they complete;
  - the **current step** gets a sky-blue ring that pulses only when motion is allowed, and is marked for screen readers;
  - a hidden status line announces changes to screen readers;
  - "waiting for relayer…" and "pending…" show spinners.
- **M/W matrix:** tidier sub-panels with 1px borders.

### ClearShield tab: `src/tabs/ClearShieldTab.tsx`

- **Asset risk score:** now has a "Risk score" label, and the bar is a proper meter for screen readers (0–100, with the risk level as text). The bar is thinner and animates its width.
- **Address poisoning:** the saved address has a label and a bordered box; the character comparison has a description for screen readers.
- **Spam inbox:**
  - the Inspect button shows a spinner while loading;
  - errors are announced to screen readers (`role="alert"`);
  - "no claimable balances" is now a proper empty state;
  - the safe and quarantine buckets show ✓ and ✕ icons, items have 1px borders, and empty buckets have a dashed placeholder.

### Proofs & Why tab: `src/tabs/ProofsTab.tsx`

- **Lookup:**
  - **empty state** before the first lookup ("No withdrawal loaded yet…");
  - **skeleton rows** while loading;
  - a spinner on Look up;
  - errors appear as an amber alert box;
  - results are announced to screen readers when they arrive.
- **Result rows:** numbers keep a fixed width, and long values shrink to fit instead of overflowing.
- **Evidence table:** uppercase column headers marked as headers for screen readers, a subtle row highlight on hover, and the ↗ arrow hidden from screen readers in favour of "(opens Stellar Expert in a new tab)".
- **Section labels:** the trust-model boxes and the GitHub-issues heading use the same labels as the rest of the app.

---

## 3. Verification

| Check | Result |
|---|---|
| `npm run typecheck` (guard-sdk, relay, web) | ✅ exit 0 |
| `npm test -w @memo-outbox/web` | ✅ **14 / 14** passed (2 files), with no test changes needed |
| `npm run build -w @memo-outbox/web` | ✅ built in 583 ms |
| Tailwind generated the new utilities | ✅ checked in the built CSS: `bg-current/15`, `min-h-dvh`, `motion-safe:animate-spin`, `focus:not-sr-only`, `backdrop-filter`, the remapped `--color-slate-950` and the Inter font stack |
| Secret scan of `apps/web/dist` | ✅ 0 hits |

### Bundle size

Compared with the committed Phase 4 build:

| Asset | Before | After | Change |
|---|---|---|---|
| Main JS (`index-*.js`) | 807,174 B (178.60 KB gzip) | 814,251 B (180.75 KB gzip) | **+7.1 KB** (+2.2 KB gzip) |
| CSS (`index-*.css`) | 29,780 B (6.09 KB gzip) | 38,235 B (7.54 KB gzip) | **+8.5 KB** (+1.5 KB gzip): the remapped colours and new utility classes |
| Lazy stellar-sdk chunk (`esm-*.js`) | 300,502 B | 300,502 B | 0 |

### Changed files

7 files, +329 / −118 lines:

```
apps/web/index.html
apps/web/src/index.css
apps/web/src/components/ui.tsx
apps/web/src/App.tsx
apps/web/src/tabs/WithdrawTab.tsx
apps/web/src/tabs/ClearShieldTab.tsx
apps/web/src/tabs/ProofsTab.tsx
```

---

## 4. Not verified

- **No browser check.** There's no browser in this environment, so the layout hasn't been seen. Open http://localhost:5173 (the running Vite dev server hot-reloads) and check at 375 px, 768 px and 1440 px.
- **Contrast** was reasoned from the colour values, not measured with a tool.
- **Fonts:** Inter and JetBrains Mono only appear if installed locally; otherwise the system fonts are used. That's intentional: no network font loading.

## 5. Notes for committing

- `.claude/` (the installed skills) shows as **untracked**. Leave it out of the commit unless you want the skills in the repo.
- Nothing has been committed or pushed.
- Docs that list web test counts (README, AGENTS.md, SUBMISSION.md, phase4.md) are still accurate at **14**.
