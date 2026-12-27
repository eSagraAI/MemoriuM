export const DASHBOARD_HTML = `<!doctype html>
<html lang="es" data-theme="auto">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="description" content="Dashboard local integrado de Memorium">
  <title>Memorium · Dashboard</title>
  <link rel="icon" href="/favicon.ico">
  <link rel="stylesheet" href="/dashboard.css">
  <script src="/dashboard.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#view">Saltar al contenido</a>
  <div id="app" class="app">
    <aside id="sidebar" class="sidebar" aria-label="Barra lateral">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">M</span>
        <span class="brand-text">
          <strong>Memorium</strong>
          <small id="brand-sub">Dashboard local</small>
        </span>
      </div>
      <nav id="nav" class="nav" aria-label="Secciones del dashboard"></nav>
      <div class="sidebar-foot">
        <div id="who" class="who" aria-live="polite"></div>
      </div>
    </aside>
    <div class="shell">
      <header class="topbar">
        <button id="menu-toggle" class="icon-btn nav-toggle" type="button" aria-label="Abrir navegación" aria-expanded="false" aria-controls="sidebar">☰</button>
        <div class="project-picker">
          <label class="sr-only" for="project-select">Proyecto activo</label>
          <select id="project-select" class="select" aria-label="Proyecto activo"></select>
        </div>
        <div class="topbar-actions">
          <button id="palette-open" class="palette-trigger" type="button" aria-label="Abrir paleta de comandos">
            <span class="palette-icon" aria-hidden="true">⌕</span>
            <span class="palette-trigger-label">Buscar o ejecutar…</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button id="refresh-btn" class="icon-btn" type="button" aria-label="Actualizar vista" title="Actualizar">↻</button>
          <button id="lang-btn" class="chip-btn" type="button" aria-label="Cambiar idioma" title="Idioma">ES</button>
          <button id="theme-btn" class="icon-btn" type="button" aria-label="Cambiar tema" title="Tema">◐</button>
          <button id="help-btn" class="icon-btn" type="button" aria-label="Atajos de teclado y ayuda" title="Ayuda">?</button>
        </div>
      </header>
      <div id="banner" class="banner" role="status" hidden></div>
      <main id="view" class="view" tabindex="-1">
        <div class="loading" role="status">Cargando dashboard…</div>
      </main>
    </div>
  </div>
  <div id="toasts" class="toasts" aria-live="polite" aria-atomic="false"></div>
  <dialog id="modal" class="modal" aria-labelledby="modal-title">
    <div class="modal-card">
      <header class="modal-head">
        <h2 id="modal-title"></h2>
        <button class="icon-btn" type="button" data-modal-close aria-label="Cerrar">✕</button>
      </header>
      <div id="modal-body" class="modal-body"></div>
      <footer id="modal-foot" class="modal-foot"></footer>
    </div>
  </dialog>
  <dialog id="palette" class="palette" aria-label="Paleta de comandos">
    <div class="palette-card">
      <div class="palette-input-row">
        <span aria-hidden="true">⌘</span>
        <input id="palette-input" type="search" autocomplete="off" placeholder="Buscar sección, proyecto o acción" aria-label="Buscar comando">
      </div>
      <ul id="palette-list" class="palette-list" role="listbox" aria-label="Comandos"></ul>
      <div class="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> mover · <kbd>Enter</kbd> abrir · <kbd>Esc</kbd> cerrar</div>
    </div>
  </dialog>
  <noscript><p class="noscript">El dashboard de Memorium necesita JavaScript para funcionar.</p></noscript>
</body>
</html>
`;

export const DASHBOARD_CSS = `:root {
  color-scheme: light;
  --bg: #f3f1ea;
  --bg-grad: radial-gradient(1100px 520px at 85% -10%, #dcece7 0%, transparent 60%), radial-gradient(800px 400px at -10% 100%, #f1e3d3 0%, transparent 55%);
  --surface: #fffdf9;
  --surface-2: #f1ede3;
  --surface-3: #e7e1d3;
  --border: #d8d1c1;
  --border-strong: #bfb6a2;
  --text: #1b2430;
  --muted: #5b6573;
  --faint: #8a93a0;
  --accent: #0e6f69;
  --accent-contrast: #ffffff;
  --accent-soft: #d9eeeb;
  --accent-2: #a8502a;
  --accent-2-soft: #f5e1d5;
  --good: #1d7649;
  --good-soft: #d9f0e2;
  --warn: #8f5d00;
  --warn-soft: #f8ebc9;
  --bad: #a9251c;
  --bad-soft: #f8dcd9;
  --info: #255e9f;
  --info-soft: #dde8f7;
  --shadow: 0 1px 2px rgba(27, 36, 48, 0.06), 0 10px 28px -18px rgba(27, 36, 48, 0.35);
  --shadow-lg: 0 24px 60px -24px rgba(15, 23, 32, 0.5);
  --radius: 14px;
  --radius-sm: 9px;
  --sidebar-bg: #101f25;
  --sidebar-text: #dbe7e8;
  --sidebar-muted: #8ea5aa;
  --sidebar-active: #1b3a40;
  --sidebar-border: #22383f;
  --sidebar-w: 252px;
  --mono: ui-monospace, SFMono-Regular, "Cascadia Code", "Consolas", monospace;
  --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0e1417;
  --bg-grad: radial-gradient(1100px 520px at 85% -10%, #123235 0%, transparent 60%), radial-gradient(800px 400px at -10% 100%, #2a1d15 0%, transparent 55%);
  --surface: #152026;
  --surface-2: #1b2930;
  --surface-3: #22343d;
  --border: #273942;
  --border-strong: #3a505b;
  --text: #e7eef0;
  --muted: #9eb0b9;
  --faint: #71848e;
  --accent: #4fd1c5;
  --accent-contrast: #062522;
  --accent-soft: #143a3b;
  --accent-2: #f0a36b;
  --accent-2-soft: #3c2a1c;
  --good: #5fd39d;
  --good-soft: #14372a;
  --warn: #f2c14e;
  --warn-soft: #3a3015;
  --bad: #ff8f84;
  --bad-soft: #3d1f1d;
  --info: #8ab4f8;
  --info-soft: #1a2b46;
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 12px 32px -18px rgba(0, 0, 0, 0.75);
  --shadow-lg: 0 28px 70px -24px rgba(0, 0, 0, 0.85);
  --sidebar-bg: #0a1114;
  --sidebar-text: #dbe7e8;
  --sidebar-muted: #88a0a7;
  --sidebar-active: #17333a;
  --sidebar-border: #1a2a31;
}
@media (prefers-color-scheme: dark) {
  :root[data-theme="auto"] {
    color-scheme: dark;
    --bg: #0e1417;
    --bg-grad: radial-gradient(1100px 520px at 85% -10%, #123235 0%, transparent 60%), radial-gradient(800px 400px at -10% 100%, #2a1d15 0%, transparent 55%);
    --surface: #152026;
    --surface-2: #1b2930;
    --surface-3: #22343d;
    --border: #273942;
    --border-strong: #3a505b;
    --text: #e7eef0;
    --muted: #9eb0b9;
    --faint: #71848e;
    --accent: #4fd1c5;
    --accent-contrast: #062522;
    --accent-soft: #143a3b;
    --accent-2: #f0a36b;
    --accent-2-soft: #3c2a1c;
    --good: #5fd39d;
    --good-soft: #14372a;
    --warn: #f2c14e;
    --warn-soft: #3a3015;
    --bad: #ff8f84;
    --bad-soft: #3d1f1d;
    --info: #8ab4f8;
    --info-soft: #1a2b46;
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 12px 32px -18px rgba(0, 0, 0, 0.75);
    --shadow-lg: 0 28px 70px -24px rgba(0, 0, 0, 0.85);
    --sidebar-bg: #0a1114;
    --sidebar-text: #dbe7e8;
    --sidebar-muted: #88a0a7;
    --sidebar-active: #17333a;
    --sidebar-border: #1a2a31;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0;
  font-family: var(--sans);
  font-size: 14.5px;
  line-height: 1.5;
  color: var(--text);
  background-color: var(--bg);
  background-image: var(--bg-grad);
  background-attachment: fixed;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4 { margin: 0; line-height: 1.22; letter-spacing: -0.01em; }
h1 { font-size: 1.55rem; }
h2 { font-size: 1.12rem; }
h3 { font-size: 1rem; }
p { margin: 0; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
[hidden] { display: none !important; }
kbd {
  font-family: var(--mono); font-size: 0.72rem; padding: 1px 5px; border-radius: 5px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
}
code, .mono { font-family: var(--mono); font-size: 0.86em; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
.skip-link {
  position: fixed; left: 12px; top: -60px; z-index: 100; padding: 10px 14px;
  background: var(--accent); color: var(--accent-contrast); border-radius: 8px; font-weight: 600;
}
.skip-link:focus { top: 12px; }
.noscript { padding: 24px; text-align: center; }

.app { display: grid; grid-template-columns: var(--sidebar-w) minmax(0, 1fr); min-height: 100vh; }
.sidebar {
  position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column;
  background: var(--sidebar-bg); color: var(--sidebar-text); padding: 18px 14px 14px;
  border-right: 1px solid var(--sidebar-border); z-index: 30;
}
.brand { display: flex; align-items: center; gap: 11px; padding: 4px 8px 16px; border-bottom: 1px solid var(--sidebar-border); }
.brand-mark {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 11px;
  background: linear-gradient(140deg, #4fd1c5, #2b8a84); color: #042220; font-weight: 800; font-size: 1.1rem;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}
.brand-text { display: flex; flex-direction: column; line-height: 1.15; }
.brand-text strong { font-size: 1.02rem; letter-spacing: 0.01em; }
.brand-text small { color: var(--sidebar-muted); font-size: 0.74rem; }
.nav { flex: 1; overflow-y: auto; padding: 12px 0 8px; display: flex; flex-direction: column; gap: 2px; }
.nav-group-title {
  font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.09em; color: var(--sidebar-muted);
  padding: 12px 10px 5px; font-weight: 700;
}
.nav-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 10px; border-radius: 9px; color: var(--sidebar-text); font-size: 0.9rem;
  border: 0; background: transparent; text-align: left; width: 100%;
}
.nav-item:hover { background: rgba(255, 255, 255, 0.06); text-decoration: none; }
.nav-item[aria-current="page"] { background: var(--sidebar-active); color: #ffffff; font-weight: 600; }
.nav-item[aria-current="page"] .nav-count { background: rgba(255, 255, 255, 0.16); color: #ffffff; }
.nav-label { display: inline-flex; align-items: center; gap: 9px; min-width: 0; }
.nav-icon { width: 18px; text-align: center; opacity: 0.85; font-size: 0.95rem; }
.nav-count {
  font-size: 0.7rem; font-weight: 700; padding: 1px 7px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.09); color: var(--sidebar-muted);
}
.nav-item.nav-danger .nav-count { background: #b42318; color: #fff; }
.sidebar-foot { border-top: 1px solid var(--sidebar-border); padding-top: 12px; }
.who { display: flex; flex-direction: column; gap: 3px; padding: 2px 8px; font-size: 0.8rem; color: var(--sidebar-muted); }
.who strong { color: var(--sidebar-text); font-size: 0.86rem; overflow-wrap: anywhere; }
.who .who-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mode-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 1px 7px; border-radius: 999px;
  background: rgba(79, 209, 197, 0.16); color: #7ee3da; font-size: 0.68rem; font-weight: 700; letter-spacing: 0.03em;
}
.mode-pill.remote { background: rgba(240, 163, 107, 0.16); color: #f5bd92; }

.shell { min-width: 0; display: flex; flex-direction: column; }
.topbar {
  position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 12px;
  padding: 10px 22px; background: color-mix(in srgb, var(--bg) 82%, transparent);
  backdrop-filter: blur(10px); border-bottom: 1px solid var(--border);
}
.nav-toggle { display: none; }
.project-picker { flex: 1; min-width: 0; max-width: 340px; }
.topbar-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.palette-trigger {
  display: inline-flex; align-items: center; gap: 14px; min-width: 210px; justify-content: space-between;
  padding: 7px 10px 7px 12px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--surface); color: var(--muted); font-size: 0.85rem; box-shadow: var(--shadow);
}
.palette-trigger:hover { border-color: var(--border-strong); color: var(--text); }
.palette-icon { font-size: 1rem; line-height: 1; }
.palette-trigger-label { flex: 1; text-align: left; }
.icon-btn {
  display: inline-grid; place-items: center; min-width: 34px; height: 34px; padding: 0 8px;
  border-radius: 9px; border: 1px solid var(--border); background: var(--surface); color: var(--text);
}
.icon-btn:hover { border-color: var(--border-strong); background: var(--surface-2); text-decoration: none; }
.chip-btn {
  height: 34px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--border);
  background: var(--surface); font-size: 0.78rem; font-weight: 700; letter-spacing: 0.03em;
}
.chip-btn:hover { border-color: var(--border-strong); }
.banner {
  margin: 14px 22px 0; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--warn-soft); color: var(--warn); font-size: 0.86rem; display: flex; gap: 10px; align-items: center; flex-wrap: wrap;
}
.banner.bad { background: var(--bad-soft); color: var(--bad); }
.banner.info { background: var(--info-soft); color: var(--info); }
.view { padding: 22px 22px 56px; max-width: 1460px; width: 100%; margin: 0 auto; outline: none; }
.view:focus-visible { outline: none; }
.loading { display: flex; align-items: center; gap: 10px; color: var(--muted); padding: 40px 4px; }
.loading::before {
  content: ""; width: 16px; height: 16px; border-radius: 50%;
  border: 2px solid var(--border); border-top-color: var(--accent); animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
.page-head .eyebrow { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--accent); font-weight: 700; margin-bottom: 4px; }
.page-head .lede { color: var(--muted); margin-top: 6px; max-width: 76ch; }
.page-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.section-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 22px 0 10px; flex-wrap: wrap; }
.section-title h2 { display: flex; align-items: center; gap: 8px; }
.muted { color: var(--muted); }
.faint { color: var(--faint); }
.small { font-size: 0.82rem; }
.tiny { font-size: 0.74rem; }
.strong { font-weight: 650; }
.right { text-align: right; }
.nowrap { white-space: nowrap; }
.break { overflow-wrap: anywhere; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.stack { display: flex; flex-direction: column; gap: 12px; }
.stack-sm { display: flex; flex-direction: column; gap: 6px; }

.grid { display: grid; gap: 14px; }
.grid-kpi { grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); }
.grid-2 { grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); }
.grid-3 { grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
.grid-wide { grid-template-columns: minmax(0, 1.65fr) minmax(300px, 1fr); align-items: start; }
@media (max-width: 1040px) { .grid-wide { grid-template-columns: 1fr; } }

.card {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
  box-shadow: var(--shadow); padding: 16px; min-width: 0;
}
.card-tight { padding: 12px 14px; }
.card-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.card-header h2, .card-header h3 { font-size: 0.98rem; }
.card-sub { color: var(--muted); font-size: 0.8rem; margin-top: 2px; }
.card-link { font-size: 0.8rem; font-weight: 600; white-space: nowrap; }

.kpi { display: flex; flex-direction: column; gap: 4px; position: relative; overflow: hidden; }
.kpi .kpi-label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.07em; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.kpi .kpi-value { font-size: 1.8rem; font-weight: 750; letter-spacing: -0.02em; line-height: 1.1; }
.kpi .kpi-meta { color: var(--muted); font-size: 0.8rem; display: flex; flex-wrap: wrap; gap: 4px 10px; }
.kpi.accent { background: linear-gradient(150deg, var(--surface), var(--accent-soft)); }
.kpi.warn { background: linear-gradient(150deg, var(--surface), var(--warn-soft)); }
.kpi.bad { background: linear-gradient(150deg, var(--surface), var(--bad-soft)); }
.kpi.good { background: linear-gradient(150deg, var(--surface), var(--good-soft)); }
.kpi.clickable { cursor: pointer; }
.kpi.clickable:hover { border-color: var(--border-strong); }

.badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px;
  font-size: 0.71rem; font-weight: 700; letter-spacing: 0.02em; border: 1px solid transparent; white-space: nowrap;
  background: var(--surface-2); color: var(--muted);
}
.badge-ok { background: var(--good-soft); color: var(--good); }
.badge-warn { background: var(--warn-soft); color: var(--warn); }
.badge-bad { background: var(--bad-soft); color: var(--bad); }
.badge-info { background: var(--info-soft); color: var(--info); }
.badge-accent { background: var(--accent-soft); color: var(--accent); }
.badge-terra { background: var(--accent-2-soft); color: var(--accent-2); }
.badge-muted { background: var(--surface-2); color: var(--muted); }
.tag {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 6px;
  background: var(--surface-2); border: 1px solid var(--border); color: var(--muted); font-size: 0.73rem;
}
button.tag:hover, a.tag:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
.badge-row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 7px 13px; border-radius: 9px; border: 1px solid var(--border-strong);
  background: var(--surface); color: var(--text); font-weight: 600; font-size: 0.85rem; line-height: 1.2;
  white-space: nowrap;
}
.btn:hover { background: var(--surface-2); text-decoration: none; }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-contrast); }
.btn-primary:hover { filter: brightness(1.06); background: var(--accent); }
.btn-danger { background: var(--bad); border-color: var(--bad); color: #ffffff; }
.btn-danger:hover { filter: brightness(1.06); background: var(--bad); }
.btn-ghost { background: transparent; border-color: transparent; color: var(--muted); }
.btn-ghost:hover { background: var(--surface-2); color: var(--text); }
.btn-sm { padding: 4px 9px; font-size: 0.78rem; border-radius: 7px; }
.btn-link { border: 0; background: transparent; color: var(--accent); padding: 0; font-weight: 600; }
.btn-link:hover { text-decoration: underline; }

.select, .input, .textarea {
  width: 100%; padding: 8px 10px; border-radius: 9px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text); font-size: 0.88rem; min-height: 36px;
}
.select { padding-right: 26px; }
.input:focus, .select:focus, .textarea:focus { border-color: var(--accent); outline: 2px solid var(--accent-soft); outline-offset: 0; }
.textarea { min-height: 96px; resize: vertical; line-height: 1.5; }
.input::placeholder, .textarea::placeholder { color: var(--faint); }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field > label, .field-label { font-size: 0.78rem; font-weight: 650; color: var(--muted); }
.field .hint { font-size: 0.74rem; color: var(--faint); }
.field-check { display: inline-flex; align-items: center; gap: 7px; font-size: 0.85rem; }
.field-check input { width: 16px; height: 16px; accent-color: var(--accent); }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.form-grid .span-all { grid-column: 1 / -1; }
.form-section { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; background: var(--surface-2); }
.form-section > legend { padding: 0 6px; font-size: 0.78rem; font-weight: 700; color: var(--muted); }

.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.toolbar .input { flex: 1 1 220px; max-width: 380px; width: auto; }
.filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; }
.filters .field { flex: 0 1 178px; min-width: 128px; }
.filters .field.wide { flex: 1 1 220px; }
.filters .select, .filters .input { min-height: 34px; padding-top: 5px; padding-bottom: 5px; font-size: 0.83rem; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }

.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); margin-bottom: 14px; flex-wrap: wrap; }
.tab {
  border: 0; background: transparent; padding: 8px 12px; color: var(--muted); font-weight: 600; font-size: 0.86rem;
  border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.tab:hover { color: var(--text); }
.tab[aria-selected="true"] { color: var(--accent); border-bottom-color: var(--accent); }

.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); }
table { border-collapse: collapse; width: 100%; font-size: 0.84rem; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
th { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); background: var(--surface-2); position: sticky; top: 0; }
tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: color-mix(in srgb, var(--accent-soft) 40%, transparent); }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }

.list { display: flex; flex-direction: column; }
.list-item {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 11px 4px; border-bottom: 1px solid var(--border);
}
.list-item:last-child { border-bottom: 0; padding-bottom: 2px; }
.list-item:first-child { padding-top: 2px; }
.list-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.list-title { font-weight: 650; overflow-wrap: anywhere; }
a.list-title:hover { color: var(--accent); }
.list-meta { color: var(--muted); font-size: 0.78rem; display: flex; gap: 4px 10px; flex-wrap: wrap; align-items: center; }
.snippet { color: var(--muted); font-size: 0.84rem; overflow-wrap: anywhere; }
.list-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; justify-content: flex-end; }

.obs-row { display: flex; flex-direction: column; gap: 5px; padding: 13px 14px; border-bottom: 1px solid var(--border); }
.obs-row:last-child { border-bottom: 0; }
.obs-row:hover { background: color-mix(in srgb, var(--accent-soft) 30%, transparent); }
.obs-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.obs-title { font-weight: 650; font-size: 0.95rem; color: var(--text); overflow-wrap: anywhere; }
.obs-title:hover { color: var(--accent); text-decoration: none; }
.obs-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; color: var(--muted); font-size: 0.77rem; }

.pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
.pagination { display: flex; gap: 6px; align-items: center; }

.empty { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 34px 16px; color: var(--muted); }
.empty strong { color: var(--text); font-size: 1rem; }
.empty .empty-icon { font-size: 1.6rem; opacity: 0.65; }
.error-box {
  border: 1px solid color-mix(in srgb, var(--bad) 45%, var(--border)); background: var(--bad-soft); color: var(--bad);
  border-radius: var(--radius-sm); padding: 12px 14px; display: flex; flex-direction: column; gap: 4px;
}
.notice {
  border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
  border-radius: var(--radius-sm); padding: 10px 12px; font-size: 0.84rem; display: flex; gap: 8px; align-items: flex-start;
}
.notice.warn { background: var(--warn-soft); color: var(--warn); border-color: color-mix(in srgb, var(--warn) 30%, var(--border)); }
.notice.bad { background: var(--bad-soft); color: var(--bad); border-color: color-mix(in srgb, var(--bad) 35%, var(--border)); }
.notice.info { background: var(--info-soft); color: var(--info); border-color: color-mix(in srgb, var(--info) 25%, var(--border)); }
.notice.ok { background: var(--good-soft); color: var(--good); border-color: color-mix(in srgb, var(--good) 28%, var(--border)); }

.kv { display: grid; grid-template-columns: minmax(120px, 180px) minmax(0, 1fr); gap: 6px 14px; font-size: 0.84rem; }
.kv dt { color: var(--muted); font-weight: 600; }
.kv dd { margin: 0; overflow-wrap: anywhere; }
.pre {
  white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); font-size: 0.8rem;
  background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; margin: 0;
  max-height: 360px; overflow: auto;
}
.content-body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.62; font-size: 0.93rem; }
.prose-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
details { border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); padding: 8px 11px; }
details + details { margin-top: 7px; }
summary { cursor: pointer; font-weight: 600; font-size: 0.86rem; }
details[open] > summary { margin-bottom: 8px; }
hr { border: 0; border-top: 1px solid var(--border); margin: 14px 0; }

.bar-list { display: flex; flex-direction: column; gap: 9px; }
.bar-item { display: grid; grid-template-columns: minmax(86px, 128px) minmax(0, 1fr) 44px; align-items: center; gap: 9px; font-size: 0.82rem; }
.bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
.bar-value { text-align: right; font-variant-numeric: tabular-nums; font-weight: 650; }
.bar-track { display: block; width: 100%; height: 10px; }
.chart-wrap { width: 100%; overflow: hidden; }
.chart-svg { display: block; width: 100%; height: auto; }
.chart-legend { display: flex; flex-wrap: wrap; gap: 8px 14px; margin-top: 8px; font-size: 0.77rem; color: var(--muted); }
.legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.window-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.window-cell { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 10px; background: var(--surface-2); }
.window-cell .window-value { font-size: 1.15rem; font-weight: 700; }
.window-cell .window-label { color: var(--muted); font-size: 0.73rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
.window-cell .window-sub { color: var(--faint); font-size: 0.73rem; margin-top: 1px; }

.graph-wrap { border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); overflow: hidden; }
.graph-svg { display: block; width: 100%; height: auto; min-height: 320px; }
.graph-node { cursor: pointer; }
.graph-node:hover circle { stroke-width: 3; }
.graph-edge { stroke-width: 1.4; }
.graph-label { font-size: 10px; fill: var(--text); pointer-events: none; }
.graph-legend { display: flex; flex-wrap: wrap; gap: 10px 16px; padding: 10px 12px; font-size: 0.78rem; color: var(--muted); border-top: 1px solid var(--border); background: var(--surface); }

.diff-add { color: var(--good); }
.diff-del { color: var(--bad); }
.code-inline { background: var(--surface-2); border: 1px solid var(--border); border-radius: 5px; padding: 0 5px; font-family: var(--mono); font-size: 0.8em; }

.toasts { position: fixed; right: 16px; bottom: 16px; z-index: 80; display: flex; flex-direction: column; gap: 8px; max-width: min(420px, calc(100vw - 32px)); }
.toast {
  display: flex; align-items: flex-start; gap: 9px; background: var(--surface); border: 1px solid var(--border);
  border-left: 4px solid var(--accent); border-radius: 10px; padding: 10px 12px; box-shadow: var(--shadow-lg);
  font-size: 0.86rem; animation: toast-in 0.18s ease-out;
}
.toast.ok { border-left-color: var(--good); }
.toast.bad { border-left-color: var(--bad); }
.toast.warn { border-left-color: var(--warn); }
.toast strong { display: block; }
.toast .toast-msg { overflow-wrap: anywhere; color: var(--muted); }
@keyframes toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }

.modal, .palette {
  border: 0; padding: 0; background: transparent; max-width: none; max-height: none; width: 100%; height: 100%;
  margin: 0; color: var(--text);
}
.modal::backdrop, .palette::backdrop { background: rgba(7, 14, 18, 0.62); backdrop-filter: blur(3px); }
.modal[open], .palette[open] { display: grid; place-items: center; padding: 18px; }
.modal-card {
  width: min(640px, 100%); max-height: min(86vh, 900px); display: flex; flex-direction: column;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-lg);
  overflow: hidden;
}
.modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--border); }
.modal-head h2 { font-size: 1.05rem; }
.modal-body { padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
.modal-foot { padding: 12px 16px; border-top: 1px solid var(--border); display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; background: var(--surface-2); }
.palette-card {
  width: min(620px, 100%); align-self: start; margin-top: min(12vh, 90px);
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-lg); overflow: hidden;
}
.palette-input-row { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--border); }
.palette-input-row input { flex: 1; border: 0; background: transparent; color: var(--text); font-size: 1rem; outline: none; padding: 4px 0; }
.palette-list { list-style: none; margin: 0; padding: 6px; max-height: 52vh; overflow-y: auto; }
.palette-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 8px; cursor: pointer; font-size: 0.88rem; }
.palette-item[aria-selected="true"], .palette-item:hover { background: var(--accent-soft); }
.palette-item .palette-kind { font-size: 0.7rem; color: var(--faint); text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
.palette-foot { padding: 8px 12px; border-top: 1px solid var(--border); background: var(--surface-2); color: var(--muted); font-size: 0.75rem; display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }

.login-wrap { max-width: 520px; margin: 6vh auto 0; }
.login-card { padding: 26px; }
.login-card h1 { margin-bottom: 6px; }
.login-mark { width: 46px; height: 46px; border-radius: 13px; display: grid; place-items: center; font-weight: 800; font-size: 1.3rem; background: linear-gradient(140deg, #4fd1c5, #2b8a84); color: #042220; margin-bottom: 14px; }
.auth-locked .app { display: block; }
.auth-locked .sidebar, .auth-locked .topbar, .auth-locked .banner { display: none; }
.auth-locked .view { max-width: 760px; padding-top: 28px; }

.skill-block { display: flex; flex-direction: column; gap: 6px; }
.steps-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 5px; }
.checklist { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 5px; }
.checklist li { display: flex; gap: 7px; align-items: flex-start; font-size: 0.84rem; }
.check-icon.ok { color: var(--good); }
.check-icon.bad { color: var(--bad); }
.meter-line { display: flex; column-gap: 8px; align-items: center; flex-wrap: wrap; font-size: 0.8rem; color: var(--muted); }
.fresh-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; background: var(--good); }
.fresh-dot.stale { background: var(--warn); }
.fresh-dot.bad { background: var(--bad); }

@media (max-width: 900px) {
  .app { grid-template-columns: 1fr; }
  .sidebar {
    position: fixed; left: 0; top: 0; bottom: 0; width: min(84vw, 300px); transform: translateX(-104%);
    transition: transform 0.18s ease; box-shadow: var(--shadow-lg);
  }
  .app.sidebar-open .sidebar { transform: none; }
  .app.sidebar-open::after {
    content: ""; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); z-index: 25;
  }
  .nav-toggle { display: inline-grid; }
  .topbar { padding: 9px 12px; flex-wrap: wrap; }
  .palette-trigger { min-width: 0; width: 34px; height: 34px; padding: 0; justify-content: center; gap: 0; }
  .palette-trigger-label, .palette-trigger kbd { display: none; }
  .project-picker { min-width: 140px; }
  .view { padding: 16px 12px 48px; }
  .banner { margin: 10px 12px 0; }
  .window-row { grid-template-columns: 1fr; }
  .kv { grid-template-columns: 1fr; gap: 2px 0; }
  .kv dd { margin-bottom: 8px; }
}
@media (max-width: 520px) {
  h1 { font-size: 1.32rem; }
  .grid-kpi { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
  .modal-card { max-height: 92vh; }
  .toasts { left: 10px; right: 10px; max-width: none; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; scroll-behavior: auto !important; }
}
@media print {
  .sidebar, .topbar, .toasts, .page-actions { display: none !important; }
  .app { display: block; }
  .view { padding: 0; max-width: none; }
}

.svg-fill-accent { fill: var(--accent); }
.svg-fill-terra { fill: var(--accent-2); }
.svg-fill-info { fill: var(--info); }
.svg-fill-warn { fill: var(--warn); }
.svg-fill-muted { fill: var(--muted); }
.svg-fill-good { fill: var(--good); }
.svg-fill-bad { fill: var(--bad); }
.svg-fill-track { fill: var(--surface-3); }
.svg-grid { stroke: var(--border); stroke-width: 1; }
.svg-axis-text { fill: var(--faint); font-size: 9px; }
.legend-dot.svg-fill-accent { background: var(--accent); }
.legend-dot.svg-fill-terra { background: var(--accent-2); }
.legend-dot.svg-fill-info { background: var(--info); }
.legend-dot.svg-fill-warn { background: var(--warn); }
.legend-dot.svg-fill-muted { background: var(--muted); }
.legend-dot.svg-fill-good { background: var(--good); }
.legend-dot.svg-fill-bad { background: var(--bad); }
.node-approved { fill: var(--accent); stroke: var(--surface); stroke-width: 1.5; }
.node-draft { fill: var(--warn); stroke: var(--surface); stroke-width: 1.5; }
.node-archived { fill: var(--muted); stroke: var(--surface); stroke-width: 1.5; }
.node-private { fill: var(--accent-2); stroke: var(--surface); stroke-width: 1.5; }
.node-missing { fill: var(--surface-3); stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 3 2; }
.edge-conflict { stroke: var(--bad); stroke-opacity: 0.8; }
.edge-supersedes { stroke: var(--accent); stroke-opacity: 0.8; }
.edge-other { stroke: var(--info); stroke-opacity: 0.55; }
.edge-pending { stroke-dasharray: 4 4; }
.legend-dot.dot-approved { background: var(--accent); }
.legend-dot.dot-draft { background: var(--warn); }
.legend-dot.dot-archived { background: var(--muted); }
.legend-dot.dot-private { background: var(--accent-2); }
.legend-dot.dot-conflict { background: var(--bad); }
.legend-dot.dot-supersedes { background: var(--accent); }

button.kpi { text-align: left; font-family: inherit; color: var(--text); cursor: pointer; }
button.kpi:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.kpi-label > span[aria-hidden="true"] { font-size: 0.9rem; opacity: 0.8; }

.page-actions .select { width: auto; min-width: 112px; }
.page-actions .input { width: auto; }
`;
