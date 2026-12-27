export const DASHBOARD_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#121415"/><g fill="#eceeed"><rect x="5.500" y="7" width="3" height="18"/><rect x="10" y="7" width="3" height="8"/><rect x="19" y="7" width="3" height="8"/><rect x="23.500" y="7" width="3" height="18"/></g><rect x="14.500" y="12" width="3" height="8" fill="#ffb92e"/></svg>`;

export const DASHBOARD_HTML = `<!doctype html>
<html lang="es" data-theme="auto">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <meta name="description" content="Panel local de MemoriuM">
  <title>MemoriuM</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.ico">
  <link rel="stylesheet" href="/dashboard.css">
  <script src="/dashboard.js" defer></script>
</head>
<body class="locked">
  <a class="skip-link" href="#view">Saltar al contenido</a>
  <header class="bar">
    <a class="brand" href="#/overview" aria-label="MemoriuM, ir a Hoy">
      <svg class="mark" viewBox="0 0 27 24" width="22" height="20" aria-hidden="true" focusable="false"><rect x="2" y="3" width="3" height="18"/><rect x="7" y="3" width="3" height="8"/><rect class="mark-hot" x="12" y="8" width="3" height="8"/><rect x="17" y="3" width="3" height="8"/><rect x="22" y="3" width="3" height="18"/></svg>
      <span>MemoriuM</span>
    </a>
    <nav id="nav" class="nav" aria-label="Secciones"></nav>
    <div class="bar-tools">
      <select id="project-select" class="select" aria-label="Proyecto activo"></select>
      <button id="palette-open" class="find" type="button" aria-label="Buscar o ir a" aria-haspopup="dialog">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5"/></svg>
        <span id="palette-label">Buscar o ir a</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button id="menu-open" class="icon-btn" type="button" aria-label="Cuenta y preferencias" aria-haspopup="dialog" aria-expanded="false">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4.500a3.600 3.600 0 1 0 0 7.200 3.600 3.600 0 0 0 0-7.200zM5 19.500c.8-3.400 3.400-5 7-5s6.200 1.600 7 5"/></svg>
      </button>
    </div>
  </header>
  <main id="view" class="view" tabindex="-1"></main>
  <div id="live" class="sr-only" aria-live="polite"></div>
  <div id="toasts" class="toasts" popover="manual"></div>
  <dialog id="drawer" class="drawer" aria-labelledby="drawer-title">
    <form id="drawer-form" class="drawer-form">
      <header class="drawer-head">
        <h2 id="drawer-title" tabindex="-1"></h2>
        <button class="icon-btn" type="button" data-close aria-label="Cerrar">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>
      <div id="drawer-body" class="drawer-body"></div>
      <footer id="drawer-foot" class="drawer-foot"></footer>
    </form>
  </dialog>
  <dialog id="palette" class="palette" aria-label="Buscar o ir a">
    <input id="palette-input" type="text" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="palette-list" autocomplete="off" spellcheck="false">
    <ul id="palette-list" class="palette-list" role="listbox" aria-label="Resultados"></ul>
  </dialog>
  <dialog id="confirm" class="confirm" aria-labelledby="confirm-title"><div id="confirm-body"></div></dialog>
  <noscript><p class="noscript">El panel de MemoriuM necesita JavaScript para funcionar.</p></noscript>
</body>
</html>
`;
