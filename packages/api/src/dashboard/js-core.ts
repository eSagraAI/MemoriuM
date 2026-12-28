export const JS_CORE = String.raw`
const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');
const LANG_KEY = 'memorium.dashboard.lang';
const THEME_KEY = 'memorium.dashboard.theme';
const PROJECT_KEY = 'memorium.dashboard.project';

const state = {
  lang: 'es', theme: 'auto', project: '', projectScoped: false,
  me: null, overview: null, projects: [], inbox: null, countsAt: 0,
  route: { name: 'overview', id: '', query: new URLSearchParams() },
  seq: 0, painted: 0, force: false, sectionKey: '',
  recent: { key: '', at: 0, rows: [] }, paletteSkills: [], paletteLoad: 0, leases: {},
  paletteItems: [], paletteIndex: 0, chord: 0, spectrumSeen: false
};

function msg(text) { return text; }
function t(es, vars) {
  let out = state.lang === 'en' && Object.prototype.hasOwnProperty.call(EN, es) ? EN[es] : es;
  if (vars) Object.keys(vars).forEach(function (key) { out = out.split('{' + key + '}').join(String(vars[key])); });
  return out;
}
function tn(count, one, many) { return Number(count) === 1 ? one : many; }
function readStore(key, fallback) {
  try { const value = window.localStorage.getItem(key); return value === null ? fallback : value; }
  catch (err) { return fallback; }
}
function writeStore(key, value) {
  try { window.localStorage.setItem(key, value); return true; } catch (err) { return false; }
}
function byId(id) { return document.getElementById(id); }

function applyAttrs(node, attrs) {
  if (!attrs) return;
  Object.keys(attrs).forEach(function (key) {
    const value = attrs[key];
    if (value === undefined || value === null || value === false) return;
    if (key === 'class') node.setAttribute('class', String(value));
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'on') Object.keys(value).forEach(function (name) { node.addEventListener(name, value[name]); });
    else if (key === 'vars') Object.keys(value).forEach(function (name) { node.style.setProperty(name, String(value[name])); });
    else if (key === 'aria' || key === 'data') Object.keys(value).forEach(function (name) {
      if (value[name] !== undefined && value[name] !== null) node.setAttribute(key + '-' + name, String(value[name]));
    });
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'readOnly' || key === 'selected' || key === 'open') node[key] = value;
    else if (key === 'for') node.htmlFor = String(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  });
}
function append(node, children) {
  children.forEach(function (child) {
    if (child === undefined || child === null || child === false || child === '') return;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  });
  return node;
}
function el(tag, attrs) {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  return append(node, Array.prototype.slice.call(arguments, 2));
}
function svg(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  applyAttrs(node, attrs);
  return append(node, Array.prototype.slice.call(arguments, 2));
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }
function put(node) { clear(node); return append(node, Array.prototype.slice.call(arguments, 1)); }

function locale() { return state.lang === 'en' ? 'en-US' : 'es-ES'; }
function validDate(iso) { if (!iso) return null; const d = new Date(iso); return isNaN(d.getTime()) ? null : d; }
function fmtDate(iso) {
  const d = validDate(iso);
  if (!d) return iso ? String(iso) : '—';
  const opts = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleString(locale(), opts);
}
function fmtDay(iso) {
  const d = validDate(iso);
  if (!d) return iso ? String(iso) : '—';
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(locale(), opts);
}
function fmtAgo(iso) {
  const d = validDate(iso);
  if (!d) return iso ? String(iso) : '—';
  const seconds = Math.round((d.getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
  if (abs < 60) return seconds <= 0 ? t('ahora mismo') : rtf.format(seconds, 'second');
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), 'day');
  return fmtDay(iso);
}
function timeNode(iso) {
  const d = validDate(iso);
  return d ? el('time', { datetime: d.toISOString(), title: fmtDate(iso), text: fmtAgo(iso) }) : el('span', { text: '—' });
}
function fmtNumber(n) { return Number(n || 0).toLocaleString(locale()); }
function fmtBytes(value) {
  const n = Number(value || 0);
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
function fmtDays(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1 / 1440) return t('menos de 1 min');
  const minutes = Math.round(n * 1440);
  if (minutes < 1) return t('menos de 1 min');
  if (minutes < 60) return t('{n} min', { n: fmtNumber(minutes) });
  const hours = Math.round(n * 24);
  if (hours < 24) return t('{n} h', { n: fmtNumber(hours) });
  const rounded = Math.round(n);
  return rounded <= 1 ? t('Un día') : t('{n} días', { n: fmtNumber(rounded) });
}
function shortId(id) {
  const s = String(id || '—');
  return s.length > 18 ? s.slice(0, 8) + '…' + s.slice(-5) : s;
}
function splitLines(text) { return String(text || '').split('\n').map(function (line) { return line.trim(); }).filter(Boolean); }
function splitCsv(text) { return String(text || '').split(',').map(function (part) { return part.trim(); }).filter(Boolean); }
function pretty(value) { try { return JSON.stringify(value, null, 2); } catch (err) { return String(value); } }
function previewText(value) { return value && typeof value === 'object' && 'text' in value ? String(value.text || '') : String(value === null || value === undefined ? '' : value); }
function readCookie(name) {
  const found = document.cookie.split(';').map(function (part) { return part.trim(); }).find(function (part) { return part.indexOf(name + '=') === 0; });
  if (!found) return '';
  const raw = found.slice(name.length + 1);
  try { return decodeURIComponent(raw); } catch (err) { return raw; }
}
function roleIs() { return !!state.me && Array.prototype.indexOf.call(arguments, state.me.role) !== -1; }
function canWrite() { return roleIs('owner', 'approver', 'member'); }
function canApprove() { return roleIs('owner', 'approver'); }
function isOwner() { return roleIs('owner'); }
function canRead() { return !roleIs('metrics'); }
function isLocalMode() { return !!(state.overview && state.overview.local_device_mode); }
function isWide() { return window.matchMedia('(min-width: 960px)').matches; }
function calm() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

function buildQuery(params) {
  const query = new URLSearchParams();
  Object.keys(params || {}).forEach(function (key) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  });
  const s = query.toString();
  return s ? '?' + s : '';
}
function scoped(extra) {
  const out = Object.assign({}, extra || {});
  if (state.project) out.project = state.project;
  else if (!state.projectScoped) out.all_projects = 'true';
  return out;
}

async function api(path, options) {
  const opts = options || {};
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { accept: 'application/json' };
  const request = { method: method, headers: headers, credentials: 'same-origin' };
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    request.body = JSON.stringify(opts.body);
  }
  if (method !== 'GET') {
    const csrf = readCookie('memorium_csrf');
    if (csrf) headers['x-memorium-csrf'] = csrf;
  }
  let response;
  try { response = await fetch(path, request); }
  catch (err) {
    const offline = new Error(t('El panel ha perdido la conexión con MemoriuM.'));
    offline.code = 'network_error';
    offline.remediation = t('Comprueba que "memorium dashboard" o "memorium serve" siga en marcha y vuelve a intentarlo.');
    throw offline;
  }
  const raw = await response.text();
  let payload = null;
  if (raw) { try { payload = JSON.parse(raw); } catch (err) { payload = null; } }
  if (opts.lenient && payload && payload.data) return payload.data;
  if (!response.ok || (payload && payload.ok === false)) {
    const error = (payload && payload.error) || {};
    const wrapped = new Error(error.message || t('El servidor ha devuelto un error inesperado.'));
    wrapped.code = error.code || 'http_' + response.status;
    wrapped.remediation = error.remediation || '';
    wrapped.details = error.details;
    wrapped.status = response.status;
    if (response.status === 401 && !opts.quiet401) handleUnauthorized();
    throw wrapped;
  }
  return payload ? payload.data : null;
}
function post(path, body) { return api(path, { method: 'POST', body: body || {} }); }
async function settle(promise) {
  try { return { ok: true, value: await promise }; } catch (err) { return { ok: false, error: err }; }
}

const SECTIONS = [
  { key: 'today', label: msg('Hoy'), route: 'overview', tabs: [{ route: 'overview', label: msg('Hoy') }] },
  { key: 'inbox', label: msg('Bandeja'), route: 'inbox', allow: canRead, tabs: [
    { route: 'inbox', label: msg('Pendiente') },
    { route: 'automation', label: msg('Automatización') },
    { route: 'approvals', label: msg('Aprobaciones'), allow: canApprove, apart: true },
    { route: 'privacy', label: msg('Privacidad'), allow: canApprove },
    { route: 'conflicts', label: msg('Conflictos') },
    { route: 'review', label: msg('Revisión') }
  ] },
  { key: 'memory', label: msg('Memoria'), route: 'observations', allow: canRead, tabs: [
    { route: 'observations', label: msg('Memorias') },
    { route: 'sessions', label: msg('Sesiones') },
    { route: 'projects', label: msg('Proyectos') },
    { route: 'graph', label: msg('Grafo') },
    { route: 'prompts', label: msg('Prompts'), allow: canApprove },
    { route: 'assist', label: msg('Asistencia') }
  ] },
  { key: 'skills', label: msg('Skills y reglas'), short: msg('Skills'), route: 'skills', allow: canRead, tabs: [
    { route: 'skills', label: msg('Skills') },
    { route: 'skill-tree', label: msg('Árbol') },
    { route: 'contexts', label: msg('Contextos') },
    { route: 'decisions', label: msg('Reglas') }
  ] },
  { key: 'system', label: msg('Sistema'), route: 'system', tabs: [
    { route: 'system', label: msg('Estado') },
    { route: 'sync', label: msg('Sincronización'), allow: canRead },
    { route: 'value', label: msg('Valor'), allow: canRead },
    { route: 'ledger', label: msg('Actividad'), allow: canApprove },
    { route: 'audit', label: msg('Auditoría'), allow: canApprove },
    { route: 'access', label: msg('Acceso'), allow: isOwner },
    { route: 'data', label: msg('Datos'), allow: canApprove },
    { route: 'settings', label: msg('Ajustes') }
  ] }
];
function visibleSections() { return SECTIONS.filter(function (section) { return !section.allow || section.allow(); }); }
function visibleTabs(section) { return section.tabs.filter(function (tab) { return !tab.allow || tab.allow(); }); }
function sectionOf(route) {
  return SECTIONS.find(function (section) { return section.tabs.some(function (tab) { return tab.route === route; }); }) || SECTIONS[0];
}

const VIEWS = {
  overview: viewToday, inbox: viewInbox, automation: viewAutomation, approvals: viewApprovals, privacy: viewPrivacy,
  conflicts: viewConflicts, review: viewReview, observations: viewObservations, sessions: viewSessions,
  projects: viewProjects, graph: viewGraph, prompts: viewPrompts, assist: viewAssist, skills: viewSkills,
  'skill-tree': viewSkillTree,
  contexts: viewContexts, decisions: viewDecisions, system: viewSystem, sync: viewSync, ledger: viewLedger,
  value: viewValue, audit: viewAudit, access: viewAccess, data: viewData, settings: viewSettings
};

function parseHash() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  const cut = raw.indexOf('?');
  const parts = (cut === -1 ? raw : raw.slice(0, cut)).split('/').filter(Boolean);
  const query = new URLSearchParams(cut === -1 ? '' : raw.slice(cut + 1));
  let name = parts[0] || 'overview';
  if (name === 'view') name = 'overview';
  if (name === 'search') name = 'observations';
  let id = parts.slice(1).join('/');
  try { id = decodeURIComponent(id); } catch (err) { id = parts.slice(1).join('/'); }
  return { name: name, id: id, query: query };
}
function hrefTo(name, id, params) { return '#/' + name + (id ? '/' + encodeURIComponent(id) : '') + buildQuery(params); }
function hrefKeep(name, id) { return '#/' + name + (id ? '/' + encodeURIComponent(id) : '') + (state.route.name === name && state.route.query.toString() ? '?' + state.route.query.toString() : ''); }
function go(hash) { if (location.hash === hash) reload(); else location.hash = hash; }
function setQuery(patch, keepId) {
  const next = {};
  state.route.query.forEach(function (value, key) { next[key] = value; });
  Object.assign(next, patch);
  history.replaceState(null, '', hrefTo(state.route.name, keepId ? state.route.id : '', next));
  renderRoute();
}
function reload() { state.force = true; return renderRoute(); }
function isCurrent(seq) { return seq === state.seq; }

async function renderRoute() {
  if (!state.me) { renderLogin(); return; }
  const route = parseHash();
  const changed = route.name !== state.route.name;
  state.route = route;
  const seq = ++state.seq;
  const section = sectionOf(route.name);
  const tab = section.tabs.find(function (entry) { return entry.route === route.name; });
  renderNav();
  closeMenu();
  document.title = (tab ? t(tab.label) + ' · ' : '') + 'MemoriuM';
  if (changed) window.scrollTo(0, 0);
  const view = byId('view');
  if (!VIEWS[route.name]) {
    paint(seq, [el('h1', { class: 'sr-only', text: t('Esta página no existe') }), blank(t('Esta página no existe'), t('Puede que el enlace sea antiguo o esté incompleto.'), linkButton(t('Ir a Hoy'), '#/overview', 'primary'))]);
    return;
  }
  if ((section.allow && !section.allow()) || (tab && tab.allow && !tab.allow())) {
    paint(seq, [pageHead(), blank(t('Tu rol no tiene acceso a esta sección'), t('Pide a un owner que amplíe tus permisos si la necesitas.'))]);
    return;
  }
  const waiting = window.setTimeout(function () {
    if (isCurrent(seq) && state.painted !== seq) put(view, route.name === 'overview' ? null : pageHead(), skeleton(6));
  }, 140);
  try {
    await VIEWS[route.name](route, seq);
    if (changed && isCurrent(seq) && tab) announce(t(tab.label));
  } catch (err) {
    if (!isCurrent(seq) || (err && err.status === 401)) return;
    paint(seq, [route.name === 'overview' ? null : pageHead(), errorBox(err, reload)]);
  } finally {
    window.clearTimeout(waiting);
    if (isCurrent(seq)) state.force = false;
  }
}
function paint(seq, content) {
  if (!isCurrent(seq)) return false;
  state.painted = seq;
  put(byId('view'), content);
  return true;
}

function pageHead(actions) {
  const section = sectionOf(state.route.name);
  const tabs = visibleTabs(section);
  const current = section.tabs.find(function (tab) { return tab.route === state.route.name; });
  const nav = el('nav', { class: 'tabs', aria: { label: t(section.label) } }, tabs.map(function (tab) {
    const count = state.inbox && tab.route === 'inbox' ? state.inbox.waiting : 0;
    return el('a', { class: 'tab' + (tab.apart ? ' tab-apart' : ''), href: '#/' + tab.route, 'aria-current': tab.route === state.route.name ? 'page' : null },
      t(tab.label), count ? el('span', { class: 'count', text: fmtNumber(count) }) : null);
  }));
  const head = el('header', { class: 'page-head' }, el('h1', { class: 'sr-only', text: current ? t(current.label) : 'MemoriuM' }), nav,
    actions && actions.length ? el('div', { class: 'page-actions' }, actions) : null);
  window.requestAnimationFrame(function () {
    const active = nav.querySelector('[aria-current]');
    if (active && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = active.offsetLeft - 24;
  });
  return head;
}

async function splitView(seq, opts) {
  const view = byId('view');
  const route = state.route;
  const key = [route.name, route.query.toString(), state.project, state.lang].join('|');
  const paneNow = view.querySelector('[data-split]');
  const same = !!paneNow && paneNow.getAttribute('data-split') === key;
  const listTop = same ? paneNow.querySelector('.pane-list').scrollTop : 0;
  let split = same && !state.force ? paneNow : null;
  let first = split ? split.getAttribute('data-first') || '' : '';
  if (!split) {
    const list = el('section', { class: 'pane pane-list', aria: { label: opts.listLabel } });
    split = el('div', { class: 'split', 'data-split': key }, list, el('section', { class: 'pane pane-detail', aria: { label: opts.detailLabel } }));
    const loaded = opts.list();
    const early = await Promise.race([loaded.then(function () { return true; }), new Promise(function (resolve) { window.setTimeout(function () { resolve(false); }, 140); })]);
    if (!isCurrent(seq)) return;
    if (!early) { put(list, skeleton(7)); split.classList.toggle('has-detail', !!route.id); paint(seq, [pageHead(opts.actions), split]); }
    const result = await loaded;
    if (!isCurrent(seq)) return;
    put(list, result.nodes);
    first = result.first || '';
    split.setAttribute('data-first', first);
    if (early) paint(seq, [pageHead(opts.actions), split]);
    list.scrollTop = listTop;
  }
  state.painted = seq;
  const chosen = route.id || (isWide() ? first : '');
  split.classList.toggle('has-detail', !!route.id);
  split.querySelectorAll('.row').forEach(function (row) {
    if (row.getAttribute('data-id') === chosen) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
  });
  const pane = split.querySelector('.pane-detail');
  if (!chosen) { put(pane, opts.blank || null); return; }
  const slow = window.setTimeout(function () { if (isCurrent(seq)) put(pane, skeleton(5)); }, 140);
  try {
    const nodes = await opts.detail(chosen);
    if (!isCurrent(seq)) return;
    put(pane, el('a', { class: 'back', href: hrefKeep(route.name, '') }, icon('back'), t('Volver a la lista')), el('div', { class: 'enter' }, nodes));
    pane.scrollTop = 0;
    if (!isWide()) window.scrollTo(0, 0);
  } catch (err) {
    if (!isCurrent(seq)) return;
    put(pane, el('a', { class: 'back', href: hrefKeep(route.name, '') }, icon('back'), t('Volver a la lista')), errorBox(err, reload));
  } finally { window.clearTimeout(slow); }
}

function handleUnauthorized() {
  if (!state.me) return;
  state.me = null;
  toast(t('Tu sesión ha caducado.'), 'warn');
  renderLogin();
}
function applyTheme() { document.documentElement.setAttribute('data-theme', state.theme); }
function setTheme(theme, origin) {
  const change = function () { state.theme = theme; writeStore(THEME_KEY, theme); applyTheme(); };
  if (!document.startViewTransition || calm()) { change(); return; }
  const box = origin && origin.getBoundingClientRect ? origin.getBoundingClientRect() : { left: window.innerWidth - 40, top: 30, width: 0, height: 0 };
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = document.startViewTransition(change);
  transition.ready.then(function () {
    document.documentElement.animate({ clipPath: ['circle(0 at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] }, { duration: 420, easing: 'cubic-bezier(.2,.7,.2,1)', pseudoElement: '::view-transition-new(root)' });
  }).catch(function () { return null; });
}
function setLang(lang) {
  state.lang = lang === 'en' ? 'en' : 'es';
  writeStore(LANG_KEY, state.lang);
  renderShell();
  if (state.me) reload(); else renderLogin();
}
function setProject(name) {
  state.project = name || '';
  writeStore(PROJECT_KEY, state.project);
  refreshCounts().then(renderShell);
  if (state.route.id) go('#/' + state.route.name); else reload();
}

function renderNav() {
  const nav = byId('nav');
  const active = sectionOf(state.route.name).key;
  put(nav, visibleSections().map(function (section) {
    const count = section.key === 'inbox' && state.inbox ? state.inbox.waiting : 0;
    return el('a', { class: 'nav-item', href: '#/' + section.route, 'aria-current': section.key === active ? 'page' : null },
      icon(section.key), el('span', { class: 'nav-full', text: t(section.label) }), el('span', { class: 'nav-short', text: t(section.short || section.label) }),
      count ? el('span', { class: 'count', 'aria-label': t('{n} pendientes', { n: count }), text: count > 99 ? '99+' : fmtNumber(count) }) : null);
  }));
}
function renderProjectSelect() {
  const select = byId('project-select');
  clear(select);
  if (!state.projectScoped) select.appendChild(el('option', { value: '', text: t('Todos los proyectos') }));
  const names = state.projects.map(function (project) { return project.name; });
  names.forEach(function (name) { select.appendChild(el('option', { value: name, text: name })); });
  if (state.project && names.indexOf(state.project) === -1) select.appendChild(el('option', { value: state.project, text: t('{name} (no encontrado)', { name: state.project }) }));
  select.value = state.project;
}
function renderShell() {
  document.documentElement.lang = state.lang;
  document.querySelector('.skip-link').textContent = t('Saltar al contenido');
  document.querySelector('.brand').setAttribute('aria-label', t('MemoriuM, ir a Hoy'));
  byId('nav').setAttribute('aria-label', t('Secciones'));
  byId('project-select').setAttribute('aria-label', t('Proyecto activo'));
  byId('palette-open').setAttribute('aria-label', t('Buscar o ir a'));
  byId('palette-label').textContent = t('Buscar o ir a');
  byId('menu-open').setAttribute('aria-label', t('Cuenta y preferencias'));
  byId('palette').setAttribute('aria-label', t('Buscar o ir a'));
  byId('palette-input').placeholder = t('Busca una memoria, una sección o una acción');
  byId('palette-input').setAttribute('aria-label', t('Busca una memoria, una sección o una acción'));
  byId('palette-list').setAttribute('aria-label', t('Resultados'));
  document.querySelectorAll('[data-close]').forEach(function (node) { node.setAttribute('aria-label', t('Cerrar')); });
  if (!state.me) return;
  renderProjectSelect();
  renderNav();
}

function summarizeInbox(inbox) {
  const modes = (inbox.policy && inbox.policy.categories) || {};
  const enabled = !!(inbox.automation && inbox.automation.enabled);
  const counts = inbox.counts || {};
  let waiting = 0;
  Object.keys(counts).forEach(function (queue) { if (!enabled || (modes[queue] && modes[queue].mode === 'human')) waiting += counts[queue]; });
  if (enabled) waiting += (inbox.items || []).filter(function (item) { return item.mode !== 'human' && needsYou(item); }).length;
  return { total: inbox.total || 0, waiting: waiting, enabled: enabled, items: inbox.items || [], counts: counts, modes: modes };
}
function needsYou(item) { return item.mode === 'human' || item.needs_human || item.exhausted; }
async function refreshCounts(maxAge) {
  if (maxAge && Date.now() - state.countsAt < maxAge) return;
  const results = await Promise.all([
    settle(api('/api/v1/dashboard/overview' + buildQuery(scoped({ days: 30 })))),
    canRead() ? settle(api('/api/v1/work/inbox' + buildQuery({ limit: 200, project: state.project }))) : Promise.resolve({ ok: false })
  ]);
  state.overview = results[0].ok ? results[0].value : null;
  state.inbox = results[1].ok ? summarizeInbox(results[1].value) : null;
  state.countsAt = Date.now();
}
async function refreshShellData() {
  state.me = await api('/api/v1/me', { quiet401: true });
  const allowed = state.me.scopes && state.me.scopes.projects && state.me.scopes.projects.length ? state.me.scopes.projects : null;
  state.projectScoped = !!allowed;
  const projects = canRead() ? await settle(api('/api/v1/projects')) : { ok: false };
  state.projects = (projects.ok ? projects.value.projects || [] : []).map(function (project) {
    return { id: project.id, name: project.canonical_name || '', count: project.observation_count || 0, archived: !!project.archived_at };
  }).filter(function (project) { return project.name && (!allowed || allowed.indexOf(project.name) !== -1); });
  if (allowed && allowed.indexOf(state.project) === -1) state.project = allowed[0];
  await refreshCounts();
}
async function afterChange() { state.recent.at = 0; await refreshCounts(); renderNav(); await reload(); }

function renderLogin() {
  state.seq += 1;
  document.body.classList.add('locked');
  renderShell();
  document.title = 'MemoriuM';
  let busy = false;
  const form = function (path, label, placeholder, hint, submitLabel, primary) {
    const control = input({ type: 'password', autocomplete: 'off', placeholder: placeholder });
    const problem = el('div', { role: 'alert' });
    return el('form', { class: 'stack', on: { submit: async function (ev) {
      ev.preventDefault();
      if (busy) return;
      const token = control.value.trim();
      if (!token) { control.focus(); return; }
      busy = true;
      clear(problem);
      try {
        await api(path, { method: 'POST', body: { token: token }, quiet401: true });
        control.value = '';
        await startSession();
      } catch (err) { put(problem, errorBox(err)); } finally { busy = false; }
    } } }, field(label, control, hint), problem, el('div', null, el('button', { type: 'submit', class: 'btn' + (primary ? ' btn-primary' : ''), text: submitLabel })));
  };
  put(byId('view'), el('div', { class: 'login enter' },
    brandMark(48),
    el('h1', { class: 'display', text: t('Entra en tu memoria') }),
    el('p', { class: 'lede', text: t('En tu equipo, "memorium dashboard" abre la sesión solo. Si estás en un servidor, entra con tu token.') }),
    form('/api/v1/auth/login', t('Token de API'), 'mrm_…', t('Se cambia por una sesión segura. No se guarda en el navegador.'), t('Entrar'), true),
    el('details', { class: 'fold' }, el('summary', { text: t('Es la primera vez y tengo un token de arranque') }),
      form('/api/v1/auth/bootstrap', t('Token de arranque'), 'mboot_…', t('Lo muestra "memorium serve" al iniciar. Sirve una sola vez.'), t('Activar'), false))
  ));
}
async function startSession() {
  await refreshShellData();
  document.body.classList.remove('locked');
  if (!location.hash) history.replaceState(null, '', '#/overview');
  renderShell();
  await reload();
}

function typingIn(target) {
  return !!target && (['INPUT', 'TEXTAREA', 'SELECT'].indexOf(target.tagName) !== -1 || target.isContentEditable);
}
function moveSelection(step) {
  const rows = Array.prototype.slice.call(document.querySelectorAll('.pane-list a.row')).filter(function (row) { return row.offsetParent; });
  if (!rows.length) return false;
  const index = rows.findIndex(function (row) { return row.getAttribute('aria-current') === 'true'; });
  const next = rows[Math.max(0, Math.min(rows.length - 1, index + step))];
  next.scrollIntoView({ block: 'nearest' });
  next.focus({ preventScroll: true });
  if (isWide()) location.hash = next.getAttribute('href');
  return true;
}
const CHORDS = { h: 'overview', b: 'inbox', m: 'observations', s: 'skills', a: 'system' };
function onKey(ev) {
  if (!state.me) return;
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && ev.key.toLowerCase() === 'k') { ev.preventDefault(); openPalette(); return; }
  if (mod || ev.altKey || typingIn(ev.target) || document.querySelector('dialog[open]') || menuIsOpen()) return;
  const chord = Date.now() - state.chord < 900 && CHORDS[ev.key];
  state.chord = 0;
  if (chord) { ev.preventDefault(); go('#/' + chord); return; }
  if (ev.key === 'g') { state.chord = Date.now(); return; }
  if (ev.key === '?') { ev.preventDefault(); openShortcuts(); }
  else if (ev.key === '/') { ev.preventDefault(); const target = document.querySelector('[data-search]'); if (target) target.focus(); else openPalette(); }
  else if (ev.key === 'n' && canWrite()) { ev.preventDefault(); observationForm(null); }
  else if (ev.key === 'r') { ev.preventDefault(); reload(); }
  else if (ev.key === 'j' || ev.key === 'k') { if (moveSelection(ev.key === 'j' ? 1 : -1)) ev.preventDefault(); }
}
function bindEvents() {
  window.addEventListener('hashchange', function () { renderRoute(); });
  window.matchMedia('(min-width: 960px)').addEventListener('change', function () { if (state.me && document.querySelector('[data-split]')) renderRoute(); });
  document.querySelector('.skip-link').addEventListener('click', function (ev) { ev.preventDefault(); byId('view').focus(); });
  byId('project-select').addEventListener('change', function (ev) { setProject(ev.target.value); });
  byId('palette-open').addEventListener('click', openPalette);
  byId('menu-open').addEventListener('click', function (ev) { openAccountMenu(ev.currentTarget); });
  document.addEventListener('keydown', onKey);
  bindDialogs();
}
async function init() {
  state.lang = readStore(LANG_KEY, 'es') === 'en' ? 'en' : 'es';
  const theme = readStore(THEME_KEY, 'auto');
  state.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
  state.project = readStore(PROJECT_KEY, '');
  const chosen = readCookie('memorium_project');
  if (chosen) {
    state.project = chosen;
    writeStore(PROJECT_KEY, chosen);
    document.cookie = 'memorium_project=; Path=/; Max-Age=0; SameSite=Lax';
  }
  applyTheme();
  renderShell();
  bindEvents();
  try { await startSession(); }
  catch (err) {
    state.me = null;
    if (err && err.status === 401) renderLogin();
    else { document.body.classList.add('locked'); put(byId('view'), el('div', { class: 'login' }, brandMark(48), errorBox(err, function () { window.location.reload(); }))); }
  }
}
`;
