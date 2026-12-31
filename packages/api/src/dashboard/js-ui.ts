export const JS_UI = String.raw`
const ICONS = {
  today: 'M4 5v14M8 5v14M13 5v14M20 5v14M16.5 5v14',
  inbox: 'M4 13l2.4-7.5h11.2L20 13v6H4zM4 13h4.5l1.2 2.5h4.6l1.2-2.5H20',
  memory: 'M5 4.5h14v15H5zM8.5 9h7M8.5 12.5h7M8.5 16h4',
  skills: 'M5 6.5h2M5 12h2M5 17.5h2M10.5 6.5H19M10.5 12H19M10.5 17.5H16',
  system: 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M13 5v5M17 5v5M7 14v5M11 14v5',
  search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M14 6l-6 6 6 6',
  next: 'M10 6l6 6-6 6',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M12 4.5l8.5 15h-17zM12 10v4.5M12 17h.01',
  copy: 'M9 9h10v10H9zM15 9V5H5v10h4',
  user: 'M12 4.5a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2zM5 19.5c.8-3.4 3.4-5 7-5s6.200 1.600 7 5',
  zoomin: 'M12 6v12M6 12h12',
  zoomout: 'M6 12h12',
  fit: 'M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4',
  refresh: 'M19 12a7 7 0 1 1-2.200-5.100M19 4.500V8h-3.500'
};
function icon(name) {
  return svg('svg', { class: 'icon' + (name === 'more' ? ' icon-dots' : ''), viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: ICONS[name] || ICONS.more }));
}
const MARK = [[2, 3, 18], [7, 3, 8], [12, 8, 8], [17, 3, 8], [22, 3, 18]];
function brandMark(size) {
  return svg('svg', { class: 'mark', viewBox: '0 0 27 24', width: size, height: size * 24 / 27, 'aria-hidden': 'true', focusable: 'false' },
    MARK.map(function (bar, index) { return svg('rect', { x: bar[0], y: bar[1], width: 3, height: bar[2], class: index === 2 ? 'mark-hot' : '' }); }));
}

function button(label, onClick, opts) {
  const o = opts || {};
  return el('button', { type: 'button', class: 'btn' + (o.kind ? ' btn-' + o.kind : '') + (o.small ? ' btn-small' : ''), disabled: !!o.disabled, title: o.title, on: { click: function (ev) { onClick(ev); } } }, o.icon ? icon(o.icon) : null, label);
}
function busyButton(label, task, opts) {
  const node = button(label, async function () {
    if (node.getAttribute('aria-busy')) return;
    node.setAttribute('aria-busy', 'true');
    try { await task(); } catch (err) { toastError(err); } finally { node.removeAttribute('aria-busy'); }
  }, opts);
  return node;
}
function iconButton(name, label, onClick, attrs) {
  return el('button', Object.assign({ type: 'button', class: 'icon-btn', title: label, 'aria-label': label, on: { click: onClick } }, attrs || {}), icon(name));
}
function linkButton(label, href, kind) { return el('a', { class: 'btn' + (kind ? ' btn-' + kind : ''), href: href }, label); }
function textLink(label, href) { return el('a', { class: 'link', href: href }, label); }
function textButton(label, onClick) { return el('button', { type: 'button', class: 'link', on: { click: onClick } }, label); }

let fieldCount = 0;
function field(label, control, hint) {
  const target = control.matches && control.matches('input,select,textarea') ? control : null;
  fieldCount += 1;
  const id = 'f' + fieldCount;
  const hintNode = hint ? el('span', { class: 'hint', id: id + 'h', text: hint }) : null;
  if (target) { target.id = target.id || id; if (hint) target.setAttribute('aria-describedby', id + 'h'); }
  return el('div', { class: 'field' }, target ? el('label', { for: target.id, text: label }) : el('span', { class: 'label', text: label }), control, hintNode);
}
function input(attrs) { return el('input', Object.assign({ class: 'input', type: 'text', autocomplete: 'off' }, attrs || {})); }
function textarea(attrs) { return el('textarea', Object.assign({ class: 'input', rows: '4' }, attrs || {})); }
function select(options, value, onChange, attrs) {
  const node = el('select', Object.assign({ class: 'select' }, attrs || {}), options.map(function (opt) { return el('option', { value: opt[0], text: opt[1] }); }));
  if (value !== undefined && value !== null) node.value = String(value);
  if (onChange) node.addEventListener('change', function () { onChange(node.value); });
  return node;
}
function check(label, checked, onChange, hint) {
  const box = el('input', { type: 'checkbox', checked: !!checked });
  if (onChange) box.addEventListener('change', function () { onChange(box.checked); });
  const node = el('label', { class: 'check' }, box, el('span', null, label, hint ? el('small', { text: hint }) : null));
  node.isOn = function () { return box.checked; };
  return node;
}
function toggle(label, checked, onChange) {
  const box = el('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!checked });
  box.addEventListener('change', async function () {
    box.disabled = true;
    try { await onChange(box.checked); } catch (err) { box.checked = !box.checked; toastError(err); } finally { box.disabled = false; }
  });
  return el('label', { class: 'toggle' }, box, el('span', { text: label }));
}
function segmented(label, options, value, onChange) {
  fieldCount += 1;
  const name = 'seg' + fieldCount;
  return el('fieldset', { class: 'segmented' }, el('legend', { class: 'sr-only', text: label }), options.map(function (opt) {
    const radio = el('input', { type: 'radio', name: name, value: opt[0], checked: opt[0] === value });
    radio.addEventListener('change', function () { if (radio.checked) onChange(opt[0], radio.parentNode); });
    return el('label', null, radio, el('span', { text: opt[1] }));
  }));
}
function formGrid() { return el('div', { class: 'form' }, Array.prototype.slice.call(arguments)); }
function wide(node) { node.classList.add('span'); return node; }

function notice(text, tone, action) {
  return el('div', { class: 'notice' + (tone ? ' notice-' + tone : ''), role: tone === 'bad' ? 'alert' : null }, tone === 'bad' || tone === 'warn' ? icon('alert') : null, el('div', { class: 'notice-text' }, text), action || null);
}
const PROBLEMS = {
  invalid_argument: msg('Hay un dato que no encaja'), not_found: msg('No se ha encontrado'), project_required: msg('Falta elegir un proyecto'), project_ambiguous: msg('Hay varios proyectos con ese nombre'), owner_mismatch: msg('Eso pertenece a otra persona'),
  revision_conflict: msg('Alguien lo ha cambiado mientras tanto. Vuelve a abrirlo.'), lease_conflict: msg('Otra persona o agente lo tiene reservado'), session_already_ended: msg('La sesión ya estaba cerrada'), approval_required: msg('Necesita una aprobación'),
  gate_failed: msg('Todavía no cumple las condiciones'), secret_detected: msg('Contiene un secreto y no se puede guardar'), privacy_blocked: msg('La política de privacidad no lo permite'), scope_forbidden: msg('Ese ámbito no está permitido aquí'), token_revoked: msg('Ese token ya no vale'),
  unauthorized: msg('Ese token no es válido'), forbidden: msg('Tu rol no puede hacer esto'), budget_exceeded: msg('Es demasiado grande'), sync_conflict: msg('Hay un conflicto de sincronización'), integrity_failed: msg('Los datos no superan la comprobación'), import_failed: msg('No se ha podido importar'),
  ambiguous_id: msg('Ese identificador corresponde a varios elementos'), database_error: msg('La base de datos ha fallado'), unavailable: msg('No está disponible ahora mismo'), rate_limited: msg('Demasiadas peticiones seguidas. Espera un momento.'),
  project_not_empty: msg('El proyecto no está vacío')
};
function errorBox(err, onRetry) {
  const known = err && PROBLEMS[err.code] ? t(PROBLEMS[err.code]) : '';
  return el('div', { class: 'notice notice-bad', role: 'alert' }, icon('alert'), el('div', { class: 'notice-text' },
    el('strong', { text: known || (err && err.message ? err.message : String(err)) }),
    known ? el('p', { text: err.message }) : null,
    err && err.remediation ? el('p', { text: err.remediation }) : null,
    err && err.code ? el('code', { text: err.code }) : null), onRetry ? button(t('Reintentar'), onRetry, { small: true }) : null);
}
function blank(title, message, action) {
  return el('div', { class: 'blank' },
    svg('svg', { viewBox: '0 0 120 28', class: 'blank-art', 'aria-hidden': 'true' }, [6, 18, 22, 41, 58, 63, 86, 97, 112].map(function (x, i) { return svg('rect', { x: x, y: 0, width: i % 3 === 0 ? 2 : 1, height: 28 }); })),
    el('strong', { text: title }), message ? el('p', { text: message }) : null, action || null);
}
function skeleton(rows) {
  const list = [];
  for (let i = 0; i < rows; i += 1) list.push(el('div', { class: 'bone', vars: { '--w': (88 - (i * 17) % 46) + '%' } }));
  return el('div', { class: 'skeleton', role: 'status' }, el('span', { class: 'sr-only', text: t('Cargando') }), list);
}
function status(text, tone) { return el('span', { class: 'status status-' + (tone || 'plain') }, text); }
const STATUS_TEXT = {
  draft: msg('Borrador'), approved: msg('Aprobado'), archived: msg('Archivado'), deprecated: msg('Retirado'), pending: msg('Pendiente'),
  active: msg('Activa'), ended: msg('Terminada'), rejected: msg('Rechazado'), cancelled: msg('Cancelado'), judged: msg('Decidido'),
  redacted: msg('Censurado'), kept: msg('Conservado'), suppressed: msg('Suprimido'), open: msg('Abierto'), resolved: msg('Resuelto'), dismissed: msg('Descartado'),
  offered: msg('Propuesto'), drafted: msg('Convertido en skill'), completed: msg('Completado'), failed: msg('Fallido'), rolled_back: msg('Revertido'), synced: msg('Sincronizado')
};
function statusOf(value) {
  const tone = ['approved', 'active', 'completed', 'synced', 'resolved', 'judged'].indexOf(value) !== -1 ? 'good'
    : ['draft', 'pending', 'offered', 'open'].indexOf(value) !== -1 ? 'hot' : ['failed', 'rejected'].indexOf(value) !== -1 ? 'bad' : 'plain';
  return status(STATUS_TEXT[value] ? t(STATUS_TEXT[value]) : String(value || '—'), tone);
}
function meta() {
  return el('div', { class: 'meta' }, Array.prototype.slice.call(arguments).filter(Boolean).map(function (item) { return item instanceof Node ? item : el('span', { text: item }); }));
}
function row(opts) {
  return el(opts.href ? 'a' : 'div', { class: 'row' + (opts.tone ? ' row-' + opts.tone : ''), href: opts.href, 'data-id': opts.id, 'aria-current': opts.current ? 'true' : null },
    el('span', { class: 'row-title' }, opts.title, opts.mark ? icon(opts.mark) : null),
    opts.text ? el('span', { class: 'row-text', text: opts.text }) : null,
    opts.meta ? el('span', { class: 'meta' }, opts.meta.filter(Boolean).map(function (item) { return item instanceof Node ? item : el('span', { text: item }); })) : null);
}
function rows(items) { return el('div', { class: 'rows' }, items); }
function block(title, body, actions) {
  return el('section', { class: 'block' }, el('div', { class: 'block-head' }, el('h2', { text: title }), actions ? el('div', { class: 'block-actions' }, actions) : null), body);
}
function fold(title, body, open) { return el('details', { class: 'fold', open: !!open }, el('summary', { text: title }), el('div', { class: 'fold-body' }, body)); }
function facts(pairs) {
  return el('dl', { class: 'facts' }, pairs.filter(function (pair) { return pair && pair[1] !== undefined && pair[1] !== null && pair[1] !== ''; }).map(function (pair) {
    return [el('dt', { text: pair[0] }), el('dd', null, pair[1])];
  }));
}
function rawJson(title, value) { return fold(title, el('pre', { class: 'code', text: pretty(value) })); }
function mono(text) { return el('code', { class: 'mono', text: text }); }
function table(heads, body) {
  return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': t('Tabla') }, el('table', null,
    el('thead', null, el('tr', null, heads.map(function (head) { return el('th', { scope: 'col', class: head.num ? 'num' : null, text: head.num || head }); }))),
    el('tbody', null, body.map(function (cells) {
      return el('tr', null, cells.map(function (cell, index) { return el('td', { class: heads[index] && heads[index].num ? 'num' : null }, cell === undefined || cell === null || cell === '' ? '—' : cell); }));
    }))));
}
function pager(offset, limit, total, shown, onMove) {
  if (total <= limit && !offset) return null;
  return el('div', { class: 'pager' }, el('span', { text: t('{from} a {to} de {total}', { from: fmtNumber(shown ? offset + 1 : 0), to: fmtNumber(offset + shown), total: fmtNumber(total) }) }),
    iconButton('back', t('Anteriores'), function () { onMove(Math.max(0, offset - limit)); }, { disabled: offset <= 0 }),
    iconButton('next', t('Siguientes'), function () { onMove(offset + limit); }, { disabled: offset + limit >= total }));
}

function announce(text) { const live = byId('live'); live.textContent = ''; window.setTimeout(function () { live.textContent = text; }, 30); }
function toast(message, tone) {
  const box = byId('toasts');
  const node = el('div', { class: 'toast toast-' + (tone || 'good') }, icon(tone === 'bad' || tone === 'warn' ? 'alert' : 'check'), el('span', { text: message }));
  while (box.children.length > 2) box.removeChild(box.firstChild);
  box.appendChild(node);
  if (box.showPopover) { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); }
  announce(message);
  window.setTimeout(function () { node.remove(); if (!box.children.length && box.showPopover && box.matches(':popover-open')) box.hidePopover(); }, tone === 'bad' ? 7000 : 4000);
}
function toastError(err) {
  const text = err && err.message ? err.message : String(err);
  toast(err && PROBLEMS[err.code] ? t(PROBLEMS[err.code]) + (['invalid_argument', 'import_failed', 'gate_failed', 'unavailable'].indexOf(err.code) !== -1 ? ': ' + text : '') : text, 'bad');
}
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done || t('Copiado')); }
  catch (err) { toast(t('El navegador no ha permitido copiar.'), 'warn'); }
}
function download(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type: type }));
  const anchor = el('a', { href: url, download: name });
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
}

let openMenuNode = null;
function menuIsOpen() { return !!openMenuNode; }
function closeMenu() { if (openMenuNode) openMenuNode.close(); }
function openMenu(anchor, content, label) {
  if (openMenuNode && openMenuNode.anchor === anchor) { closeMenu(); return null; }
  closeMenu();
  const host = anchor.closest('dialog') || document.body;
  const node = el('div', { class: 'menu', role: content.menu ? 'menu' : 'dialog', 'aria-label': label }, content.nodes);
  host.appendChild(node);
  const box = anchor.getBoundingClientRect();
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  node.style.setProperty('left', Math.max(8, Math.min(window.innerWidth - width - 8, box.right - width)) + 'px');
  node.style.setProperty('top', (box.bottom + 6 + height > window.innerHeight ? Math.max(8, box.top - height - 6) : box.bottom + 6) + 'px');
  anchor.setAttribute('aria-expanded', 'true');
  const outside = function (ev) { if (!node.contains(ev.target) && !anchor.contains(ev.target)) closeMenu(); };
  const keys = function (ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(); anchor.focus(); return; }
    if (ev.key === 'Tab' && content.menu) { closeMenu(); return; }
    if (!content.menu || ['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(ev.key) === -1) return;
    ev.preventDefault();
    const items = Array.prototype.slice.call(node.querySelectorAll('[role=menuitem]'));
    const at = items.indexOf(document.activeElement);
    const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? items.length - 1 : (at + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keys, true);
  openMenuNode = { anchor: anchor, close: function () {
    openMenuNode = null;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', keys, true);
    anchor.setAttribute('aria-expanded', 'false');
    node.remove();
  } };
  const first = node.querySelector('[role=menuitem], input, button, a');
  if (first) first.focus();
  return node;
}
function moreMenu(items, label) {
  const name = label || t('Más acciones');
  return iconButton('more', name, function (ev) {
    openMenu(ev.currentTarget, { menu: true, nodes: items.filter(Boolean).map(function (item) {
      if (item === 'line') return el('hr');
      return el('button', { type: 'button', role: 'menuitem', class: item.danger ? 'danger' : null, on: { click: function () { closeMenu(); item.run(); } } }, item.label);
    }) }, name);
  }, { 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
}
function openAccountMenu(anchor) {
  if (!state.me) return;
  const me = state.me;
  const actor = me.actor || {};
  const workspace = me.workspace || {};
  openMenu(anchor, { nodes: [
    el('div', { class: 'who' }, el('strong', { text: actor.display_name || actor.actor_key }), el('span', { text: t('{role} en {workspace}', { role: roleLabel(me.role), workspace: workspace.name || workspace.slug }) }), status(isLocalMode() ? t('En este equipo') : t('Servidor compartido'), 'good')),
    el('div', { class: 'menu-pref' }, el('span', { text: t('Tema') }), segmented(t('Tema'), [['auto', t('Auto')], ['light', t('Claro')], ['dark', t('Oscuro')]], state.theme, function (value, node) { setTheme(value, node); })),
    el('div', { class: 'menu-pref' }, el('span', { text: t('Idioma') }), segmented(t('Idioma'), [['es', 'Español'], ['en', 'English']], state.lang, function (value) { closeMenu(); setLang(value); })),
    el('hr'),
    el('button', { type: 'button', on: { click: function () { closeMenu(); openShortcuts(); } } }, t('Atajos de teclado'), el('kbd', { text: '?' })),
    el('button', { type: 'button', on: { click: function () { closeMenu(); refreshCounts().then(reload); } } }, t('Actualizar datos'), el('kbd', { text: 'R' })),
    isLocalMode() ? null : el('button', { type: 'button', on: { click: async function () {
      closeMenu();
      try { await api('/api/v1/auth/logout', { method: 'POST', quiet401: true }); } catch (err) { toastError(err); }
      state.me = null;
      renderLogin();
    } } }, t('Cerrar sesión'))
  ] }, t('Cuenta y preferencias'));
}
const ROLE_LABELS = { owner: msg('Propietario'), approver: msg('Aprobador'), member: msg('Miembro'), reader: msg('Lector'), metrics: msg('Métricas') };
function roleLabel(role) { return ROLE_LABELS[role] ? t(ROLE_LABELS[role]) : String(role || '—'); }

let drawerDirty = false;
function closeDrawer() { drawerDirty = false; const dialog = byId('drawer'); if (dialog.open) dialog.close(); }
async function askClose() {
  if (drawerDirty && !(await confirmBox({ title: t('¿Descartar lo que has escrito?'), confirm: t('Descartar'), cancel: t('Seguir editando'), danger: true }))) return;
  closeDrawer();
}
function openDrawer(opts) {
  const dialog = byId('drawer');
  const body = byId('drawer-body');
  const foot = byId('drawer-foot');
  closeMenu();
  byId('drawer-title').textContent = opts.title;
  put(body, opts.content);
  clear(foot);
  drawerDirty = false;
  dialog.classList.toggle('drawer-wide', !!opts.wide);
  foot.hidden = !opts.onSubmit;
  if (opts.onSubmit) {
    const submit = el('button', { type: 'submit', form: 'drawer-form', class: 'btn btn-' + (opts.danger ? 'danger-solid' : 'primary') }, opts.submit || t('Guardar'));
    append(foot, [el('button', { type: 'button', class: 'btn', on: { click: askClose } }, t('Cancelar')), submit]);
    byId('drawer-form').onsubmit = async function (ev) {
      ev.preventDefault();
      if (submit.getAttribute('aria-busy')) return;
      submit.setAttribute('aria-busy', 'true');
      const old = body.querySelector('[data-problem]');
      if (old) old.remove();
      try { if (await opts.onSubmit() !== false) closeDrawer(); }
      catch (err) {
        const problem = el('div', { 'data-problem': '1' }, errorBox(err));
        body.insertBefore(problem, body.firstChild);
        problem.scrollIntoView({ block: 'nearest' });
      } finally { submit.removeAttribute('aria-busy'); }
    };
  } else byId('drawer-form').onsubmit = function (ev) { ev.preventDefault(); };
  dialog.onclose = function () { if (dialog.open) return; clear(body); if (opts.onClose) opts.onClose(); };
  if (!dialog.open) dialog.showModal();
  const first = body.querySelector('input:not([type=checkbox]):not([type=radio]), textarea, select');
  if (first) first.focus(); else byId('drawer-title').focus();
  if (opts.onOpen) opts.onOpen();
}
function confirmBox(opts) {
  return new Promise(function (resolve) {
    const dialog = byId('confirm');
    let answer = false;
    const accept = el('button', { type: 'button', class: 'btn btn-' + (opts.danger ? 'danger-solid' : 'primary'), on: { click: function () { answer = true; dialog.close(); } } }, opts.confirm || t('Confirmar'));
    let typed = null;
    if (opts.typed) {
      accept.disabled = true;
      typed = input({ placeholder: opts.typed });
      typed.addEventListener('input', function () { accept.disabled = typed.value.trim() !== opts.typed; });
    }
    put(byId('confirm-body'), el('h2', { id: 'confirm-title', text: opts.title }), opts.message ? el('p', { text: opts.message }) : null, opts.body || null,
      typed ? field(t('Escribe {text} para confirmar', { text: opts.typed }), typed) : null,
      el('div', { class: 'confirm-actions' }, el('button', { type: 'button', class: 'btn', on: { click: function () { dialog.close(); } } }, opts.cancel || t('Cancelar')), accept));
    dialog.onclose = function () { resolve(answer); };
    dialog.showModal();
    if (typed) typed.focus(); else accept.focus();
  });
}
function bindDialogs() {
  const drawer = byId('drawer');
  drawer.addEventListener('cancel', function (ev) { ev.preventDefault(); askClose(); });
  drawer.addEventListener('pointerdown', function (ev) { if (ev.target === drawer) askClose(); });
  drawer.addEventListener('input', function () { drawerDirty = true; });
  drawer.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && !byId('drawer-foot').hidden) { ev.preventDefault(); byId('drawer-form').requestSubmit(); } });
  document.querySelectorAll('[data-close]').forEach(function (node) { node.addEventListener('click', askClose); });
  const palette = byId('palette');
  palette.addEventListener('pointerdown', function (ev) { if (ev.target === palette) palette.close(); });
  byId('palette-input').addEventListener('input', function () { state.paletteIndex = 0; renderPalette(); });
  byId('palette-input').addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const size = state.paletteItems.length;
      if (size) { state.paletteIndex = (state.paletteIndex + (ev.key === 'ArrowDown' ? 1 : -1) + size) % size; markPalette(); }
    } else if (ev.key === 'Enter') { ev.preventDefault(); runPalette(state.paletteIndex); }
  });
}
function openShortcuts() {
  const lines = [
    ['Ctrl K', t('Buscar o ir a')], ['/', t('Buscar en la página')], ['N', t('Nueva memoria')], ['J  K', t('Siguiente y anterior de la lista')],
    ['G H', t('Ir a Hoy')], ['G B', t('Ir a Bandeja')], ['G M', t('Ir a Memoria')], ['G S', t('Ir a Skills y reglas')], ['G A', t('Ir a Sistema')],
    ['R', t('Actualizar datos')], ['Ctrl Enter', t('Guardar el formulario')], ['Esc', t('Cerrar')]
  ];
  openDrawer({ title: t('Atajos de teclado'), content: [el('dl', { class: 'keys' }, lines.map(function (line) { return [el('dt', null, line[0].split(' ').filter(Boolean).map(function (key) { return el('kbd', { text: key }); })), el('dd', { text: line[1] })]; }))] });
}

async function loadRecent(force) {
  if (!canRead()) return [];
  const key = state.project + '|' + state.projectScoped;
  if (!force && state.recent.key === key && Date.now() - state.recent.at < 30000) return state.recent.rows;
  const result = await api('/api/v1/dashboard/observations' + buildQuery(scoped({ limit: 200, sort: 'created_desc' })));
  state.recent = { key: key, at: Date.now(), rows: result.observations || [] };
  return state.recent.rows;
}
async function loadPaletteSkills() {
  if (!canRead()) return [];
  const result = await api('/api/v1/skills' + buildQuery(scoped({ include_drafts: 'true', limit: 50, mode: 'default' })));
  return result.results || [];
}
function searchHint() { return el('span', { class: 'search-hint', id: 'search-hint', text: t('Enter para buscar') }); }
function historyLabel(count) {
  const n = fmtNumber(count);
  return tn(count, t('Historial ({n} versión)', { n: n }), t('Historial ({n} versiones)', { n: n }));
}
function plain(text) { return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function paletteItems(query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const hit = function (text) { const target = plain(text); return words.every(function (word) { return target.indexOf(word) !== -1; }); };
  const out = [];
  if (query && canRead()) out.push({ group: t('Buscar'), label: t('Buscar "{query}" en toda la memoria', { query: query }), run: function () { go(hrefTo('observations', '', { q: query })); } });
  if (words.length) state.recent.rows.filter(function (item) { return hit(item.title + ' ' + (item.tags || []).join(' ')); }).slice(0, 6).forEach(function (item) {
    out.push({ group: t('Memorias recientes'), label: item.title, note: item.project, run: function () { go(hrefTo('observations', item.id)); } });
  });
  if (words.length) state.paletteSkills.filter(function (skill) {
    return hit([skill.name, skill.summary, skill.trigger, (skill.tags || []).join(' '), skill.project].join(' '));
  }).slice(0, 6).forEach(function (skill) {
    out.push({ group: t('Skills'), label: skill.name, note: [skill.project, t('Versión {n}', { n: skill.version }), skill.status === 'draft' ? t('Borrador') : null].filter(Boolean).join(' · '), run: function () { go(hrefTo('skills', skill.id)); } });
  });
  const actions = [];
  if (canWrite()) actions.push([t('Nueva memoria'), function () { observationForm(null); }], [t('Nueva skill'), function () { skillForm(null, {}); }], [t('Iniciar sesión de trabajo'), startSessionForm]);
  if (canApprove()) actions.push([t('Ejecutar la automatización ahora'), function () { runAutomation(false); }]);
  if (isOwner()) actions.push([t('Crear copia de seguridad'), openBackup]);
  actions.push([t('Tema claro'), function () { setTheme('light'); }], [t('Tema oscuro'), function () { setTheme('dark'); }], [t('Tema automático'), function () { setTheme('auto'); }]);
  actions.push([state.lang === 'en' ? 'Cambiar a español' : 'Switch to English', function () { setLang(state.lang === 'en' ? 'es' : 'en'); }], [t('Atajos de teclado'), openShortcuts]);
  const places = [];
  visibleSections().forEach(function (section) { visibleTabs(section).forEach(function (tab) {
    places.push({ group: t('Ir a'), label: t(tab.label), note: section.tabs.length > 1 ? t(section.label) : '', run: function () { go('#/' + tab.route); } });
  }); });
  places.filter(function (item) { return hit(item.label + ' ' + item.note); }).forEach(function (item) { out.push(item); });
  actions.filter(function (item) { return hit(item[0]); }).forEach(function (item) { out.push({ group: t('Acciones'), label: item[0], run: item[1] }); });
  state.projects.filter(function (project) { return words.length && hit(project.name); }).slice(0, 6).forEach(function (project) {
    out.push({ group: t('Cambiar de proyecto'), label: project.name, run: function () { setProject(project.name); } });
  });
  return out;
}
function renderPalette() {
  const list = byId('palette-list');
  state.paletteItems = paletteItems(byId('palette-input').value.trim());
  clear(list);
  let group = '';
  state.paletteItems.forEach(function (item, index) {
    if (item.group !== group) { group = item.group; list.appendChild(el('li', { class: 'palette-group', role: 'presentation', text: group })); }
    list.appendChild(el('li', { class: 'palette-item', role: 'option', id: 'palette-' + index, on: {
      click: function () { runPalette(index); },
      pointermove: function () { if (state.paletteIndex !== index) { state.paletteIndex = index; markPalette(true); } }
    } }, el('span', { text: item.label }), item.note ? el('small', { text: item.note }) : null));
  });
  if (!state.paletteItems.length) list.appendChild(el('li', { class: 'palette-group', role: 'presentation', text: t('Nada coincide con esa búsqueda') }));
  markPalette();
}
function markPalette(still) {
  byId('palette-list').querySelectorAll('[role=option]').forEach(function (node, index) {
    const on = index === state.paletteIndex;
    node.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on && !still) node.scrollIntoView({ block: 'nearest' });
  });
  byId('palette-input').setAttribute('aria-activedescendant', state.paletteItems.length ? 'palette-' + state.paletteIndex : '');
}
function runPalette(index) {
  const item = state.paletteItems[index];
  byId('palette').close();
  if (item) item.run();
}
function openPalette() {
  const dialog = byId('palette');
  if (document.querySelector('dialog[open]') || !state.me) return;
  closeMenu();
  state.paletteIndex = 0;
  byId('palette-input').value = '';
  renderPalette();
  dialog.showModal();
  byId('palette-input').focus();
  const load = (state.paletteLoad || 0) + 1;
  state.paletteLoad = load;
  Promise.all([settle(loadRecent()), settle(loadPaletteSkills())]).then(function (loaded) {
    if (!dialog.open || state.paletteLoad !== load) return;
    state.paletteSkills = loaded[1].ok ? loaded[1].value : [];
    renderPalette();
  });
}

const FENCE = String.fromCharCode(96, 96, 96);
const TICK = String.fromCharCode(96);
function inline(text) {
  const out = [];
  const pattern = new RegExp(TICK + '([^' + TICK + ']+)' + TICK + '|\\*\\*([^*]+)\\*\\*|\\*([^*\\s][^*]*)\\*', 'g');
  let last = 0;
  let match = pattern.exec(text);
  while (match) {
    if (match.index > last) out.push(text.slice(last, match.index));
    if (match[1]) out.push(el('code', { text: match[1] }));
    else if (match[2]) out.push(el('strong', { text: match[2] }));
    else out.push(el('em', { text: match[3] }));
    last = pattern.lastIndex;
    match = pattern.exec(text);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function prose(text) {
  const root = el('div', { class: 'prose' });
  const lines = String(text || '').split('\n');
  let list = null;
  let para = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const number = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (line.trim().indexOf(FENCE) === 0) {
      const code = [];
      i += 1;
      while (i < lines.length && lines[i].trim().indexOf(FENCE) !== 0) { code.push(lines[i]); i += 1; }
      root.appendChild(el('pre', { class: 'code', text: code.join('\n') }));
      list = null; para = null;
    } else if (heading) { root.appendChild(el(heading[1].length < 3 ? 'h2' : 'h3', null, inline(heading[2]))); list = null; para = null; }
    else if (bullet || number) {
      const tag = bullet ? 'UL' : 'OL';
      if (!list || list.tagName !== tag) { list = el(tag, number ? { start: number[1] } : null); root.appendChild(list); }
      list.appendChild(el('li', null, inline(bullet ? bullet[1] : number[2])));
      para = null;
    } else if (!line.trim()) { para = null; list = null; }
    else if (para) append(para, [el('br'), inline(line)]);
    else { para = el('p', null, inline(line)); root.appendChild(para); list = null; }
    i += 1;
  }
  return root;
}

function bars(items) {
  const max = Math.max.apply(null, items.map(function (item) { return Number(item[1]) || 0; }).concat([1]));
  return el('ul', { class: 'bars' }, items.map(function (item) {
    return el('li', null, el('span', { text: item[0] }), el('i', { vars: { '--v': (Number(item[1]) || 0) / max } }), el('b', { text: fmtNumber(item[1]) }));
  }));
}
function activityChart(series) {
  const width = 720;
  const height = 150;
  const max = Math.max.apply(null, series.map(function (day) { return Number(day.total) || 0; }).concat([1]));
  const slot = width / Math.max(1, series.length);
  const chart = svg('svg', { class: 'chart', viewBox: '0 0 ' + width + ' ' + height, preserveAspectRatio: 'none', role: 'img', 'aria-label': t('Actividad por día, máximo {n} en un día', { n: max }) });
  series.forEach(function (day, index) {
    const total = Number(day.total) || 0;
    const saves = (Number(day.saves) || 0) + (Number(day.updates) || 0);
    const full = Math.max(total ? 2 : 1, (total / max) * (height - 4));
    const part = total ? (saves / total) * full : 0;
    const group = svg('g', null, svg('title', { text: day.date + ': ' + t('{n} movimientos, {m} de escritura', { n: total, m: saves }) }));
    group.appendChild(svg('rect', { class: 'hit', x: index * slot, y: 0, width: slot, height: height }));
    group.appendChild(svg('rect', { class: 'bar-soft', x: index * slot + slot * 0.2, y: height - full, width: slot * 0.6, height: full }));
    if (part > 0) group.appendChild(svg('rect', { class: 'bar-ink', x: index * slot + slot * 0.2, y: height - part, width: slot * 0.6, height: part }));
    chart.appendChild(group);
  });
  const first = series[0];
  return el('figure', { class: 'figure' }, chart, el('div', { class: 'axis' }, el('span', { text: first ? fmtDay(first.date) : '' }), el('span', { text: t('hoy') })),
    el('figcaption', null, el('span', { class: 'key key-ink', text: t('Memorias guardadas o editadas') }), el('span', { class: 'key key-soft', text: t('Consultas y resto de actividad') })));
}

function spectrumPlaces(items) {
  const times = items.map(function (item) { return Date.parse(item.created_at) || 0; });
  const places = [0];
  for (let i = 1; i < times.length; i += 1) places.push(places[i - 1] + Math.log1p(Math.max(0, times[i] - times[i - 1]) / 3600000) + 0.22);
  const span = places[places.length - 1] || 1;
  return places.map(function (place) { return items.length === 1 ? 50 : 1 + (place / span) * 98; });
}
function hot(item) { return item.status === 'draft' || item.freshness_state === 'needs_review'; }
function spectrumLines(items) {
  const places = spectrumPlaces(items);
  return items.map(function (item, index) {
    const weight = Math.min(1, 0.34 + 0.2 * ((Number(item.revision) || 1) - 1) + (item.pinned ? 0.5 : 0) + 0.12 * (Number(item.duplicate_count) || 0));
    const width = hot(item) || item.pinned ? 3 : weight > 0.5 ? 2.5 : 1.5;
    return svg('rect', { class: 'line' + (hot(item) ? ' line-hot' : ''), x: places[index].toFixed(3) + '%', y: 0, width: width, height: '100%', vars: { '--o': weight.toFixed(2), '--d': Math.round(places[index] * 5) + 'ms' } });
  });
}
function miniSpectrum(items) {
  const sorted = items.slice().sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
  return svg('svg', { class: 'spectrum-mini', 'aria-hidden': 'true' }, spectrumLines(sorted));
}
function spectrum(source) {
  const items = source.slice().sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }).slice(window.innerWidth < 640 ? -60 : 0);
  const places = spectrumPlaces(items);
  const lines = spectrumLines(items);
  const plate = svg('svg', { class: 'plate' + (state.spectrumSeen ? '' : ' plate-draw') }, lines);
  state.spectrumSeen = true;
  const readout = el('p', { class: 'readout' });
  const resting = function () {
    const pending = items.filter(hot).length;
    put(readout, el('span', { text: tn(items.length, t('Tu última memoria'), t('Tus últimas {n} memorias, de la más antigua a la de hoy.', { n: items.length })) }), pending ? el('span', { class: 'key key-hot', text: t('{n} por revisar', { n: pending }) }) : null);
  };
  let at = -1;
  const focusLine = function (index) {
    if (at >= 0) lines[at].classList.remove('line-on');
    at = index;
    if (at < 0) { resting(); return; }
    lines[at].classList.add('line-on');
    const item = items[at];
    put(readout, el('strong', { text: item.title }), el('span', { text: typeLabel(item.type) }), el('span', { text: item.project || '' }), el('span', { text: fmtDay(item.created_at) }));
  };
  const nearest = function (ev) {
    const box = plate.getBoundingClientRect();
    const x = ((ev.clientX - box.left) / box.width) * 100;
    let best = 0;
    places.forEach(function (place, index) { if (Math.abs(place - x) < Math.abs(places[best] - x)) best = index; });
    return best;
  };
  const ticks = [];
  let lastDay = '';
  places.forEach(function (place, index) {
    const label = new Date(items[index].created_at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
    const before = ticks[ticks.length - 1];
    if (label !== lastDay && place < 90 && (!before || place - before[0] > 13)) ticks.push([place, label]);
    lastDay = label;
  });
  const stage = el('div', { class: 'stage', tabindex: '0', role: 'group', 'aria-roledescription': t('espectro de memorias'), 'aria-label': t('{n} memorias en orden de creación. Usa las flechas para recorrerlas e Intro para abrir una.', { n: items.length }), on: {
    pointermove: function (ev) { focusLine(nearest(ev)); },
    pointerleave: function () { focusLine(-1); },
    click: function (ev) { go(hrefTo('observations', items[nearest(ev)].id)); },
    blur: function () { focusLine(-1); },
    keydown: function (ev) {
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -items.length, End: items.length }[ev.key];
      if (step) { ev.preventDefault(); focusLine(Math.max(0, Math.min(items.length - 1, (at < 0 ? items.length : at) + step))); announce(items[at].title); }
      else if (ev.key === 'Enter' && at >= 0) go(hrefTo('observations', items[at].id));
    }
  } }, plate);
  resting();
  return el('figure', { class: 'spectrum' }, stage, el('div', { class: 'ruler', 'aria-hidden': 'true' }, ticks.map(function (tick) { return el('span', { vars: { '--x': tick[0] + '%' }, text: tick[1] }); }), el('span', { class: 'ruler-now', text: t('hoy') })), readout);
}
`;
