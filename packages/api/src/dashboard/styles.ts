const LIGHT = `
  color-scheme: light;
  --bg: #ecedeb; --sheet: #fafaf9; --sunken: #e2e4e1; --line: #d2d5d1; --strong: #9ba19c; --edge: #7d8480;
  --ink: #17191a; --ink-2: #454a4b; --ink-3: #5a6062; --blue: #1d4fa3; --blue-soft: #dce5f3;
  --hot: #e8a200; --hot-ink: #744e00; --hot-soft: #f6e6bd; --bad: #b3261e; --bad-soft: #f6dedb; --good: #1f6b45;
  --plate: linear-gradient(#dfe1de, #d3d6d2); --ray: #17191a; --veil: rgba(23, 25, 26, 0.34);
  --lift: 0 1px 2px rgba(23, 25, 26, 0.08), 0 18px 48px -12px rgba(23, 25, 26, 0.28);
`;
const DARK = `
  color-scheme: dark;
  --bg: #121415; --sheet: #1a1d1e; --sunken: #0d0f10; --line: #2a2e30; --strong: #535a5d; --edge: #747c7f;
  --ink: #eceeed; --ink-2: #b9bfc0; --ink-3: #939b9d; --blue: #8fb8f5; --blue-soft: #1d2a3d;
  --hot: #ffb92e; --hot-ink: #ffc554; --hot-soft: #382c12; --bad: #ff8a7e; --bad-soft: #3a1f1c; --good: #6fcf9b;
  --plate: linear-gradient(#08090a, #0c0e0f); --ray: #dfe6e6; --veil: rgba(0, 0, 0, 0.6);
  --lift: 0 0 0 1px #2a2e30, 0 24px 60px -12px rgba(0, 0, 0, 0.8);
`;

export const DASHBOARD_CSS = `:root {${LIGHT}
  --display: Bahnschrift, "DIN Alternate", "Avenir Next Condensed", "Segoe UI Variable Display", system-ui, sans-serif;
  --ui: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", sans-serif;
  --read: "Sitka Text", "Iowan Old Style", Charter, "Noto Serif", Georgia, serif;
  --mono: "Cascadia Code", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --bar: 60px; --gut: 32px; --r: 6px; --r-big: 12px; --fast: 130ms cubic-bezier(0.2, 0.7, 0.2, 1);
}
:root[data-theme="dark"] {${DARK}}
@media (prefers-color-scheme: dark) { :root[data-theme="auto"] {${DARK}} }

*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scrollbar-color: var(--strong) transparent; }
body { margin: 0; min-height: 100dvh; background: var(--bg); color: var(--ink); font: 400 15px/1.5 var(--ui); -webkit-font-smoothing: antialiased; }
h1, h2, h3, h4, p, dl, dd, ul, ol, figure, fieldset, pre { margin: 0; padding: 0; }
ul, ol { list-style: none; }
fieldset { border: 0; min-width: 0; }
button, input, select, textarea { font: inherit; color: inherit; }
button, summary, label, select { cursor: pointer; }
select { -webkit-appearance: none; -moz-appearance: none; appearance: none; white-space: nowrap; text-overflow: ellipsis; }
button { border: 0; background: none; padding: 0; }
a { color: inherit; text-decoration: none; }
small { font-size: 13px; color: var(--ink-3); }
[hidden] { display: none !important; }
:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; border-radius: var(--r); }
main:focus, h2:focus { outline: none; }
::selection { background: var(--hot); color: #17191a; }
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.skip-link { position: fixed; left: 16px; top: -80px; z-index: 50; padding: 10px 16px; border-radius: var(--r); background: var(--ink); color: var(--bg); }
.skip-link:focus { top: 10px; }
.noscript { padding: 64px 24px; text-align: center; }
.icon { width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.icon-dots { stroke-width: 3; }
.mark { fill: var(--ink); flex: none; }
.mark-hot { fill: var(--hot); }
kbd { padding: 1px 6px; border: 1px solid var(--line); border-radius: 4px; font: 12px/1.5 var(--mono); color: var(--ink-3); }
code, .mono { font-family: var(--mono); font-size: 0.86em; overflow-wrap: anywhere; }

.bar { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 28px; height: var(--bar); padding: 0 var(--gut); background: var(--bg); border-bottom: 1px solid var(--line); }
.brand { display: flex; align-items: center; gap: 10px; font: 600 17px/1 var(--display); letter-spacing: 0.01em; }
.brand:hover .mark-hot { animation: glow 0.7s ease; }
.nav { display: flex; align-self: stretch; gap: 4px; margin-right: auto; }
.nav-item { position: relative; display: flex; align-items: center; gap: 7px; padding: 0 11px; color: var(--ink-2); white-space: nowrap; transition: color var(--fast); }
.nav-item .icon, .nav-short { display: none; }
.nav-item:hover, .nav-item[aria-current] { color: var(--ink); }
.nav-item[aria-current] { font-weight: 600; }
.nav-item::after { content: ""; position: absolute; left: 11px; right: 11px; bottom: -1px; height: 2px; background: var(--ink); transform: scaleX(0); transition: transform 200ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.nav-item[aria-current]::after { transform: none; }
.count { display: inline-block; min-width: 20px; padding: 0 6px; border-radius: 4px; background: var(--hot-soft); color: var(--hot-ink); font: 600 12px/20px var(--ui); text-align: center; font-variant-numeric: tabular-nums; }
.bar-tools { display: flex; align-items: center; gap: 8px; flex: none; }
.bar .select { width: auto; max-width: 220px; min-height: 36px; flex: none; border-color: transparent; background-color: transparent; text-overflow: ellipsis; }
.bar .select:hover { border-color: var(--line); }
.find { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 8px 0 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--sheet); color: var(--ink-3); transition: border-color var(--fast); }
.find:hover { border-color: var(--strong); color: var(--ink); }
.find .icon { width: 17px; height: 17px; }
.locked .nav, .locked .bar-tools { display: none; }
.locked .bar { border-color: transparent; }

.view { width: 100%; max-width: 1480px; margin: 0 auto; padding: 0 var(--gut) 48px; }
.page-head { display: flex; align-items: center; gap: 24px; min-height: 76px; }
.tabs { display: flex; align-items: baseline; gap: 22px; margin-right: auto; min-width: 0; overflow-x: auto; scrollbar-width: none; padding: 4px 0; }
.tab { flex: none; font: 400 20px/1.3 var(--display); color: var(--ink-3); transition: color var(--fast); }
.tab:hover { color: var(--ink); }
.tab[aria-current] { color: var(--ink); font-weight: 600; }
.tab .count { margin-left: 7px; vertical-align: 3px; }
.tab-apart { padding-left: 22px; border-left: 1px solid var(--strong); }
.page-actions, .block-actions, .doc-actions, .row-actions, .decide-row, .confirm-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.page-actions { flex: none; }

.btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 38px; padding: 0 15px; border: 1px solid var(--strong); border-radius: var(--r); background: var(--sheet); font-weight: 500; white-space: nowrap; transition: background var(--fast), border-color var(--fast), transform var(--fast); }
.btn:hover { border-color: var(--ink); }
.btn:active { transform: translateY(1px); }
.btn .icon { width: 17px; height: 17px; margin-left: -3px; }
.btn-primary { border-color: var(--ink); background: var(--ink); color: var(--bg); }
.btn-primary:hover { background: var(--ink-2); }
.btn-danger { color: var(--bad); }
.btn-danger:hover { border-color: var(--bad); }
.btn-danger-solid { border-color: var(--bad); background: var(--bad); color: var(--sheet); }
.btn-small { min-height: 32px; padding: 0 11px; font-size: 14px; }
.btn:disabled, .icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn[aria-busy] { position: relative; color: transparent; pointer-events: none; }
.btn[aria-busy]::after { content: ""; position: absolute; inset: 11px calc(50% - 9px); background: linear-gradient(90deg, var(--edge) 2px, transparent 0) 0 0 / 5px 100%; animation: scan 0.7s steps(4) infinite; }
.icon-btn { display: inline-grid; place-items: center; width: 38px; height: 38px; flex: none; border-radius: var(--r); color: var(--ink-2); transition: background var(--fast), color var(--fast); }
.icon-btn:hover:not(:disabled), .icon-btn[aria-expanded="true"] { background: var(--sunken); color: var(--ink); }
.link { display: inline; color: var(--ink); text-align: left; text-decoration: underline; text-decoration-color: var(--strong); text-underline-offset: 3px; transition: text-decoration-color var(--fast); }
.link:hover { text-decoration-color: var(--ink); }

.field { display: grid; gap: 6px; align-content: start; min-width: 0; }
.field > label, .field > .label { font-weight: 500; font-size: 14px; }
.hint { font-size: 13px; color: var(--ink-3); }
.input, .select { width: 100%; min-height: 38px; padding: 7px 11px; border: 1px solid var(--edge); border-radius: var(--r); background-color: var(--sheet); transition: border-color var(--fast); }
textarea.input { line-height: 1.5; resize: vertical; field-sizing: content; min-height: 76px; max-height: 60vh; }
.input:hover, .select:hover { border-color: var(--ink-2); }
.input::placeholder { color: var(--ink-3); opacity: 1; }
.input:focus-visible, .select:focus-visible { outline-offset: 0; border-color: var(--blue); }
.input:disabled { opacity: 0.6; }
.select { padding-right: 30px; background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(-45deg, transparent 50%, currentColor 50%); background-size: 5px 5px; background-position: calc(100% - 17px) 55%, calc(100% - 12px) 55%; background-repeat: no-repeat; }
.select option { background: var(--sheet); color: var(--ink); white-space: nowrap; }
.form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.span { grid-column: 1 / -1; }
.stack { display: grid; gap: 16px; }
.check, .toggle { display: flex; align-items: flex-start; gap: 9px; }
.check small { display: block; }
.check-row { display: flex; flex-wrap: wrap; gap: 8px 24px; }
input[type="checkbox"], input[type="radio"] { width: 17px; height: 17px; margin: 3px 0 0; flex: none; accent-color: var(--ink); }
.toggle { align-items: center; min-height: 32px; font-weight: 500; }
input.switch { appearance: none; position: relative; width: 38px; height: 22px; margin: 0; border: 1px solid var(--edge); border-radius: var(--r); background: var(--sunken); transition: background var(--fast); }
input.switch::after { content: ""; position: absolute; left: 3px; top: 3px; width: 8px; height: 14px; border-radius: 3px; background: var(--ink-3); transition: transform 180ms cubic-bezier(0.2, 0.7, 0.2, 1), background var(--fast); }
input.switch:checked { background: var(--ink); border-color: var(--ink); }
input.switch:checked::after { transform: translateX(22px); background: var(--hot); }
.segmented { display: inline-flex; max-width: 100%; overflow-x: auto; scrollbar-width: none; padding: 3px; border-radius: 8px; background: var(--sunken); }
.segmented label { position: relative; flex: none; }
.segmented input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.segmented span { display: block; padding: 4px 11px; border-radius: 5px; font-size: 14px; color: var(--ink-2); white-space: nowrap; }
.segmented input:checked + span { background: var(--sheet); color: var(--ink); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }
.segmented input:focus-visible + span { outline: 2px solid var(--blue); }

.hero { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px 48px; padding: 48px 0 32px; }
.display { font: 600 clamp(34px, 4.600vw, 60px)/1.04 var(--display); letter-spacing: -0.02em; text-wrap: balance; }
.lede { max-width: 62ch; margin-top: 12px; font-size: 17px; color: var(--ink-2); text-wrap: pretty; }
.spectrum { margin-bottom: 44px; }
.stage { height: clamp(120px, 19vh, 190px); border-radius: var(--r); background: var(--plate); overflow: hidden; cursor: pointer; }
.plate { display: block; width: 100%; height: 100%; overflow: visible; }
.line { fill: var(--ray); opacity: var(--o); transform-origin: 50% 100%; transition: opacity var(--fast); }
.line-hot { fill: var(--hot); opacity: 1; }
.stage:hover .line, .stage:focus .line { opacity: calc(var(--o) * 0.55); }
.stage:hover .line-hot, .stage:focus .line-hot { opacity: 0.75; }
.stage .line.line-on { opacity: 1; stroke: var(--ray); stroke-width: 2px; }
.stage .line-hot.line-on { stroke: var(--hot); }
.plate-draw .line { animation: ray 520ms cubic-bezier(0.2, 0.7, 0.2, 1) var(--d) backwards; }
.ruler { position: relative; height: 26px; font: 12px/26px var(--display); letter-spacing: 0.02em; color: var(--ink-3); }
.ruler span { position: absolute; left: var(--x); white-space: nowrap; }
.ruler .ruler-now { left: auto; right: 0; color: var(--ink); }
.readout { display: flex; flex-wrap: wrap; gap: 2px 16px; min-height: 24px; margin-top: 4px; font-size: 14px; color: var(--ink-2); }
.readout strong { color: var(--ink); font-weight: 600; }
.home { display: grid; grid-template-columns: minmax(0, 1.700fr) minmax(280px, 1fr); gap: 48px 72px; }
.home-main, .home-side, .column-main, .column-side, .reading { display: grid; grid-template-columns: minmax(0, 1fr); gap: 44px; align-content: start; min-width: 0; }
.vitals { display: flex; flex-wrap: wrap; gap: 6px 24px; margin-top: 56px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 14px; color: var(--ink-3); }

.block { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0; }
.block-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; }
.block-head h2, .list-head { font: 600 17px/1.3 var(--display); letter-spacing: 0.005em; }
.block-head h2::first-letter { text-transform: uppercase; }
.block-head .link { font-size: 14px; color: var(--ink-2); }
.block h3, .thirds h3 { font-size: 14px; font-weight: 600; }
.quiet { color: var(--ink-3); max-width: 68ch; text-wrap: pretty; }
.lead { font: 400 21px/1.4 var(--display); max-width: 48ch; text-wrap: pretty; }
.lead-small { font-size: 18px; }
.lead-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
.kicker { font-size: 13px; color: var(--ink-3); overflow-wrap: anywhere; }
.meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 14px; font-size: 13px; line-height: 1.5; color: var(--ink-3); min-width: 0; }
.status { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.status::before { content: ""; width: 3px; height: 11px; flex: none; background: var(--edge); }
.status-good::before { background: var(--good); }
.status-hot { color: var(--hot-ink); }
.status-hot::before { background: var(--hot); }
.status-bad { color: var(--bad); }
.status-bad::before { background: var(--bad); }
.tags { display: inline-flex; flex-wrap: wrap; gap: 4px 6px; }
.tag { display: inline-flex; gap: 6px; padding: 0 7px; border-radius: 4px; background: var(--sunken); color: var(--ink-2); font-size: 13px; line-height: 22px; }
a.tag:hover { color: var(--ink); box-shadow: inset 0 0 0 1px var(--strong); }

.rows { display: grid; }
.row { position: relative; display: grid; gap: 1px; padding: 11px 14px; border-top: 1px solid var(--line); min-width: 0; transition: background var(--fast), opacity 180ms, transform 180ms; }
.row:last-child { border-bottom: 1px solid var(--line); }
.home .row, .reading .row { padding-left: 0; padding-right: 0; }
a.row:hover { background: color-mix(in srgb, var(--ink) 4%, transparent); }
.home a.row::before, .reading a.row::before { content: ""; position: absolute; inset: 0 -14px; border-radius: var(--r); background: var(--ink); opacity: 0; transition: opacity var(--fast); pointer-events: none; }
.home a.row:hover, .reading a.row:hover { background: none; }
.home a.row:hover::before, .reading a.row:hover::before { opacity: 0.045; }
.row-title { display: flex; align-items: center; gap: 6px; font-weight: 500; overflow-wrap: anywhere; }
.row-title .icon { width: 15px; height: 15px; color: var(--ink-3); }
.row-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 14px; color: var(--ink-2); overflow-wrap: anywhere; }
.row-faint { opacity: 0.72; }
.row-hot::after, .row-bad::after { content: ""; position: absolute; left: 0; top: 14px; bottom: 14px; width: 3px; background: var(--hot); }
.row-bad::after { background: var(--bad); }
.home .row-hot::after, .reading .row-hot::after, .home .row-bad::after, .reading .row-bad::after { left: -14px; }
.row-actions { margin-top: 8px; }
.row-leaving { opacity: 0; transform: translateX(16px); }
.pane-list .row[aria-current] { background: var(--sheet); box-shadow: inset 3px 0 0 var(--ink); }
.pane-list .row-hot[aria-current] { box-shadow: inset 3px 0 0 var(--hot); }
.pane-list .row[aria-current]::after { display: none; }
.reading div.row:has(.row-actions) { grid-template-columns: minmax(0, 1fr) auto; }
.reading div.row:has(.row-actions) > * { grid-column: 1; }
.reading div.row > .row-actions { grid-column: 2; grid-row: 1 / span 3; align-self: center; margin: 0; }
.reading div.row > .fold, .reading div.row > .notice { grid-column: 1 / -1; }

.split { display: grid; grid-template-columns: minmax(300px, 400px) minmax(0, 1fr); height: calc(100dvh - var(--bar) - 76px); margin: 0 calc(var(--gut) * -1) -48px; border-top: 1px solid var(--line); }
.pane { min-width: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.pane-list { padding: 14px 0 32px; border-right: 1px solid var(--line); }
.pane-list .row { padding: 11px 20px 11px var(--gut); }
.pane-list > :not(.rows):not(.group):not(.pager) { margin-left: var(--gut); margin-right: 20px; }
.pane-list .row-hot::after, .pane-list .row-bad::after { left: calc(var(--gut) - 14px); }
.pane-detail { padding: 32px clamp(24px, 4vw, 64px) 64px; background: var(--sheet); }
.pane-detail > .enter { display: grid; gap: 24px; max-width: 860px; }
.back { display: none; align-items: center; gap: 4px; margin: 0 0 16px -6px; min-height: 40px; color: var(--ink-2); }
[role="search"] { position: relative; }
[role="search"] .icon { position: absolute; left: 10px; top: 50%; width: 18px; height: 18px; margin-top: -9px; color: var(--ink-3); pointer-events: none; }
[role="search"] .input { padding-left: 36px; padding-right: 12px; }
[role="search"] .input:placeholder-shown:not(:focus) { padding-right: 132px; }
.search-hint { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; color: var(--ink-3); white-space: nowrap; pointer-events: none; }
[role="search"]:focus-within .search-hint, [role="search"] .input:not(:placeholder-shown) ~ .search-hint { display: none; }
.list-tools { display: grid; gap: 10px; margin-bottom: 14px; }
.reading > .list-tools { display: flex; flex-wrap: wrap; margin-bottom: -16px; }
.reading > .list-tools > .select, .reading > .list-tools > .input { width: auto; flex: 0 1 240px; }
.list-head { display: flex; align-items: center; gap: 8px; margin-top: 18px; margin-bottom: 10px; }
.list-tools + .list-head { margin-top: 8px; }
.group > summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 20px 11px var(--gut); border-top: 1px solid var(--line); list-style: none; }
.group > summary::-webkit-details-marker { display: none; }
.group > summary:hover { background: color-mix(in srgb, var(--ink) 4%, transparent); }
.group > summary .count { background: var(--sunken); color: var(--ink-2); }
.group > .quiet { padding: 10px var(--gut); font-size: 13px; }
.group:last-child { border-bottom: 1px solid var(--line); }
.pager { display: flex; align-items: center; gap: 4px; padding: 12px 14px 0 var(--gut); font-size: 13px; color: var(--ink-3); }
.pager span { margin-right: auto; }

.fold > summary { display: flex; align-items: center; gap: 8px; width: fit-content; min-height: 32px; color: var(--ink-2); font-size: 14px; list-style: none; }
.fold > summary::-webkit-details-marker { display: none; }
.fold > summary::before { content: ""; width: 6px; height: 6px; margin: 0 2px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform var(--fast); }
.fold[open] > summary::before { transform: rotate(45deg) translate(-1px, -1px); }
.fold > summary:hover { color: var(--ink); }
.fold-body { padding: 10px 0 6px; }
.facts { display: grid; grid-template-columns: minmax(110px, auto) minmax(0, 1fr); gap: 7px 24px; font-size: 14px; }
.facts dt { color: var(--ink-3); }
.facts dd { overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.code { max-height: 420px; overflow: auto; padding: 14px 16px; border-radius: var(--r); background: var(--sunken); font: 13px/1.6 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.secret { font-size: 15px; user-select: all; }
.notice { display: flex; align-items: flex-start; gap: 10px; padding: 11px 14px; border-radius: var(--r); background: var(--sunken); color: var(--ink-2); }
.notice .icon { margin-top: 1px; }
.notice-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.notice-text code { color: inherit; opacity: 0.8; }
.notice-warn { background: var(--hot-soft); color: var(--ink); }
.notice-warn .icon { color: var(--hot-ink); }
.notice-bad { background: var(--bad-soft); color: var(--ink); }
.notice-bad .icon { color: var(--bad); }
.notice .btn:not(.btn-primary) { background: transparent; }
.notice .btn { margin: -5px -4px -5px 0; }
.blank { display: grid; justify-items: start; gap: 8px; padding: 28px 0; color: var(--ink-3); }
.blank strong { font: 600 19px/1.3 var(--display); color: var(--ink); }
.blank p { max-width: 52ch; text-wrap: pretty; }
.blank .btn { margin-top: 8px; }
.blank .btn:not(.btn-primary) { color: var(--ink); }
.blank-art { width: 120px; height: 28px; margin-bottom: 8px; fill: var(--strong); }
.skeleton { display: grid; gap: 18px; padding: 22px 0; }
.pane-list .skeleton { margin-right: 20px; }
.bone { width: var(--w); height: 14px; border-radius: 3px; background: linear-gradient(90deg, var(--line) 40%, var(--sunken) 50%, var(--line) 60%) 0 0 / 300% 100%; animation: sheen 1.300s linear infinite; }

.doc-head { display: grid; gap: 8px; }
.doc-title { font: 600 clamp(25px, 2.400vw, 33px)/1.18 var(--read); letter-spacing: -0.012em; text-wrap: balance; overflow-wrap: anywhere; }
.doc-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 24px; }
.doc-actions { margin-left: auto; }
.prose { max-width: 68ch; font: 400 17px/1.65 var(--read); overflow-wrap: anywhere; }
.prose > * + * { margin-top: 0.8em; }
.prose h2, .prose h3, .prose h4 { margin-top: 1.5em; font: 600 15px/1.4 var(--ui); }
.prose > :first-child { margin-top: 0; }
.prose h2 + *, .prose h3 + *, .prose h4 + * { margin-top: 0.3em; }
.prose ul, .prose ol { padding-left: 1.3em; }
.prose ul { list-style: disc; }
.prose ol { list-style: decimal; }
.prose li + li { margin-top: 0.3em; }
.prose li::marker { color: var(--ink-3); }
.prose code { padding: 1px 5px; border-radius: 4px; background: var(--sunken); }
.version { border-top: 1px solid var(--line); padding: 8px 0; }
.version summary { font-size: 14px; color: var(--ink-2); }
.version h4 { margin: 10px 0 6px; }
.ask { font: 600 clamp(25px, 2.600vw, 35px)/1.12 var(--display); letter-spacing: -0.012em; text-wrap: balance; }
.pane-detail > .enter > .kicker + .ask { margin-top: -16px; }
.pane-detail > .enter > .ask + .quiet { margin-top: -14px; }
.paper { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 20px 22px; border: 1px solid var(--line); border-radius: var(--r); background: var(--bg); }
.paper h3 { font: 600 19px/1.3 var(--read); overflow-wrap: anywhere; }
.paper h3 a:hover { text-decoration: underline; text-decoration-color: var(--strong); text-underline-offset: 3px; }
.paper.prose { display: block; }
.paper .prose, .paper.prose { font-size: 16px; max-width: none; }
.versus { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 16px; }
.decide { display: grid; gap: 14px; }
.decide > .input { max-width: 460px; }
.decide-row .btn { min-height: 42px; padding: 0 19px; }
.lease { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 14px; }
.lease b { font-variant-numeric: tabular-nums; }
.choices { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 0 28px; }
.choices-one { grid-template-columns: 1fr; }
.choices label { display: flex; gap: 10px; padding: 9px 0; border-top: 1px solid var(--line); }
.choices label > span { font-weight: 500; }
.choices small { display: block; font-weight: 400; }
.checks { display: grid; gap: 9px; }
.checks li { display: flex; gap: 10px; align-items: flex-start; }
.checks small { display: block; overflow-wrap: anywhere; }
.checks .ok .icon { color: var(--good); }
.checks .no .icon { color: var(--bad); }
.checks .warn .icon { color: var(--hot-ink); }
.log { display: grid; gap: 11px; font-size: 14px; }
.log li { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 14px; }
.log time { color: var(--ink-3); font-size: 13px; line-height: 21px; }
.log small { display: block; overflow-wrap: anywhere; }
.log-wide { gap: 0; }
.log-wide li { padding: 6px 0; border-top: 1px solid var(--line); }
.log-wide time { font-variant-numeric: tabular-nums; }
.event summary { display: flex; flex-wrap: wrap; gap: 2px 14px; list-style: none; }
.event summary::-webkit-details-marker { display: none; }
.event summary:hover { text-decoration: underline; text-decoration-color: var(--strong); text-underline-offset: 3px; }
.event .facts { padding: 10px 0 12px; }
.plain { display: grid; gap: 8px; }
.plain small { display: block; }
.two { padding-left: 1.2em; list-style: decimal; }

.columns { display: grid; grid-template-columns: minmax(0, 1.800fr) minmax(280px, 1fr); gap: 44px 72px; padding-top: 14px; }
.columns-even { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 44px 56px; }
.reading { max-width: 940px; padding-top: 14px; }
.tree-summary { display: grid; gap: 10px; min-width: 0; }
.tree { display: grid; gap: 28px; min-width: 0; }
.tree-project { min-width: 0; }
.tree-project > h2 { padding-bottom: 8px; border-bottom: 1px solid var(--line); font: 600 22px/1.3 var(--display); overflow-wrap: anywhere; }
.tree-scopes { display: grid; gap: 18px; margin-top: 14px; min-width: 0; }
.tree-scope { min-width: 0; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-big); background: var(--sheet); }
.tree-scope > h3 { display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--sunken); color: var(--ink-2); font: 600 14px/1.3 var(--ui); }
.tree-scope .rows { min-width: 0; }
.tree-view .tree-scope .row { padding-left: 14px; padding-right: 14px; }
.tree-detail { grid-column: 1 / -1; display: grid; gap: 6px; min-width: 0; margin-top: 6px; overflow-wrap: anywhere; }
.tree-next { font-size: 14px; color: var(--ink-2); }
.tree-detail .fold { margin-top: 2px; }
.tree-reason { display: block; font-size: 12px; color: var(--ink-3); }
.tree-detail .table-wrap { max-width: 100%; }
.thirds { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 28px 40px; }
.thirds > div { display: grid; gap: 12px; align-content: start; }
.preset { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
.preset .quiet { flex: 1 1 260px; font-size: 14px; }
.policy li { display: grid; grid-template-columns: minmax(0, 1fr) 220px 82px; align-items: center; gap: 6px 14px; padding: 11px 0; border-top: 1px solid var(--line); }
.policy li:last-child { border-bottom: 1px solid var(--line); }
.policy strong { display: flex; align-items: center; gap: 8px; font-weight: 500; }
.policy small { display: block; }
.policy-switch li { grid-template-columns: minmax(0, 1fr) 84px; }
.bars { display: grid; gap: 8px; font-size: 14px; }
.bars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1px 12px; }
.bars b { font-weight: 500; font-variant-numeric: tabular-nums; }
.bars b { grid-area: 1 / 2; }
.bars i { grid-area: 2 / 1 / auto / -1; height: 3px; width: calc(var(--v) * 100%); min-width: 2px; background: var(--ink); }
.figure { display: grid; gap: 6px; }
.chart { width: 100%; height: 150px; border-bottom: 1px solid var(--strong); }
.hit { fill: transparent; }
g:hover > .hit { fill: var(--sunken); }
.bar-soft { fill: var(--strong); }
.bar-ink { fill: var(--ink); }
.axis { display: flex; justify-content: space-between; font: 12px/1.4 var(--display); color: var(--ink-3); }
figcaption, .graph-key { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 13px; color: var(--ink-3); }
.key { display: inline-flex; align-items: center; gap: 8px; }
.key::before { content: ""; width: 3px; height: 12px; background: var(--ink); }
.key-soft::before { background: var(--strong); }
.key-hot::before { background: var(--hot); }
.graph-key .key::before { width: 18px; height: 0; background: none; border-top: 2px solid var(--ink-3); }
.graph-key .key-dash::before { border-top: 2px dashed var(--hot); }
.graph-key .key-bad::before { border-color: var(--bad); }

.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th { font-weight: 500; font-size: 13px; color: var(--ink-3); text-align: left; white-space: nowrap; }
th, td { padding: 9px 20px 9px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
.num { text-align: right; font-variant-numeric: tabular-nums; }

.projects li { display: grid; grid-template-columns: minmax(200px, 1.100fr) minmax(0, 2fr) 110px auto; align-items: center; gap: 8px 28px; padding: 15px 0; border-top: 1px solid var(--line); }
.projects li:last-child { border-bottom: 1px solid var(--line); }
.project-name h2 { font: 600 19px/1.3 var(--display); overflow-wrap: anywhere; }
.project-name .link { text-decoration-color: transparent; }
.project-name .link:hover { text-decoration-color: var(--ink); }
.project-lines { height: 40px; border-radius: 4px; background: var(--plate); overflow: hidden; }
.spectrum-mini { display: block; width: 100%; height: 100%; overflow: visible; }
.project-when { font-size: 13px; color: var(--ink-3); }
.graph-wrap { display: grid; grid-template-columns: minmax(0, 1fr) 320px; margin: 0 calc(var(--gut) * -1) 20px; height: max(420px, calc(100dvh - var(--bar) - 160px)); border: solid var(--line); border-width: 1px 0; }
.graph-stage { position: relative; min-width: 0; overflow: hidden; background: var(--sheet); }
.graph { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
.graph:active { cursor: grabbing; }
.graph-tools { position: absolute; right: 14px; top: 14px; display: grid; gap: 2px; border-radius: var(--r); background: var(--bg); }
.graph-key { position: absolute; left: 20px; bottom: 14px; }
.graph-side { display: grid; gap: 14px; align-content: start; overflow-y: auto; padding: 24px; border-left: 1px solid var(--line); }
.graph-side .row { padding-left: 0; padding-right: 0; }
.graph-side .row-hot::after, .graph-side .row-bad::after { left: -24px; }
.graph-side h2 { font: 600 20px/1.3 var(--read); overflow-wrap: anywhere; }
.edge { stroke: var(--strong); stroke-width: 1.300; vector-effect: non-scaling-stroke; }
.edge-open { stroke: var(--hot); stroke-dasharray: 4 4; }
.edge-bad { stroke: var(--bad); }
.edge-over { stroke-dasharray: 8 3; }
.edge.on { stroke: var(--ink); stroke-width: 2; }
.edge-bad.edge-over { stroke-dasharray: 8 3; }
.edge.on { stroke: var(--bad); }
.node { cursor: pointer; outline: none; }
.node rect, .node circle { fill: var(--ink-2); }
.node text { display: none; fill: var(--ink-2); font: 400 calc(12px * var(--k, 1)) var(--ui); paint-order: stroke; stroke: var(--sheet); stroke-width: calc(3px * var(--k, 1)); stroke-linejoin: round; pointer-events: none; }
.node.named text, .node.on text, .node:hover text { display: block; }
.node .hit, .node .halo { fill: transparent; }
.node-hot rect, .node-hot circle { fill: var(--hot); }
.node.near text, .node:hover text { fill: var(--ink); }
.node.on text { fill: var(--ink); font-weight: 600; }
.node.on .halo, .node:focus-visible .halo { stroke: var(--blue); stroke-width: 2; }
.quotes { display: grid; gap: 0; }
.quotes li { display: grid; gap: 8px; padding: 18px 0; border-top: 1px solid var(--line); }
.assist-form, .assist-out { align-content: start; }
.assist-out, .assist-out > div:not(.blank) { display: grid; gap: 20px; }
.pairs li { display: grid; gap: 10px; padding: 18px 0; border-top: 1px solid var(--line); }
.pair { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 8px 20px; }
.pair a { font: 500 17px/1.35 var(--read); overflow-wrap: anywhere; }
.pair a:hover { text-decoration: underline; text-decoration-color: var(--strong); text-underline-offset: 3px; }
.pair-link { padding: 1px 9px; border-radius: 4px; background: var(--sunken); font-size: 13px; color: var(--ink-2); text-align: center; }
.pair-conflicts_with { background: var(--bad-soft); color: var(--bad); }
.pair-pending { background: var(--hot-soft); color: var(--hot-ink); }
.rules > li { display: grid; gap: 8px; padding: 18px 0; border-top: 1px solid var(--line); }
.rule { display: grid; gap: 4px; font: 400 17px/1.5 var(--read); }
.rule b { display: inline-block; min-width: 74px; font: 600 14px/1.5 var(--ui); color: var(--ink-3); }
.rule .meta { font-family: var(--ui); }

.login { display: grid; gap: 24px; max-width: 440px; margin: 0 auto; padding: 14vh 0 64px; }
.login .lede { margin-top: -10px; }
.login .display { font-size: 42px; }
.login .fold .stack { padding-top: 14px; }

.menu { position: fixed; z-index: 40; min-width: 210px; max-width: calc(100vw - 16px); padding: 6px; border-radius: 10px; background: var(--sheet); box-shadow: var(--lift); animation: rise 130ms ease; }
.menu > button { display: flex; align-items: center; justify-content: space-between; gap: 24px; width: 100%; min-height: 36px; padding: 0 10px; border-radius: 5px; text-align: left; }
.menu > button:hover, .menu > button:focus-visible { background: var(--sunken); outline-offset: -2px; }
.menu .danger { color: var(--bad); }
.menu hr { height: 1px; margin: 6px 10px; border: 0; background: var(--line); }
.who { display: grid; gap: 2px; padding: 8px 10px 12px; font-size: 14px; }
.who > span { color: var(--ink-3); }
.menu-pref { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 4px 6px 4px 10px; }
.toasts { position: fixed; inset: auto 24px 24px auto; width: min(380px, calc(100vw - 32px)); margin: 0; padding: 0; border: 0; background: none; overflow: visible; }
.toasts:popover-open { display: grid; gap: 8px; }
.toast { display: flex; gap: 10px; padding: 12px 16px; border-radius: var(--r); background: var(--ink); color: var(--bg); box-shadow: var(--lift); overflow-wrap: anywhere; animation: rise 200ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.toast span { min-width: 0; }
.toast .icon { margin-top: 1px; color: var(--hot); }
:root:not([data-theme="light"]) .toast { background: var(--ink); }
.toast-bad { background: var(--bad); color: var(--sheet); }
.toast-bad .icon { color: inherit; }

dialog { color: var(--ink); border: 0; padding: 0; }
dialog::backdrop { background: var(--veil); animation: fade 160ms ease; }
.drawer { width: min(560px, 100vw); max-width: none; height: 100dvh; max-height: none; margin: 0 0 0 auto; background: var(--sheet); box-shadow: var(--lift); }
.drawer-wide { width: min(780px, 100vw); }
.drawer[open] { animation: slide 240ms cubic-bezier(0.2, 0.7, 0.2, 1); }
.drawer-form { display: flex; flex-direction: column; height: 100%; }
.drawer-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 18px 12px 28px; }
.drawer-head h2 { font: 600 23px/1.2 var(--display); }
.drawer-body { flex: 1; display: grid; gap: 18px; align-content: start; overflow-y: auto; padding: 10px 28px 28px; }
.drawer-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 14px 28px; border-top: 1px solid var(--line); }
.confirm { width: min(440px, calc(100vw - 32px)); padding: 26px 28px 22px; border-radius: var(--r-big); background: var(--sheet); box-shadow: var(--lift); }
.confirm[open], .palette[open] { animation: rise 170ms cubic-bezier(0.2, 0.7, 0.2, 1); }
#confirm-body { display: grid; gap: 14px; }
.confirm h2 { font: 600 21px/1.25 var(--display); }
.confirm p { color: var(--ink-2); }
.confirm-actions { justify-content: flex-end; margin-top: 6px; }
.palette { width: min(620px, calc(100vw - 24px)); margin: 13vh auto auto; border-radius: var(--r-big); background: var(--sheet); box-shadow: var(--lift); overflow: hidden; }
#palette-input { width: 100%; padding: 19px 22px; border: 0; border-bottom: 1px solid var(--line); background: none; font: 400 20px/1.3 var(--display); outline: none; }
#palette-input::placeholder { color: var(--ink-3); opacity: 1; }
.palette-list { max-height: min(56vh, 480px); overflow-y: auto; padding: 8px; }
.palette-group { padding: 10px 14px 4px; font-size: 13px; color: var(--ink-3); }
.palette-item { display: flex; align-items: baseline; justify-content: space-between; gap: 20px; padding: 8px 14px; border-radius: var(--r); cursor: pointer; }
.palette-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.palette-item small { flex: none; }
.palette-item[aria-selected="true"] { background: var(--ink); color: var(--bg); }
.palette-item[aria-selected="true"] small { color: inherit; }
.keys { display: grid; grid-template-columns: auto 1fr; gap: 10px 24px; align-items: center; }
.keys dt { display: flex; gap: 4px; }

.enter { animation: fade 180ms ease; }
@keyframes fade { from { opacity: 0; } }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
@keyframes slide { from { transform: translateX(48px); opacity: 0; } }
@keyframes sheet { from { transform: translateY(60px); opacity: 0; } }
@keyframes ray { from { transform: scaleY(0); } }
@keyframes glow { 50% { opacity: 0.25; } }
@keyframes scan { to { background-position: 5px 0; } }
@keyframes sheen { from { background-position: 100% 0; } to { background-position: 0 0; } }
::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }

@media (max-width: 1240px) {
  .bar { gap: 16px; }
  .find span, .find kbd { display: none; }
  .find { padding: 0; width: 38px; min-height: 38px; justify-content: center; border-color: transparent; background: none; color: var(--ink-2); }
  .find .icon { width: 20px; height: 20px; }
  .home, .columns { column-gap: 48px; }
}
@media (max-width: 959px) {
  :root { --gut: 20px; }
  body { padding-bottom: calc(64px + env(safe-area-inset-bottom)); }
  body.locked { padding-bottom: 0; }
  .brand { margin-right: auto; }
  .nav { position: fixed; inset: auto 0 0; z-index: 30; justify-content: space-around; gap: 0; margin: 0; padding: 0 4px env(safe-area-inset-bottom); background: var(--sheet); border-top: 1px solid var(--line); }
  .nav-item { flex: 1; flex-direction: column; justify-content: center; gap: 2px; height: 62px; padding: 0; font-size: 12px; }
  .nav-item .icon, .nav-short { display: block; }
  .nav-full { display: none; }
  .nav-item::after { left: 50%; right: auto; width: 24px; margin-left: -12px; top: -1px; bottom: auto; }
  .nav-item .count { position: absolute; top: 5px; left: calc(50% + 7px); min-width: 18px; padding: 0 4px; background: var(--hot); color: #17191a; font-size: 11px; line-height: 16px; }
  .home, .columns, .columns-even { grid-template-columns: minmax(0, 1fr); }
  .page-head { flex-wrap: wrap; gap: 6px 16px; padding: 12px 0; min-height: 0; }
  .tabs { flex: 1 0 100%; flex-wrap: wrap; row-gap: 4px; margin: 0 calc(var(--gut) * -1); padding: 6px var(--gut); overflow-x: visible; }
  .page-actions { margin-bottom: 6px; }
  .split { display: block; height: auto; margin-bottom: 0; border-top: 0; }
  .pane { overflow: visible; }
  .pane-list { border: 0; padding-top: 4px; }
  .pane-list .row { padding-right: var(--gut); }
  .pane-list > :not(.rows):not(.group):not(.pager) { margin-right: var(--gut); }
  .pane-detail { display: none; padding: 8px var(--gut) 40px; background: none; }
  .has-detail .pane-list { display: none; }
  .has-detail .pane-detail { display: block; }
  .page-head:has(+ .has-detail) { display: none; }
  .back { display: inline-flex; }
  .paper { background: var(--sheet); }
  .graph-wrap { grid-template-columns: minmax(0, 1fr); height: auto; }
  .graph-stage { height: 62dvh; }
  .graph-side { border-left: 0; border-top: 1px solid var(--line); }
  .projects li { grid-template-columns: minmax(0, 1fr) auto; }
  .project-lines { grid-column: 1 / -1; grid-row: 2; }
  .project-when { display: none; }
  .toasts { inset: auto 16px calc(76px + env(safe-area-inset-bottom)) auto; }
}
@media (max-width: 640px) {
  .brand span { display: none; }
  .search-hint { display: none; }
  [role="search"] .input, [role="search"] .input:placeholder-shown:not(:focus) { padding-right: 12px; }
  .bar .select { max-width: clamp(96px, calc(100vw - 188px), 240px); }
  .hero { flex-direction: column; align-items: stretch; padding: 28px 0 24px; }
  .hero .page-actions > * { flex: 1; }
  .form { grid-template-columns: minmax(0, 1fr); }
  .display { font-size: 38px; }
  .btn, .icon-btn, .input, .select, .find { min-height: 44px; }
  .icon-btn, .find { width: 44px; }
  .btn-small { min-height: 38px; }
  .input, .select { font-size: 16px; }
  .segmented { flex-wrap: wrap; overflow-x: visible; }
  .segmented span { padding: 8px 12px; }
  .menu > button { min-height: 44px; }
  .decide-row .btn { flex: 1 1 40%; }
  .policy li { grid-template-columns: minmax(0, 1fr) 82px; }
  .policy li > div:first-child { grid-column: 1 / -1; }
  .policy-switch li > div:first-child { grid-column: auto; }
  .lead-row { flex-direction: column; gap: 12px; }
  .pair { grid-template-columns: minmax(0, 1fr); justify-items: start; }
  .reading div.row:has(.row-actions) { grid-template-columns: minmax(0, 1fr); }
  .reading div.row > .row-actions { grid-column: 1; grid-row: auto; margin-top: 8px; }
  .tree-view .tree-scope .row { padding-left: 12px; padding-right: 12px; }
  .tree-detail .table-wrap table { font-size: 13px; }
  .tree-detail td, .tree-detail th { padding-right: 12px; }
  .log li { grid-template-columns: 76px minmax(0, 1fr); }
  .drawer, .drawer-wide { width: 100vw; height: auto; max-height: 92dvh; margin: auto 0 0; border-radius: var(--r-big) var(--r-big) 0 0; }
  .drawer[open] { animation-name: sheet; }
  .drawer-form { max-height: 92dvh; }
  .drawer-head { padding-left: 20px; }
  .drawer-body { padding: 8px 20px 24px; }
  .drawer-foot { padding: 12px 20px calc(12px + env(safe-area-inset-bottom)); }
  .drawer-foot .btn, .confirm-actions .btn { flex: 1; }
  .palette { margin-top: 12px; }
  .facts { grid-template-columns: minmax(90px, auto) minmax(0, 1fr); gap: 7px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-delay: 0ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}
@media (forced-colors: active) {
  .status::before, .key::before, .bars i, .row-hot::after, .line { forced-color-adjust: none; }
}
`;
