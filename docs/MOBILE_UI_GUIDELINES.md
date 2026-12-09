# Mobile UI guidelines

How CRM screens (staff dashboards, the Client Portal at `/client/`) must behave on phones and tablets, and how to check them. Written
for Task 04 (mobile-first audit) and Task 03 (the notice popup). Related: `ATTENDANCE_MANAGEMENT.md` (the punch dialogs) and
`NOTICE_BOARD.md` (the notice popup's behaviour).

## Widths every screen must handle

| Width | Typical device |
| --- | --- |
| 320 | Small Android, iPhone SE (1st gen) |
| 360 | Most Android phones |
| 375 | iPhone SE / mini |
| 390 | iPhone 12–15 |
| 414 | iPhone Plus / Max (older) |
| 430 | iPhone Pro Max |
| 768 | iPad portrait |
| 1024 | iPad landscape, small laptops |
| 1440 | Desktop |

## Rules

### Layout

* **No sideways scrolling at any width.** The page's `scrollWidth` never exceeds the window. Wide content (tables, code, long IDs)
  scrolls *inside its own box* (`overflow-x-auto`), never the page.
* **Grid and flex children shrink.** A child of a grid or flex row needs `min-w-0` (Tailwind) / `min-width: 0` (CSS). Without it, a date
  input, a long word or a `whitespace-nowrap` label pushes the row wider than the screen. Grid columns use `minmax(0, 1fr)`, not `1fr`.
* **Multi-column layouts collapse.** Two or more columns become one below 860 px (or below `md` / `lg` in Tailwind). Never write a fixed
  `gridTemplateColumns` inline style without a media query. Put it in a class.
* **Long text wraps.** E-mail addresses, references and URLs use `break-all` / `overflow-wrap: anywhere`. Truncate (`truncate`) only
  where the full value is available elsewhere (a tooltip, a detail view).
* **Dates and status labels** may use `whitespace-nowrap`, but their row must be allowed to wrap (`flex-wrap`).
* **Side gutters:** 16 px on phones (`px-4`), more from `sm` up.

### Dialogs, sheets and popups

* **Phones get a bottom sheet, tablets and desktops a centred dialog.** Use `src/components/common/BottomSheet.tsx` for new dialogs.
* **Compact by default.** An ordinary notice or confirmation takes at most about 55% of the screen height on a phone. Longer content
  scrolls inside the sheet. A "View full notice" style control opens it to nearly the full height (about 92%).
* **The primary button is always on screen** (above the home indicator: `pb-[env(safe-area-inset-bottom)]`).
* **One dialog at a time.** A popup that opens by itself (the company notice) waits while another modal dialog is open, and appears when that
  one closes.
* **Keyboard and focus:**
  * Focus moves into the dialog, to its main button.
  * Tab and Shift+Tab stay inside it.
  * Escape closes it only if it can be dismissed. An Urgent notice and a required acknowledgement cannot be.
  * Focus returns to whatever opened it.
  * The page behind does not scroll (`lockScroll`).
* **Labels:** every dialog has `role="dialog"` (or `alertdialog`), `aria-modal="true"`, and `aria-labelledby` pointing at its title.

### Touch

* Touch targets are at least 40 × 40 px on phones (`h-10` buttons, `h-9 w-9` icon buttons). They may shrink from `sm` up.
* Do not rely on hover for anything essential.

### Visual style (enterprise)

* Solid colours: no gradients, no glass (`backdrop-blur`), no decorative animation.
* Moderate rounding: `rounded-lg` / `rounded-xl` for cards and dialogs, `rounded-t-xl` for a bottom sheet. Avoid `rounded-3xl` and larger.
* Quiet status markers: a dot plus a word (as the notice priority), not large coloured banners.
* Sentence case for labels and headings, no all-caps for content that screen readers read (a category name, a title).

## How to check a screen

### Automated: the mobile audit

`scripts/mobile-audit/` re-uses the browser tests (`supabase/tests/ui_*.test.mjs`, real React screens with stand-in data). Each page a test
opens is measured at all 9 widths just before it closes, and the element that makes the page scroll sideways is reported. Where a test
shows a dashboard with a side menu, every menu item is also opened and measured.

```bash
npm run build                                          # the tests read the built stylesheet
node scripts/mobile-audit/run.mjs                      # every browser test (slow: about 25 minutes)
node scripts/mobile-audit/run.mjs ui_client_journey    # one or more by name
```

It prints each overflow source with the widths where it happens, and exits 1 if there is any. It never changes a test's result.

### By hand

Chrome DevTools → device toolbar. Check 320, 390 and 768 in portrait, with the longest realistic data (a long name, a long e-mail
address, 10+ table rows), and with the on-screen keyboard open for forms.

## Task 04 audit results (2026-11-24)

The audit ran over all 49 browser tests, the Client Portal's 11 screens (every side-menu item), and the staff dashboards' side menus.

| Screen | Width(s) | Cause | Fix |
| --- | --- | --- | --- |
| Client Portal → Client Manual (`src/client/Docs.tsx`) | 320–430 | Inline two-column grid `minmax(240px, 300px) 1fr` that never collapsed; 32 px padding; search box `min-width: 260px` | Classes `cd-manual-*` in `client.css`: one column below 860 px, 16 px padding and a full-width search on phones, tables scroll inside the article. The banner gradient became a solid colour. |
| HR → Employee issues / Meeting requests, date filters (`EmployeeIssuesManagement.tsx`, `MeetingRequestsManagement.tsx`) | 320 | A date input cannot shrink below its built-in width inside a flex label | `min-w-0` on the label and the input |
| Staff added confirmation (`StaffManagementPanel.tsx`) | 320–360 | Long login e-mail in a monospace span | `break-all` |
| Crocodial activity → Open follow-ups (`CrocodialActivity.tsx`) | 320 | Name and an unbreakable date on one row; card not allowed to shrink in its grid | `min-w-0` on the card, the row wraps |
| Company notice popup (`NoticePopupViewer.tsx`) | all phones | A centred modal up to the full screen height | Redesigned as a compact bottom sheet (Task 03) |

Every other measured screen had no sideways scrolling at any of the 9 widths.

### Not covered by the automated audit (to check by hand)

* **Candidate Portal:** no longer part of this repository. `/candidate` and `/careers` redirect to the CRM home (`src/main.tsx`), and the
  careers site is served separately. Audit it in its own repository.
* **Screens without a browser test:** most of the older department panels (the `Sidebar.tsx` side menu: WABA Store, WhatsBox, AIQR and
  others) and the finance screens. Check them by hand at 320 / 390 / 768 until a browser test exists.
* **Visual style debt:** about 112 gradients, 83 glass (`backdrop-blur`) effects and 198 `rounded-3xl` uses remain. They are mostly in
  `src/components/departments/*`. Changing them all in one pull request would conflict with every open branch, so they are cleaned up
  area by area, each in its own small pull request (see `RELEASE_PLAN.md`).

## Visual identity: navy navigation, electric-blue primary (2026-12)

The whole CRM takes its colours, radii and shadows from `tailwind.config.js`, so the identity is set there and every dashboard follows
without page-by-page edits. Pages keep using the normal classes (`slate-*`, `blue-*`, `emerald-*`, `amber-*`, `rose-*`).

The colour values of each token are now set per theme: see *Light and Dark Mode* below.

| Token | Use |
| --- | --- |
| `slate-*` | Page, borders, text |
| `blue-*` / `indigo-*` | The brand colour: primary actions, links, active tints |
| `navy-*` | The navigation panel, avatars |
| `cyan-*` | The light accent: small highlights |
| `emerald-*` / `amber-*` / `rose-*` / `sky-*` | Status: success, warning, error, Cold leads (tint + ink) |

* **Navigation.** Every sidebar uses `navStyles` from `src/components/layout/shell.tsx`: the shell's own menu, the department sidebar
  (`layout/Sidebar.tsx`), the Team Member menu and the Sales leads sub-menu. The active row has a tint and an accent marker on its left
  edge. Something new rendered inside a sidebar must use `navStyles`, not the page classes.
* **Brand.** `BrandMark` (the Amuwa mark on a white tile) is used wherever the logo is small: the sidebar brand block and the department
  top bar. The full logo (`AmuwaLogo`) stays for the places it is large.
* **Global defaults** (`src/index.css`, the "Enterprise defaults" block): checkboxes, radios and sliders in the primary colour, light
  native date pickers, a placeholder colour, short colour transitions on controls, aligned figures in tables and a quiet hover on table
  rows. Each rule is inside `:where()`, so it has no specificity: a class a page sets always wins.
* **Sign-in.** The sign-in form, centred under the Amuwa logo on every screen size (the side panel was removed with the colour themes).
* Still solid colours only (see *Visual style* above): no gradients and no glass on the new pieces.

## Light and Dark Mode (2026-12)

Every staff screen has a **Light Mode** and a **Dark Mode**; *Colour themes* below adds more themes of each kind and the picker. The
table shows Cream & Orange and Premium Blue. The sun / moon button in the top bar (`ThemeToggle` in
`src/components/layout/shell.tsx`, also in the department `Header.tsx`) switches the whole CRM at once with one smooth crossfade of the whole
screen (a View Transition, 0.42 s: the browser fades a picture of the old theme into the new one, so long pages and phones switch as
smoothly as short ones; the elements' own colour transitions are paused meanwhile). It is instant when the device asks for reduced motion
or in a browser without View Transitions. The client portal (`/client`), public booking and set-password pages keep their own look.

| | Light Mode | Dark Mode |
| --- | --- | --- |
| Page | pale cream yellow `#FFFBDC` | deep navy `#0B1220` |
| Cards and panels | white `#FFFFFF` | `#16243A` |
| Sidebar | light warm cream `#FFF9E8`, charcoal text | dark navy blue `#101B30` |
| Primary buttons | pumpkin `#FF8237` (hover `#FF5900`) | royal blue `#2563EB` |
| Active navigation | light orange `#FFE2CC`, fresh orange `#FF5900` marker | a light tint, soft blue `#60A5FA` marker |
| Highlights, selected | pale peach `#FFD3A5`, light orange `#FFE2CC` | `#1E3A5F`, soft blue `#60A5FA` |
| Borders | light warm grey `#F0E9DF` | `#243652` |
| Text | charcoal `#242424`, secondary `#777777` | off-white `#EDF2F9`, secondary `#94A3BD` |

**How it works.**

* `tailwind.config.js` turns every colour class into a CSS variable with a light value (`:root`) and a dark value
  (`html[data-theme="dark"]`), so pages use the normal classes and need no `dark:` classes. The class names keep their old meaning:
  `blue-*` is the brand colour (orange in Light Mode), `navy-*` the navigation, `cyan-*` the light accent.
* `bg-white` becomes the dark card in Dark Mode; `text-white` stays white. Coloured text (`text-*-500/600/700`) reads an "ink" variable:
  a deeper orange in Light Mode so it is readable on white, a light shade in Dark Mode so it is readable on the cards.
* A solid fill (`bg-blue-600`, `bg-slate-900`, a coloured banner) keeps its colour and the light text inside it in Dark Mode.
* The sidebar (`.app-nav`) uses classes made for a dark panel; in the themes with a light sidebar (`html.nav-light`) `src/index.css`
  gives them the theme's `--nav-*` colours: dark text, a tinted active row and light lines.
* `theme-light` on a block always shows Light Mode (the invoice and quotation previews). Printing always uses Light Mode.
* Cold leads use `sky-*` (a real blue), so they stay apart from the orange brand colour and the amber of Mediocre.

**Remembering the choice.** `src/lib/theme.ts` keeps it in the browser per signed-in person (`amuwa.theme.<user id>`), so one person's
choice never changes another's on a shared computer, plus the last choice made on that computer (`amuwa_theme_mode`) for the sign-in
screen and the first paint. Nothing is stored on the server. `src/main.tsx` applies it before the first render, so there is no flash.

**For new screens.** Use the normal token classes (`bg-white`, `slate-*`, `blue-*`, status colours) and check both modes. Avoid
hard-coded hex colours (`text-[#...]`, inline `style` colours): they do not follow the theme. When a colour must be set in code (an SVG
chart), use `rgb(var(--c-blue-600))` or `currentColor` with a text class.

## Colour themes (2026-12)

There are nine colour themes, five light and four dark. Each is one entry in `THEMES` in `tailwind.config.js` (its neutrals, brand
colour, sidebar and accent, plus for a dark theme its page, card and solid-fill colours) and one entry in `THEMES` in `src/lib/theme.ts`
(its name, swatch and phone bar colour, and whether its sidebar is light).

| Light themes | Dark themes |
| --- | --- |
| **Royal Purple** (default): lavender page `#F7F5FC`, light lilac sidebar, violet `#7C3AED` buttons | **Midnight Green** (default): page `#0B120E`, jungle sidebar `#0E1A12`, emerald `#2F8F55` buttons, mint highlights |
| **Cream & Orange**: pale cream yellow page, light cream sidebar, pumpkin `#FF8237` buttons | **Premium Blue**: deep navy page `#0B1220`, royal blue `#2563EB` buttons |
| **Classic Navy**: cool grey page, deep navy sidebar `#0B1836`, electric blue `#2556F0` buttons | **Charcoal Orange**: charcoal page `#111111`, pumpkin buttons |
| **Forest Green**: sage page, bottle green sidebar `#15291F`, emerald `#3C7A4E` buttons | **Deep Plum**: plum page `#120E1A`, violet `#7C3AED` buttons |
| **Blush Pink**: light baby pink page `#FFF1F5`, near-white blush sidebar `#FFF9FB`, baby pink active entry `#FCD1DE`, light pink buttons and selected chips `#FCC1D5` with dark rose text (`onFill` in `tailwind.config.js`: light pink is too light for white text), rose links `#B84A70` | |

* **Choosing.** The palette button in the top bar (`ThemePicker` in `src/components/layout/shell.tsx`) lists every theme with a swatch.
  The sun / moon button (`ThemeToggle`) goes to the person's dark theme and back to their light theme: the last ones they picked, else
  Midnight Green and Royal Purple. On a phone the top bar has no room for both, so only the palette button shows.
* **Remembering.** Per signed-in person in the browser: `amuwa.theme.<user id>` (the theme) and `amuwa.theme.<user id>.light` /
  `.dark` (where the switch goes), plus the same keys without the id (`amuwa_theme_mode`) for the sign-in screen and the first paint.
  With nothing remembered the CRM opens in Royal Purple. Printing and the invoice / quotation previews use Royal Purple too.
* **On the page.** `html[data-theme]` names the theme, `html.dark` marks a dark theme (and the `dark:` classes), `html.nav-light` a
  light theme with a light sidebar. `:root` keeps the Cream & Orange values for pages outside the theme switch.
* **Adding a theme.** Add it to both `THEMES` lists, check every dashboard in it (light: text readable on white; dark: no white
  surfaces), and keep the status colours (green, amber, red, sky for Cold leads) readable.

## Phone tab bar and workspace tabs (December 2026)

Staff dashboards are moving to one menu model (`src/components/layout/roleNav.ts`, design
`docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md`). A dashboard that adopts it gets:

* **A five-tab bar** at the bottom of the screen below 1024 px: pass `mobileTabs` (exactly five: id, label, icon, active, optional badge) to
  `DashboardShell`. The shell draws `MobileTabBar` (icon and short label, 44 px targets, `env(safe-area-inset-bottom)`), leaves room
  under the last row of every page, and hides the bar while the on-screen keyboard is open (`useKeyboardOpen`, the chat's rule) or any
  element with `aria-modal="true"` is open, so a form's or a dialog's buttons are never covered. Full-height pages (the chat) measure the
  bar themselves. The bar sets `--tabbar-h` on the page; other fixed things at the bottom (the test-site banner) sit above it.
* **Tabs inside a workspace**: `WorkspaceTabs` (role `tablist`, arrow keys, scrolls inside itself on a phone, never the page). Each tab is
  a page with its own address (`/…/demos/scheduled`), so Back, links and notifications open the right tab.
* The hamburger drawer stays and shows the whole menu.

Checked by `supabase/tests/ui_mobile_tab_bar.test.mjs` (360, 320 and 1280 px; keyboard; dialog; last row) and, per dashboard, its own
navigation test (`ui_ba_navigation.test.mjs`).

The AI Studio Team Member and Team Lead dashboards (Phase 1b) use this bar: Home, Tasks, Projects (a Team Lead) or Raise an Issue (a Team
Member), Reports and Chat. Checked by `supabase/tests/ui_ai_studio_home.test.mjs` at 390 and 320 px.
