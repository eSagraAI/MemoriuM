export const UI_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Memorium — curación selfhost</title>
  <link rel="stylesheet" href="/ui.css" />
</head>
<body>
  <a class="skip" href="#main-content">Saltar al contenido</a>
  <header class="topbar">
    <h1>Memorium <span class="tag">curación</span></h1>
    <p class="hint">Memoria operativa local-first · UI propia sin recursos externos · autorización en servidor</p>
  </header>

  <main id="main-content">
    <section id="login-view" class="card" hidden aria-labelledby="login-title">
      <h2 id="login-title">Iniciar sesión</h2>
      <form id="login-form" autocomplete="off">
        <label for="token-input">Token de bootstrap (mboot_…) o token de API (mrm_…)</label>
        <input id="token-input" name="token" type="password" required minlength="16" spellcheck="false" autocomplete="off" />
        <div class="row">
          <button type="submit" id="bootstrap-button">Canjear bootstrap</button>
          <button type="button" id="api-login-button" class="secondary">Entrar con token API</button>
        </div>
      </form>
      <p id="login-error" class="error" role="alert" hidden></p>
      <p class="hint">Los tokens de bootstrap son de un solo uso. Cookie de sesión HttpOnly + SameSite=Lax y token CSRF; nunca se guardan tokens en localStorage.</p>
    </section>

    <section id="app-view" hidden>
      <div class="session-bar" aria-live="polite">
        <span id="session-summary"></span>
        <button type="button" id="refresh-all-button" class="secondary">Actualizar</button>
        <button type="button" id="logout-button" class="secondary">Cerrar sesión</button>
      </div>
      <nav aria-label="Vistas de curación" class="tabs">
        <button type="button" data-view="search" aria-current="page">Búsqueda</button>
        <button type="button" data-view="skills">Skills</button>
        <button type="button" data-view="reviews">Revisión</button>
        <button type="button" data-view="approvals">Aprobaciones</button>
        <button type="button" data-view="privacy">Privacidad</button>
        <button type="button" data-view="conflicts">Conflictos</button>
        <button type="button" data-view="contexts">Contextos</button>
        <button type="button" data-view="rules">Reglas</button>
        <button type="button" data-view="ledger">Ledger</button>
        <button type="button" data-view="stats">Stats</button>
        <button type="button" data-view="settings">Ajustes</button>
        <button type="button" data-view="health">Health</button>
        <button type="button" data-view="obsidian">Obsidian/Híbrido</button>
        <button type="button" data-view="sync">Sync/Migración</button>
      </nav>
      <p id="global-status" class="hint" role="status" aria-live="polite"></p>

      <section id="view-search" class="view card" aria-labelledby="h-search">
        <h2 id="h-search">Búsqueda y detalle</h2>
        <form id="search-form" class="row wrap">
          <label for="search-query">Consulta</label>
          <input id="search-query" name="query" type="search" required aria-label="Consulta de búsqueda" />
          <label for="search-project">Proyecto (opcional)</label>
          <input id="search-project" name="project" type="text" aria-label="Proyecto" />
          <button type="submit">Buscar</button>
        </form>
        <div id="search-results" aria-live="polite"></div>
        <article id="search-detail" aria-live="polite" hidden></article>
      </section>

      <section id="view-skills" class="view card" hidden aria-labelledby="h-skills">
        <h2 id="h-skills">Árbol de skills con frescura</h2>
        <div class="row"><button type="button" id="skills-load">Cargar skills aprobadas</button></div>
        <div id="skills-tree" aria-live="polite"></div>
      </section>

      <section id="view-reviews" class="view card" hidden aria-labelledby="h-reviews">
        <h2 id="h-reviews">Cola de revisión</h2>
        <div class="row"><button type="button" id="reviews-load">Cargar cola de revisión</button></div>
        <div id="reviews-list" aria-live="polite"></div>
      </section>

      <section id="view-approvals" class="view card" hidden aria-labelledby="h-approvals">
        <h2 id="h-approvals">Aprobaciones humanas</h2>
        <div class="row"><button type="button" id="approvals-load">Cargar aprobaciones pendientes</button></div>
        <div id="approvals-list" aria-live="polite"></div>
      </section>

      <section id="view-privacy" class="view card" hidden aria-labelledby="h-privacy">
        <h2 id="h-privacy">Privacidad: previsualización redactada y decisión</h2>
        <div class="row"><button type="button" id="privacy-load">Cargar revisiones pendientes</button></div>
        <div id="privacy-list" aria-live="polite"></div>
      </section>

      <section id="view-conflicts" class="view card" hidden aria-labelledby="h-conflicts">
        <h2 id="h-conflicts">Conflictos, juicio y consolidación</h2>
        <div class="row"><button type="button" id="conflicts-load">Cargar candidatos y conflictos</button></div>
        <div id="conflicts-list" aria-live="polite"></div>
        <h3>Consolidar (previsualización + fingerprint + confirmación)</h3>
        <form id="consolidate-form" class="grid-form">
          <label for="cons-source">ID origen</label>
          <input id="cons-source" name="source_id" required />
          <label for="cons-target">ID destino</label>
          <input id="cons-target" name="target_id" required />
          <label for="cons-title">Título destino (opcional)</label>
          <input id="cons-title" name="title" />
          <label for="cons-reason">Motivo</label>
          <input id="cons-reason" name="reason" />
          <div class="row">
            <button type="submit" name="mode" value="preview">Previsualizar</button>
            <button type="button" id="cons-confirm" class="secondary" disabled>Confirmar con fingerprint</button>
          </div>
        </form>
        <div id="consolidate-output" aria-live="polite"></div>
      </section>

      <section id="view-contexts" class="view card" hidden aria-labelledby="h-contexts">
        <h2 id="h-contexts">Contextos de proyecto</h2>
        <form id="context-form" class="grid-form">
          <label for="ctx-project">Proyecto</label>
          <input id="ctx-project" name="project" required />
          <label for="ctx-name">Nombre del bundle</label>
          <input id="ctx-name" name="name" />
          <label for="ctx-goals">Objetivos (uno por línea)</label>
          <textarea id="ctx-goals" name="goals" rows="3"></textarea>
          <label for="ctx-conventions">Convenciones (una por línea)</label>
          <textarea id="ctx-conventions" name="conventions" rows="3"></textarea>
          <label for="ctx-constraints">Restricciones (una por línea)</label>
          <textarea id="ctx-constraints" name="constraints" rows="3"></textarea>
          <label for="ctx-references">Referencias (una por línea)</label>
          <textarea id="ctx-references" name="references" rows="2"></textarea>
          <div class="row"><button type="submit">Guardar contexto</button></div>
        </form>
        <div id="contexts-output" aria-live="polite"></div>
      </section>

      <section id="view-rules" class="view card" hidden aria-labelledby="h-rules">
        <h2 id="h-rules">Reglas de decisión IF/THEN</h2>
        <form id="rule-form" class="grid-form">
          <label for="rule-project">Proyecto (vacío = workspace)</label>
          <input id="rule-project" name="project" />
          <label for="rule-if">IF (situación)</label>
          <input id="rule-if" name="if_text" required />
          <label for="rule-tags">Tags (separados por coma)</label>
          <input id="rule-tags" name="if_tags" />
          <label for="rule-then">THEN</label>
          <input id="rule-then" name="then_text" required />
          <label for="rule-action">Acción</label>
          <select id="rule-action" name="action">
            <option value="apply">apply</option>
            <option value="ask">ask</option>
            <option value="refresh">refresh</option>
          </select>
          <label for="rule-priority">Prioridad</label>
          <input id="rule-priority" name="priority" type="number" value="0" />
          <div class="row"><button type="submit">Crear regla</button></div>
        </form>
        <h3>Evaluar situación</h3>
        <form id="evaluate-form" class="row wrap">
          <label for="eval-situation">Situación</label>
          <input id="eval-situation" name="situation" required />
          <label for="eval-tags">Tags</label>
          <input id="eval-tags" name="tags" />
          <label for="eval-project">Proyecto</label>
          <input id="eval-project" name="project" />
          <button type="submit">Evaluar</button>
        </form>
        <div id="evaluate-output" aria-live="polite"></div>
        <div id="rules-output" aria-live="polite"></div>
        <div id="journal-output" aria-live="polite"></div>
      </section>

      <section id="view-ledger" class="view card" hidden aria-labelledby="h-ledger">
        <h2 id="h-ledger">Ledger y no-matches</h2>
        <div class="row"><button type="button" id="ledger-load">Cargar ledger</button></div>
        <div id="ledger-list" aria-live="polite"></div>
      </section>

      <section id="view-stats" class="view card" hidden aria-labelledby="h-stats">
        <h2 id="h-stats">Estadísticas, temas débiles y retención</h2>
        <div class="row"><button type="button" id="stats-load">Cargar estadísticas</button></div>
        <div id="stats-output" aria-live="polite"></div>
      </section>

      <section id="view-settings" class="view card" hidden aria-labelledby="h-settings">
        <h2 id="h-settings">Ajustes, tokens y auditoría</h2>
        <form id="settings-form" class="grid-form">
          <label for="settings-json">Overrides de settings (JSON validado en servidor)</label>
          <textarea id="settings-json" name="overrides" rows="3" placeholder='{"assist_default_budget_bytes":4096}'></textarea>
          <div class="row"><button type="submit">Guardar ajustes</button></div>
        </form>
        <div id="settings-output" aria-live="polite"></div>
        <h3>Tokens</h3>
        <form id="token-form" class="row wrap">
          <label for="token-actor">actor_key</label>
          <input id="token-actor" name="actor_key" required />
          <label for="token-role">Rol</label>
          <select id="token-role" name="role">
            <option value="member">member</option>
            <option value="approver">approver</option>
            <option value="reader">reader</option>
            <option value="metrics">metrics</option>
            <option value="owner">owner</option>
          </select>
          <label for="token-label">Etiqueta</label>
          <input id="token-label" name="label" />
          <button type="submit">Crear token</button>
        </form>
        <div id="tokens-output" aria-live="polite"></div>
        <div class="row"><button type="button" id="audit-load">Verificar auditoría</button></div>
        <div id="audit-output" aria-live="polite"></div>
      </section>

      <section id="view-health" class="view card" hidden aria-labelledby="h-health">
        <h2 id="h-health">Health y diagnóstico</h2>
        <div class="row"><button type="button" id="health-load">Comprobar salud real</button></div>
        <pre id="health-output" aria-live="polite"></pre>
      </section>

      <section id="view-obsidian" class="view card" hidden aria-labelledby="h-obsidian">
        <h2 id="h-obsidian">Obsidian e índice híbrido</h2>
        <div class="row"><button type="button" id="hybrid-load">Estado embeddings / Obsidian</button></div>
        <div id="hybrid-output" aria-live="polite"></div>
        <form id="obsidian-export-form" class="row wrap">
          <label for="obs-vault">Ruta de bóveda</label>
          <input id="obs-vault" name="vault_path" required />
          <label for="obs-graph">Grafo</label>
          <select id="obs-graph" name="graph_config">
            <option value="preserve">preserve</option>
            <option value="force">force</option>
            <option value="skip">skip</option>
          </select>
          <button type="submit" name="mode" value="export">Exportar a memorium/</button>
          <button type="submit" name="mode" value="index">Indexar bóveda (solo lectura)</button>
        </form>
        <div id="obsidian-output" aria-live="polite"></div>
        <form id="obsidian-search-form" class="row wrap">
          <label for="obs-search">Buscar en índice de bóveda</label>
          <input id="obs-search" name="query" required />
          <button type="submit">Buscar con citas</button>
        </form>
        <div id="obsidian-search-output" aria-live="polite"></div>
      </section>

      <section id="view-sync" class="view card" hidden aria-labelledby="h-sync">
        <h2 id="h-sync">Sync, conflictos y migración</h2>
        <p class="hint">Estado de chunks Git, cola offline, batches de importación y conflictos. La resolución se registra en audit; no se sobrescribe texto en silencio.</p>
        <div class="row"><button type="button" id="sync-load">Cargar estado de sync</button></div>
        <pre id="sync-status-output" aria-live="polite"></pre>
        <div id="sync-conflicts-output" aria-live="polite"></div>
      </section>
    </section>
  </main>
  <script src="/ui.js" defer></script>
</body>
</html>
`;

export const UI_CSS = `:root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; --bg:#0f172a; --card:#111827; --line:#334155; --text:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; --button:#0284c7; --error:#f87171; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); line-height: 1.45; }
.skip { position: absolute; left: -999px; top: 0; background: #fff; color: #000; padding: 8px 12px; z-index: 10; }
.skip:focus { left: 8px; top: 8px; }
.topbar { padding: 20px clamp(12px, 3vw, 32px) 8px; }
h1 { margin: 0 0 4px; font-size: 1.5rem; }
h2 { margin: 0 0 12px; font-size: 1.15rem; }
h3 { margin: 18px 0 8px; font-size: 1rem; }
main { padding: 0 clamp(12px, 3vw, 32px) 32px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 20px; max-width: 1180px; }
.tag { font-size: .7rem; text-transform: uppercase; letter-spacing: .08em; background: #0ea5e922; color: var(--accent); border: 1px solid #0ea5e955; border-radius: 999px; padding: 2px 8px; vertical-align: middle; }
.hint { color: var(--muted); font-size: .88rem; }
label { display: block; font-size: .88rem; margin: 6px 0 2px; }
input, textarea, select { padding: 8px 10px; border-radius: 8px; border: 1px solid #475569; background: #0b1220; color: var(--text); font: inherit; max-width: 100%; }
.row { display: flex; gap: 8px; flex-wrap: wrap; align-items: end; margin: 10px 0; }
.grid-form { display: grid; grid-template-columns: minmax(140px, 200px) 1fr; gap: 6px 12px; align-items: center; max-width: 900px; }
.grid-form .row { grid-column: 1 / -1; }
button { padding: 9px 13px; border-radius: 8px; border: 1px solid #0ea5e9; background: var(--button); color: white; font: inherit; cursor: pointer; }
button.secondary, .tabs button { background: transparent; color: var(--text); border-color: var(--line); }
button[disabled] { opacity: .5; cursor: not-allowed; }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
.tabs button[aria-current="page"] { border-color: var(--accent); color: var(--accent); }
.session-bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.error { color: var(--error); }
pre { background: #0b1220; border: 1px solid var(--line); border-radius: 8px; padding: 12px; overflow: auto; font-size: .8rem; max-height: 420px; white-space: pre-wrap; }
ul.list, ol.list { list-style: none; padding-left: 0; display: grid; gap: 8px; }
.item { border: 1px solid var(--line); border-radius: 10px; padding: 10px; background: #0b1220aa; }
.badge { display: inline-block; font-size: .75rem; border: 1px solid var(--line); border-radius: 999px; padding: 1px 7px; margin-right: 6px; color: var(--muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .82rem; }
.view[hidden] { display: none !important; }
[hidden] { display: none !important; }
@media (max-width: 680px) { .grid-form { grid-template-columns: 1fr; } }
`;

export const UI_JS = `(function () {
  'use strict';
  var loginView = document.getElementById('login-view');
  var appView = document.getElementById('app-view');
  var loginForm = document.getElementById('login-form');
  var tokenInput = document.getElementById('token-input');
  var loginError = document.getElementById('login-error');
  var apiLoginButton = document.getElementById('api-login-button');
  var logoutButton = document.getElementById('logout-button');
  var refreshAllButton = document.getElementById('refresh-all-button');
  var sessionSummary = document.getElementById('session-summary');
  var globalStatus = document.getElementById('global-status');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tabs button'));
  var currentView = 'search';
  var consolidatedPreview = null;

  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split('; ') : [];
    for (var i = 0; i < parts.length; i += 1) {
      var idx = parts[i].indexOf('=');
      if (idx > 0 && parts[i].slice(0, idx) === name) return decodeURIComponent(parts[i].slice(idx + 1));
    }
    return '';
  }

  function showError(message) {
    loginError.textContent = message || '';
    loginError.hidden = !message;
  }

  function setStatus(message, isError) {
    globalStatus.textContent = message || '';
    globalStatus.className = isError ? 'error' : 'hint';
  }

  function api(method, url, body) {
    var headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    var csrf = readCookie('memorium_csrf');
    if (csrf && method !== 'GET') headers['x-memorium-csrf'] = csrf;
    return fetch(url, {
      method: method,
      credentials: 'same-origin',
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (response) {
      return response.json().catch(function () { return { ok: false }; }).then(function (payload) {
        if (!response.ok || !payload.ok) {
          var msg = payload && payload.error && payload.error.message ? payload.error.message : ('HTTP ' + response.status);
          throw new Error(msg);
        }
        return payload.data;
      });
    });
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === undefined || value === null) return;
        if (key === 'text') node.textContent = String(value);
        else if (key === 'onclick') node.addEventListener('click', value);
        else node.setAttribute(key, String(value));
      });
    }
    (children || []).forEach(function (child) {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function byId(id) { return document.getElementById(id); }
  function lines(value) {
    return (value || '').split(/\\r?\\n/).map(function (item) { return item.trim(); }).filter(Boolean);
  }
  function csv(value) {
    return (value || '').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
  }
  function showJson(target, data) {
    target.textContent = JSON.stringify(data, null, 2);
  }
  function failure(target) {
    return function (error) { setStatus(error && error.message ? error.message : 'Error', true); if (target) target.textContent = String(error && error.message ? error.message : error); };
  }

  function activate(view) {
    currentView = view;
    tabs.forEach(function (button) {
      if (button.getAttribute('data-view') === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    Array.prototype.slice.call(document.querySelectorAll('.view')).forEach(function (section) {
      section.hidden = section.id !== 'view-' + view;
    });
    loaders[view] && loaders[view]();
  }

  function renderSession(me) {
    sessionSummary.textContent = me.workspace.name + ' (' + me.workspace.slug + ') · ' + me.actor.actor_key + ' · rol ' + me.role + ' · ' + me.auth_kind;
  }

  function loadSearch() {
    var resultsNode = byId('search-results');
    clear(resultsNode);
  }
  byId('search-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var query = byId('search-query').value.trim();
    var project = byId('search-project').value.trim();
    var payload = { query: query };
    if (project) payload.project = project;
    api('POST', '/api/v1/search', payload).then(function (data) {
      var node = byId('search-results');
      clear(node);
      if (data.no_match) {
        node.appendChild(el('p', { class: 'hint', text: 'Sin memoria relevante (no_match: ' + (data.reason || 'unknown') + '). Sugerencias: ' + (data.suggested_queries || []).join(', ') }));
      }
      var list = el('ul', { class: 'list' });
      data.results.forEach(function (item) {
        var annotation = item.annotations && (item.annotations.conflict || (item.annotations.supersedes || []).join(',')) ? ' · ' + JSON.stringify(item.annotations) : '';
        var button = el('button', { type: 'button', class: 'secondary', text: item.title, onclick: function () { openObservation(item.id); } });
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: item.type }),
          el('span', { class: 'badge', text: item.scope }),
          button,
          el('div', { class: 'hint', text: item.snippet + ' · score=' + item.score + annotation })
        ]));
      });
      node.appendChild(list);
    }).catch(failure(byId('global-status')));
  });

  function openObservation(id) {
    var detail = byId('search-detail');
    detail.hidden = false;
    clear(detail);
    detail.appendChild(el('p', { class: 'hint', text: 'Cargando detalle…' }));
    api('GET', '/api/v1/observations/' + encodeURIComponent(id) + '?history=true').then(function (data) {
      clear(detail);
      var obs = data.observation;
      detail.appendChild(el('h3', { text: obs.title }));
      detail.appendChild(el('p', { class: 'hint', text: obs.id + ' · ' + obs.type + ' · ' + obs.scope + ' · ' + obs.status + ' · rev ' + obs.revision_count }));
      detail.appendChild(el('pre', { text: obs.content }));
      detail.appendChild(el('h4', { text: 'Historial (' + (data.history ? data.history.total : 0) + ')' }));
      var hist = el('ul', { class: 'list' });
      ((data.history && data.history.versions) || []).forEach(function (version) {
        hist.appendChild(el('li', { class: 'item', text: 'rev ' + version.revision + ' · ' + version.created_at + ' · ' + (version.change_reason || '') }));
      });
      detail.appendChild(hist);
      detail.appendChild(el('h4', { text: 'Relaciones (' + (data.relations || []).length + ')' }));
      var rel = el('ul', { class: 'list' });
      (data.relations || []).forEach(function (relation) {
        rel.appendChild(el('li', { class: 'item', text: relation.relation + ' [' + relation.status + '] · ' + relation.source_title + ' ↔ ' + relation.target_title + (relation.confidence !== null ? ' · confianza ' + relation.confidence : '') }));
      });
      detail.appendChild(rel);
    }).catch(failure(detail));
  }

  function loadSkills() {
    api('GET', '/api/v1/skills?include_drafts=true&limit=50').then(function (data) {
      var node = byId('skills-tree');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.results.forEach(function (skill) {
        var fresh = skill.freshness ? skill.freshness.state : (skill.needs_refresh ? 'needs_refresh' : 'fresh');
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: skill.status }),
          el('span', { class: 'badge', text: fresh }),
          el('strong', { text: skill.name }),
          el('div', { class: 'hint', text: 'v' + skill.version + ' · ' + skill.scope + ' · bloque viejo: ' + (skill.freshness ? skill.freshness.oldest_block : 'n/a') })
        ]));
      });
      node.appendChild(list);
    }).catch(failure(node));
  }

  function actionButton(label, onClick, secondary) {
    return el('button', { type: 'button', class: secondary ? 'secondary' : undefined, text: label, onclick: onClick });
  }

  function loadReviews() {
    api('GET', '/api/v1/reviews').then(function (data) {
      var node = byId('reviews-list');
      clear(node);
      node.appendChild(el('h3', { text: 'Vencidas (' + data.counts.due + ')' }));
      var due = el('ul', { class: 'list' });
      data.due.forEach(function (item) {
        due.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: item.type }),
          el('strong', { text: item.title }),
          el('div', { class: 'hint', text: item.id + ' · revisar antes de ' + (item.review_after || '-') }),
          actionButton('Refrescar (confirmar)', function () {
            api('POST', '/api/v1/reviews', { action: 'confirm', id: item.id }).then(function () { setStatus('Observación refrescada.'); loadReviews(); }).catch(failure(node));
          })
        ]));
      });
      node.appendChild(due);
      node.appendChild(el('h3', { text: 'Borradores (' + data.counts.drafts + ')' }));
      var drafts = el('ul', { class: 'list' });
      data.drafts.forEach(function (item) {
        drafts.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: item.scope }),
          el('strong', { text: item.title }),
          el('div', { class: 'hint', text: item.id + ' · ' + item.type }),
          actionButton('Aprobar', function () {
            api('POST', '/api/v1/reviews', { action: 'approve', id: item.id }).then(function () { setStatus('Borrador aprobado.'); loadReviews(); }).catch(failure(node));
          }),
          actionButton('Archivar', function () {
            api('POST', '/api/v1/reviews', { action: 'archive', id: item.id }).then(function () { setStatus('Observación archivada.'); loadReviews(); }).catch(failure(node));
          }, true)
        ]));
      });
      node.appendChild(drafts);
    }).catch(failure(byId('reviews-list')));
  }

  function loadApprovals() {
    api('GET', '/api/v1/approvals?status=pending').then(function (data) {
      var node = byId('approvals-list');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.approvals.forEach(function (approval) {
        var reason = el('input', { 'aria-label': 'Motivo para ' + approval.id, placeholder: 'Motivo' });
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: approval.entity_type }),
          el('strong', { text: approval.action + ' · ' + approval.entity_id }),
          el('div', { class: 'hint', text: 'Solicitud ' + approval.id + ' · solicitada por ' + (approval.requested_by || '-') }),
          reason,
          actionButton('Aprobar', function () {
            api('POST', '/api/v1/approvals/' + encodeURIComponent(approval.id) + '/decide', { decision: 'approve', reason: reason.value || undefined }).then(function () { setStatus('Aprobación aplicada.'); loadApprovals(); }).catch(failure(node));
          }),
          actionButton('Rechazar', function () {
            api('POST', '/api/v1/approvals/' + encodeURIComponent(approval.id) + '/decide', { decision: 'reject', reason: reason.value || 'Rechazado en UI' }).then(function () { setStatus('Aprobación rechazada.'); loadApprovals(); }).catch(failure(node));
          }, true)
        ]));
      });
      node.appendChild(list);
      if (data.approvals.length === 0) node.appendChild(el('p', { class: 'hint', text: 'Sin aprobaciones pendientes.' }));
    }).catch(failure(byId('approvals-list')));
  }

  function loadPrivacy() {
    api('GET', '/api/v1/privacy/reviews').then(function (data) {
      var node = byId('privacy-list');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.reviews.forEach(function (review) {
        var reason = el('input', { 'aria-label': 'Motivo de privacidad para ' + review.id, placeholder: 'Motivo' });
        var preview = review.redacted_preview || (review.flags && review.flags.redacted_preview) || '';
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: review.entity_type }),
          el('strong', { text: review.entity_id + ' · ' + review.status }),
          el('pre', { text: preview }),
          el('div', { class: 'hint', text: 'Flags: ' + JSON.stringify(review.flags) }),
          reason,
          actionButton('Redactar', function () {
            api('POST', '/api/v1/privacy/reviews/' + encodeURIComponent(review.id) + '/decide', { decision: 'redact', reason: reason.value || 'Redactado en UI' }).then(function () { setStatus('Revisión redactada.'); loadPrivacy(); }).catch(failure(node));
          }),
          actionButton('Conservar (con motivo)', function () {
            api('POST', '/api/v1/privacy/reviews/' + encodeURIComponent(review.id) + '/decide', { decision: 'keep', reason: reason.value || 'Revisado en UI' }).then(function () { setStatus('Contenido conservado con motivo.'); loadPrivacy(); }).catch(failure(node));
          }, true),
          actionButton('Suprimir', function () {
            api('POST', '/api/v1/privacy/reviews/' + encodeURIComponent(review.id) + '/decide', { decision: 'suppress', reason: reason.value || 'Suprimido en UI' }).then(function () { setStatus('Contenido suprimido.'); loadPrivacy(); }).catch(failure(node));
          }, true)
        ]));
      });
      node.appendChild(list);
    }).catch(failure(byId('privacy-list')));
  }

  function loadConflicts() {
    api('GET', '/api/v1/conflicts').then(function (data) {
      var node = byId('conflicts-list');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.relations.forEach(function (relation) {
        var row = el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: relation.status }),
          el('span', { class: 'badge', text: relation.relation }),
          el('strong', { text: (relation.source_title || relation.source_observation_id) + ' ↔ ' + (relation.target_title || relation.target_observation_id) }),
          el('div', { class: 'hint mono', text: 'judgment=' + (relation.judgment_id || '-') + ' · id=' + relation.id })
        ]);
        ['related', 'compatible', 'scoped', 'conflicts_with', 'supersedes', 'not_conflict'].forEach(function (kind) {
          row.appendChild(actionButton(kind, function () {
            api('POST', '/api/v1/relations/judge', { judgment_id: relation.judgment_id || undefined, relation_id: relation.id, relation: kind, confidence: 0.9, reason: 'Juzgado en UI' })
              .then(function () { setStatus('Relación juzgada como ' + kind + (kind === 'not_conflict' ? ' (suprime futuros candidatos).' : '.')); loadConflicts(); })
              .catch(failure(node));
          }, kind !== 'conflicts_with'));
        });
        list.appendChild(row);
      });
      node.appendChild(list);
      if (data.count === 0) node.appendChild(el('p', { class: 'hint', text: 'Sin conflictos ni candidatos pendientes.' }));
    }).catch(failure(byId('conflicts-list')));
  }

  byId('consolidate-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var payload = {
      source_id: byId('cons-source').value.trim(),
      target_id: byId('cons-target').value.trim(),
      title: byId('cons-title').value || undefined,
      reason: byId('cons-reason').value || undefined,
      confirm: false
    };
    api('POST', '/api/v1/consolidate', payload).then(function (data) {
      consolidatedPreview = { payload: payload, fingerprint: data.fingerprint };
      showJson(byId('consolidate-output'), data);
      byId('cons-confirm').disabled = false;
      setStatus('Previsualización lista (sin escribir). Confirma con fingerprint.');
    }).catch(failure(byId('consolidate-output')));
  });
  byId('cons-confirm').addEventListener('click', function () {
    if (!consolidatedPreview) return;
    var payload = Object.assign({}, consolidatedPreview.payload, { confirm: true, fingerprint: consolidatedPreview.fingerprint });
    api('POST', '/api/v1/consolidate', payload).then(function (data) {
      showJson(byId('consolidate-output'), data);
      byId('cons-confirm').disabled = true;
      setStatus(data.wrote ? 'Consolidación escrita.' : 'Consolidación no escrita: ' + data.reason);
    }).catch(failure(byId('consolidate-output')));
  });

  function loadContexts() {
    api('GET', '/api/v1/contexts?all_projects=true').then(function (data) {
      var node = byId('contexts-output');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.contexts.forEach(function (context) {
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: context.status }),
          el('strong', { text: context.name + ' v' + context.version + ' · ' + (context.project || 'workspace') }),
          el('div', { class: 'hint', text: 'Objetivos: ' + context.goals.join('; ') + ' · Convenciones: ' + context.conventions.join('; ') })
        ]));
      });
      node.appendChild(list);
    }).catch(failure(byId('contexts-output')));
  }
  byId('context-form').addEventListener('submit', function (event) {
    event.preventDefault();
    api('POST', '/api/v1/contexts', {
      project: byId('ctx-project').value.trim(),
      name: byId('ctx-name').value || undefined,
      goals: lines(byId('ctx-goals').value),
      conventions: lines(byId('ctx-conventions').value),
      constraints: lines(byId('ctx-constraints').value),
      references: lines(byId('ctx-references').value)
    }).then(function (data) {
      showJson(byId('contexts-output'), data);
      setStatus(data.approval_required ? 'Contexto guardado en borrador: requiere aprobación.' : 'Contexto guardado y aprobado.');
      loadContexts();
    }).catch(failure(byId('contexts-output')));
  });

  function loadRules() {
    api('GET', '/api/v1/decision-rules?all_projects=true').then(function (data) {
      var node = byId('rules-output');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.rules.forEach(function (rule) {
        var row = el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: rule.status }),
          el('span', { class: 'badge', text: rule.action }),
          el('strong', { text: 'IF ' + rule.if_text + ' THEN ' + rule.then_text }),
          el('div', { class: 'hint', text: 'prioridad ' + rule.priority + ' · ' + (rule.project || 'workspace') + ' · id ' + rule.id })
        ]);
        if (rule.status === 'draft') {
          row.appendChild(actionButton('Aprobar regla', function () {
            api('POST', '/api/v1/decision-rules/' + encodeURIComponent(rule.id) + '/decide', { decision: 'approve' }).then(function () { setStatus('Regla aprobada.'); loadRules(); }).catch(failure(node));
          }));
        }
        if (rule.status !== 'deprecated') {
          row.appendChild(actionButton('Deprecar', function () {
            api('POST', '/api/v1/decision-rules/' + encodeURIComponent(rule.id) + '/decide', { decision: 'deprecate', reason: 'Deprecada en UI' }).then(function () { setStatus('Regla deprecada.'); loadRules(); }).catch(failure(node));
          }, true));
        }
        list.appendChild(row);
      });
      node.appendChild(list);
    }).catch(function () {});
    api('GET', '/api/v1/decisions/journal?limit=20').then(function (data) {
      showJson(byId('journal-output'), data);
    }).catch(function () {});
  }
  byId('rule-form').addEventListener('submit', function (event) {
    event.preventDefault();
    api('POST', '/api/v1/decision-rules', {
      project: byId('rule-project').value.trim() || undefined,
      if_text: byId('rule-if').value.trim(),
      if_tags: csv(byId('rule-tags').value),
      then_text: byId('rule-then').value.trim(),
      action: byId('rule-action').value,
      priority: Number(byId('rule-priority').value || 0)
    }).then(function (data) {
      setStatus(data.approval_required ? 'Regla en borrador: requiere aprobación.' : 'Regla creada y aprobada.');
      loadRules();
    }).catch(failure(byId('rules-output')));
  });
  byId('evaluate-form').addEventListener('submit', function (event) {
    event.preventDefault();
    api('POST', '/api/v1/decisions/evaluate', {
      situation: byId('eval-situation').value.trim(),
      tags: csv(byId('eval-tags').value),
      project: byId('eval-project').value.trim() || undefined
    }).then(function (data) {
      showJson(byId('evaluate-output'), data);
      setStatus('Evaluación registrada: ' + data.action);
      loadRules();
    }).catch(failure(byId('evaluate-output')));
  });

  function loadLedger() {
    api('GET', '/api/v1/ledger?limit=100').then(function (data) {
      var node = byId('ledger-list');
      clear(node);
      var list = el('ul', { class: 'list' });
      data.events.forEach(function (event) {
        list.appendChild(el('li', { class: 'item' }, [
          el('span', { class: 'badge', text: event.event_type }),
          el('strong', { text: event.entity_type ? event.entity_type + ' ' + (event.entity_id || '') : 'evento' }),
          el('div', { class: 'hint mono', text: event.ts + ' · query=' + (event.query_hash || '-') + ' · ' + JSON.stringify(event.metadata) })
        ]));
      });
      node.appendChild(list);
    }).catch(failure(byId('ledger-list')));
  }

  function loadStats() {
    api('GET', '/api/v1/stats').then(function (data) {
      showJson(byId('stats-output'), data);
    }).catch(failure(byId('stats-output')));
  }

  function loadSettings() {
    api('GET', '/api/v1/tokens').then(function (data) { showJson(byId('tokens-output'), data); }).catch(function () {});
    api('GET', '/api/v1/audit?verify=true').then(function (data) { showJson(byId('audit-output'), data); }).catch(function () {});
  }
  byId('settings-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var raw = byId('settings-json').value.trim();
    if (!raw) return;
    try {
      api('PATCH', '/api/v1/workspaces/settings', { overrides: JSON.parse(raw) }).then(function (data) {
        showJson(byId('settings-output'), data);
        setStatus('Ajustes actualizados.');
      }).catch(failure(byId('settings-output')));
    } catch (error) {
      setStatus('JSON inválido en ajustes.', true);
    }
  });
  byId('token-form').addEventListener('submit', function (event) {
    event.preventDefault();
    api('POST', '/api/v1/tokens', {
      actor_key: byId('token-actor').value.trim(),
      role: byId('token-role').value,
      label: byId('token-label').value || undefined
    }).then(function (data) {
      showJson(byId('tokens-output'), data);
      setStatus('Token creado: el secreto se muestra una sola vez.');
    }).catch(failure(byId('tokens-output')));
  });
  byId('audit-load').addEventListener('click', function () {
    api('GET', '/api/v1/audit?verify=true').then(function (data) { showJson(byId('audit-output'), data); }).catch(failure(byId('audit-output')));
  });

  function loadHealth() {
    api('GET', '/api/v1/health').then(function (data) { showJson(byId('health-output'), data); }).catch(failure(byId('health-output')));
  }

  function loadObsidian() {
    api('GET', '/api/v1/embeddings/status').then(function (emb) {
      return api('GET', '/api/v1/obsidian/status').then(function (obs) {
        showJson(byId('hybrid-output'), { embeddings: emb, obsidian: obs });
      });
    }).catch(failure(byId('hybrid-output')));
  }
  byId('obsidian-export-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var submitter = event.submitter;
    var mode = submitter && submitter.value ? submitter.value : 'export';
    var vault = byId('obs-vault').value.trim();
    var request = mode === 'index'
      ? api('POST', '/api/v1/obsidian/index', { vault_path: vault })
      : api('POST', '/api/v1/obsidian/export', { vault_path: vault, graph_config: byId('obs-graph').value });
    request.then(function (data) {
      showJson(byId('obsidian-output'), data);
      setStatus(mode === 'index' ? 'Bóveda indexada en solo lectura.' : 'Exportación Obsidian completada.');
      loadObsidian();
    }).catch(failure(byId('obsidian-output')));
  });
  byId('obsidian-search-form').addEventListener('submit', function (event) {
    event.preventDefault();
    api('POST', '/api/v1/obsidian/search', { query: byId('obs-search').value.trim() }).then(function (data) {
      showJson(byId('obsidian-search-output'), data);
    }).catch(failure(byId('obsidian-search-output')));
  });

  var loaders = {
    search: loadSearch,
    skills: loadSkills,
    reviews: loadReviews,
    approvals: loadApprovals,
    privacy: loadPrivacy,
    conflicts: loadConflicts,
    contexts: loadContexts,
    rules: loadRules,
    ledger: loadLedger,
    stats: loadStats,
    settings: loadSettings,
    health: loadHealth,
    obsidian: loadObsidian,
    sync: loadSync
  };

  function loadSync() {
    var statusNode = byId('sync-status-output');
    var conflictsNode = byId('sync-conflicts-output');
    clear(conflictsNode);
    api('GET', '/api/v1/sync/status').then(function (data) {
      statusNode.textContent = JSON.stringify({
        node_id: data.node_id,
        manifest_entries: data.manifest_entries,
        pending_chunks: data.pending_chunks,
        applied_chunks: data.applied_chunks,
        rejected_chunks: data.rejected_chunks,
        corrupt_chunks: data.corrupt_chunks,
        conflicts_open: data.conflicts_open,
        queue: data.queue,
        import_batches: data.import_batches
      }, null, 2);
      return api('GET', '/api/v1/migrations/batches').catch(function () { return { batches: [] }; });
    }).then(function (batchesData) {
      var batches = (batchesData && batchesData.batches) || [];
      statusNode.textContent += '\\nMigraciones/batches: ' + batches.length + (batches.length ? '\\n' + batches.map(function (b) {
        return '- ' + b.id + ' · ' + b.kind + ' · ' + b.status + ' · sombra=' + b.shadow;
      }).join('\\n') : '');
    }).catch(failure(statusNode));
    api('GET', '/api/v1/sync/conflicts?status=open').then(function (data) {
      var list = el('ul', { class: 'list' });
      if ((data.conflicts || []).length === 0) {
        conflictsNode.appendChild(el('p', { class: 'hint', text: 'Sin conflictos de sync abiertos.' }));
        return;
      }
      data.conflicts.forEach(function (item) {
        var li = el('li', {});
        li.appendChild(el('div', { class: 'hint', text: item.id + ' · ' + item.kind + ' · ' + item.entity + ':' + item.entity_id }));
        var row = el('div', { class: 'row wrap' });
        ['keep_local', 'take_remote', 'dismissed'].forEach(function (resolution) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = resolution === 'take_remote' ? '' : 'secondary';
          button.textContent = resolution === 'keep_local' ? 'Conservar local' : resolution === 'take_remote' ? 'Aceptar remoto' : 'Descartar';
          button.addEventListener('click', function () {
            api('POST', '/api/v1/sync/conflicts/' + encodeURIComponent(item.id) + '/resolve', { resolution: resolution })
              .then(function () { setStatus('Conflicto ' + item.id + ' resuelto: ' + resolution + '.'); loadSync(); })
              .catch(failure(conflictsNode));
          });
          row.appendChild(button);
        });
        li.appendChild(row);
        list.appendChild(li);
      });
      conflictsNode.appendChild(list);
    }).catch(failure(conflictsNode));
  }

  function loadSession() {
    return fetch('/api/v1/me', { credentials: 'same-origin' }).then(function (response) {
      if (response.status === 401) return null;
      return response.json().then(function (payload) { return payload.ok ? payload.data : null; });
    }).then(function (me) {
      if (!me) {
        loginView.hidden = false;
        appView.hidden = true;
        return;
      }
      loginView.hidden = true;
      appView.hidden = false;
      renderSession(me);
      activate(currentView);
      return loadHealth();
    }).catch(function () {
      loginView.hidden = false;
      appView.hidden = true;
    });
  }

  function submitLogin(kind) {
    var token = tokenInput.value.trim();
    if (!token) { showError('Introduce un token.'); return; }
    showError('');
    var url = kind === 'bootstrap' ? '/api/v1/auth/bootstrap' : '/api/v1/auth/login';
    api('POST', url, { token: token }).then(function () {
      tokenInput.value = '';
      return loadSession();
    }).catch(function (error) { showError(error && error.message ? error.message : 'No se pudo iniciar sesión.'); });
  }

  loginForm.addEventListener('submit', function (event) { event.preventDefault(); submitLogin('bootstrap'); });
  apiLoginButton.addEventListener('click', function () { submitLogin('api'); });
  logoutButton.addEventListener('click', function () {
    api('POST', '/api/v1/auth/logout', {}).catch(function () {}).then(function () { return loadSession(); });
  });
  byId('sync-load').addEventListener('click', loadSync);
  refreshAllButton.addEventListener('click', function () { loaders[currentView] && loaders[currentView](); });
  tabs.forEach(function (button) {
    button.addEventListener('click', function () { activate(button.getAttribute('data-view')); });
  });
  loadSession();
})();
`;
