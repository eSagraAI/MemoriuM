export const JS_VIEWS_GOVERNANCE = `
// ── Approvals ──────────────────────────────────────────────────────────────
async function viewApprovals(route, seq) {
  const status = route.query.get('status') || 'pending';
  const data = await api('/api/v1/approvals' + buildQuery({ status: status || undefined, limit: 200 }));
  if (!isCurrent(seq)) return;
  const approvals = data.approvals || [];
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t('Filtrar aprobaciones') },
    [['pending', 'Pendientes'], ['', 'Todas'], ['approved', 'Aprobadas'], ['rejected', 'Rechazadas'], ['cancelled', 'Canceladas']].map(function (pair) {
      return el('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': status === pair[0] ? 'true' : 'false', text: t(pair[1]), on: { click: function () { replaceHashQuery('approvals', '', { status: pair[0] }); } } });
    })
  );
  function decide(approval, decision) {
    if (!canApprove()) { showToast(t('Permisos insuficientes para esta acción.'), 'warn'); return; }
    const reasonInput = textarea({ rows: '3', placeholder: t('Motivo de la decisión') });
    openEditor({
      title: decision === 'approve' ? 'Aprobar solicitud' : 'Rechazar solicitud', submitLabel: decision === 'approve' ? 'Aprobar' : 'Rechazar', danger: decision === 'reject',
      content: [el('div', { class: 'stack-sm' },
        el('p', { class: 'small muted', text: t('Entidad') + ': ' + approval.entity_type + ' · ' + approval.entity_id }),
        el('p', { class: 'small muted', text: t('Acción') + ': ' + approval.action }),
        field('Motivo', reasonInput)
      )],
      onSubmit: async function () {
        const body = { decision: decision };
        if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
        const result = await api('/api/v1/approvals/' + encodeURIComponent(approval.id) + '/decide', { method: 'POST', body: body });
        showToast(t('Solicitud') + ' ' + (decision === 'approve' ? t('aprobada') : t('rechazada')) + (result.result && result.result.outcome ? ' · ' + result.result.outcome : ''), 'ok');
        renderRoute(); return true;
      }
    });
  }
  const entityLink = function (approval) {
    if (approval.entity_type === 'observation') return el('a', { href: observationHref(approval.entity_id), text: approval.entity_id });
    if (approval.entity_type === 'session') return el('a', { href: sessionHref(approval.entity_id), text: approval.entity_id });
    return el('span', { class: 'mono', text: approval.entity_id });
  };
  const list = approvals.length === 0
    ? emptyState('☑', 'Sin solicitudes', t('No hay solicitudes de aprobación para este filtro.'))
    : el('div', { class: 'stack' }, approvals.map(function (ap) {
        const actions = [];
        if (ap.status === 'pending' && canApprove()) {
          actions.push(button(t('Aprobar'), function () { decide(ap, 'approve'); }, { small: true, kind: 'primary' }));
          actions.push(button(t('Rechazar'), function () { decide(ap, 'reject'); }, { small: true, kind: 'danger' }));
        }
        return el('article', { class: 'card stack' },
          el('div', { class: 'row-between' },
            el('div', { class: 'row' }, badge(ap.entity_type, 'accent'), badge(ap.action, 'info'), statusBadge(ap.status)),
            el('div', { class: 'list-actions' }, copyIdButton(ap.id))
          ),
          el('div', { class: 'list-main' },
            el('div', { class: 'list-meta' }, el('span', { text: t('Entidad') + ': ' }), entityLink(ap), el('span', { text: t('Solicitada por') + ': ' + (ap.requested_by || '—') }), el('span', { text: t('Creada') + ': ' + fmtDate(ap.created_at) })),
            ap.status !== 'pending' ? el('div', { class: 'list-meta' }, el('span', { text: t('Decidida por') + ': ' + (ap.decided_by || '—') }), el('span', { text: fmtDate(ap.decided_at) }), ap.reason ? el('span', { text: t('Motivo') + ': ' + ap.reason }) : null) : null,
            jsonDetails('Payload', ap.payload)
          ),
          actions.length ? el('div', { class: 'row' }, actions) : null
        );
      }));
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Gobernanza'), title: 'Aprobaciones', lede: t('Compuerta humana: promociones, contextos, reglas y operaciones sensibles requieren aprobación owner/approver. Cada decisión queda auditada.'), actions: [button(t('Actualizar'), function () { renderRoute(); })] }),
    tabs,
    list
  ));
}

// ── Privacy reviews ────────────────────────────────────────────────────────
async function viewPrivacy(route, seq) {
  const status = route.query.get('status') || 'pending';
  const data = await api('/api/v1/privacy/reviews' + buildQuery({ status: status || undefined, limit: 200 }));
  if (!isCurrent(seq)) return;
  const reviews = data.reviews || [];
  const tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': t('Filtrar revisiones de privacidad') },
    [['pending', 'Pendientes'], ['', 'Todas'], ['redacted', 'Redactadas'], ['kept', 'Mantenidas'], ['suppressed', 'Suprimidas']].map(function (pair) {
      return el('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': status === pair[0] ? 'true' : 'false', text: t(pair[1]), on: { click: function () { replaceHashQuery('privacy', '', { status: pair[0] }); } } });
    })
  );
  function scanModal() {
    const typeSelect = selectBox([{ value: 'observation', label: 'observation' }, { value: 'skill', label: 'skill' }], 'observation', null);
    const idInput = input({ type: 'text', placeholder: 'obs_… / skl_…', autocomplete: 'off' });
    openEditor({
      title: 'Escanear privacidad', submitLabel: 'Escanear',
      content: [noticeBox(t('El escaneo crea o actualiza una revisión de privacidad con preview redactada; no modifica el contenido hasta que decidas.'), 'info'),
        el('div', { class: 'form-grid' }, field('Tipo de entidad', typeSelect), field('ID', idInput))],
      onSubmit: async function () {
        if (!idInput.value.trim()) throw new Error(t('Introduce un ID.'));
        const result = await api('/api/v1/privacy/reviews', { method: 'POST', body: { entity_type: typeSelect.value, entity_id: idInput.value.trim() } });
        const flags = result.flags || {};
        showToast(t('Escaneo completado') + ' · ' + (flags.has_secrets ? t('secretos') : flags.has_pii ? t('PII') : t('sin hallazgos')), flags.has_secrets ? 'bad' : flags.has_pii ? 'warn' : 'ok');
        replaceHashQuery('privacy', '', { status: '' });
        return true;
      }
    });
  }
  function forgetModal() {
    const subjectInput = input({ type: 'text', placeholder: t('Email, usuario o identificador del sujeto'), autocomplete: 'off' });
    const confirmInput = input({ type: 'text', placeholder: 'FORGET', autocomplete: 'off' });
    const confirmField = field(t('Confirmar purga'), confirmInput, t('Escribe FORGET para ejecutar la purga real.'));
    let dryRunMode = true;
    const syncConfirmField = function () {
      confirmField.hidden = dryRunMode;
      confirmInput.disabled = dryRunMode;
      if (dryRunMode) confirmInput.value = '';
    };
    const dryBox = checkBox('Solo simulación (dry run)', true, function (checked) {
      dryRunMode = checked;
      syncConfirmField();
    });
    syncConfirmField();
    const resultBox = el('div', { class: 'stack-sm' });
    openEditor({
      title: 'Forget subject', submitLabel: t('Ejecutar'),
      content: [noticeBox(t('Borra observaciones, skills, prompts y evidencia de outcomes que coincidan con el sujeto, dejando auditoría con hash (sin el valor del sujeto). Empieza siempre con dry run.'), 'warn'),
        el('div', { class: 'form-grid' }, el('div', { class: 'span-all' }, field('Sujeto', subjectInput)), dryBox, el('div', { class: 'span-all' }, confirmField)), resultBox],
      onSubmit: async function () {
        if (!subjectInput.value.trim()) throw new Error(t('Introduce un sujeto.'));
        const dryRun = dryRunMode;
        const confirmation = confirmInput.value.trim();
        if (!dryRun && confirmation !== 'FORGET') {
          throw new Error(t('Escribe FORGET para confirmar la purga real.'));
        }
        const result = await api('/api/v1/privacy/forget-subject', { method: 'POST', body: { subject: subjectInput.value.trim(), dry_run: dryRun } });
        const counts = result.counts || {};
        const summary = t('Observaciones') + ': ' + counts.observations + ' · Skills: ' + counts.skills + ' · Prompts: ' + counts.prompts + ' · Outcomes: ' + counts.outcome_evidence;
        if (result.dry_run) {
          setChildren(resultBox, noticeBox(t('Dry run') + ' · subject_hash ' + result.subject_hash + ' · ' + summary, 'info'));
          return false;
        }
        showToast(t('Purga completada') + ' · ' + summary, 'ok');
        renderRoute();
        return true;
      }
    });
  }
  function decideModal(review, decision) {
    const labels = { redact: 'Redactar', keep: 'Mantener', suppress: 'Suprimir' };
    const reasonInput = textarea({ rows: '3', placeholder: t('Motivo de la decisión') });
    openEditor({
      title: labels[decision] + ' ' + t('revisión de privacidad'), submitLabel: labels[decision], danger: decision === 'suppress',
      content: [el('div', { class: 'stack-sm' },
        el('p', { class: 'small muted', text: review.entity_type + ' · ' + review.entity_id }),
        decision === 'suppress' ? noticeBox(t('Suprimir oculta/elimina la entidad según la política; la decisión queda auditada.'), 'warn') : decision === 'redact' ? noticeBox(t('Redactar reemplaza secretos/PII por marcadores en el contenido almacenado.'), 'info') : noticeBox(t('Mantener conserva el contenido y registra la excepción revisada.'), 'info'),
        field('Motivo', reasonInput)
      )],
      onSubmit: async function () {
        const body = { decision: decision };
        if (reasonInput.value.trim()) body.reason = reasonInput.value.trim();
        const result = await api('/api/v1/privacy/reviews/' + encodeURIComponent(review.id) + '/decide', { method: 'POST', body: body });
        showToast(t('Decisión aplicada') + ' · ' + result.decision + (result.entity_updated ? ' · ' + t('entidad actualizada') : ''), 'ok');
        renderRoute(); return true;
      }
    });
  }
  const list = reviews.length === 0
    ? emptyState('◉', 'Sin revisiones de privacidad', t('Escanea una observación o skill para crear una revisión.'))
    : el('div', { class: 'stack' }, reviews.map(function (review) {
        const flags = review.flags || {};
        const flagItems = [];
        if (flags.has_secrets) flagItems.push(badge(t('Secretos'), 'bad'));
        if (flags.has_pii) flagItems.push(badge('PII', 'warn'));
        if (Array.isArray(flags.secret_kinds)) flags.secret_kinds.forEach(function (k) { flagItems.push(badge('secret:' + k, 'bad')); });
        if (Array.isArray(flags.pii_kinds)) flags.pii_kinds.forEach(function (k) { flagItems.push(badge('pii:' + k, 'warn')); });
        const actions = [];
        if (review.status === 'pending' && canApprove()) {
          actions.push(button(t('Redactar'), function () { decideModal(review, 'redact'); }, { small: true, kind: 'primary' }));
          actions.push(button(t('Mantener'), function () { decideModal(review, 'keep'); }, { small: true }));
          actions.push(button(t('Suprimir'), function () { decideModal(review, 'suppress'); }, { small: true, kind: 'danger' }));
        }
        return el('article', { class: 'card stack' },
          el('div', { class: 'row-between' },
            el('div', { class: 'row' }, badge(review.entity_type, 'accent'), statusBadge(review.status), flagItems),
            el('div', { class: 'list-actions' }, copyIdButton(review.id))
          ),
          el('div', { class: 'list-meta' },
            el('span', { text: t('Entidad') + ': ' }),
            review.entity_type === 'observation' ? el('a', { href: observationHref(review.entity_id), text: review.entity_id }) : el('span', { class: 'mono', text: review.entity_id }),
            el('span', { text: t('Creada') + ': ' + fmtDate(review.created_at) }),
            review.decided_by ? el('span', { text: t('Decidida por') + ': ' + review.decided_by }) : null,
            review.decided_at ? el('span', { text: fmtDate(review.decided_at) }) : null,
            review.decision_reason ? el('span', { text: t('Motivo') + ': ' + review.decision_reason }) : null
          ),
          el('div', { class: 'stack-sm' }, el('h3', { class: 'small muted', text: t('Preview redactada') }), el('pre', { class: 'pre', text: review.redacted_preview || '' })),
          actions.length ? el('div', { class: 'row' }, actions) : null
        );
      }));
  const headActions = [];
  if (canApprove()) {
    headActions.push(button(t('Escanear entidad'), function () { scanModal(); }, { kind: 'primary' }));
    headActions.push(button(t('Forget subject'), function () { forgetModal(); }, { kind: 'ghost' }));
  }
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Gobernanza'), title: 'Privacidad', lede: t('Escaneos y decisiones de privacidad: secretos de alta confianza bloquean duro; PII es flag suave con revisión auditada (redact/keep/suppress).'), actions: headActions.concat([button(t('Actualizar'), function () { renderRoute(); })]) }),
    noticeBox(t('La privacidad es una frontera real en el servidor: ámbito private, prompts y secretos se rechazan o bloquean según la política; este panel solo muestra previews redactadas.'), 'info'),
    tabs,
    list
  ));
}

// ── Prompts ────────────────────────────────────────────────────────────────
async function viewPrompts(route, seq) {
  const data = await api('/api/v1/dashboard/prompts' + buildQuery(scopeParams({ limit: 200 })));
  if (!isCurrent(seq)) return;
  const prompts = data.prompts || [];
  const actions = [button(t('Actualizar'), function () { renderRoute(); })];
  const policyText = data.policy === 'local' ? t('Modo local (dispositivo): prompts permitidos con opt-in explícito, redactados y excluidos de export por defecto.') : data.policy === 'shared_allowed' ? t('Workspace con shared_transport_allow_prompts activado (decisión auditada).') : t('Prompts bloqueados en transporte compartido (shared_transport_allow_prompts=false).');
  const body = [];
  body.push(noticeBox(policyText, data.allowed ? 'info' : 'warn'));
  if (!data.allowed) {
    body.push(emptyState('❝', 'Prompts bloqueados', (data.reason || '') + '. ' + t('Un owner puede habilitar shared_transport_allow_prompts; la activación queda auditada.')));
  } else if (prompts.length === 0) {
    body.push(emptyState('❝', 'Sin prompts almacenados', t('Los prompts solo se capturan con opt-in explícito (save_prompt) y se redactan al guardarse.')));
  } else {
    body.push(el('div', { class: 'stack' }, prompts.map(function (prompt) {
      const delAction = isOwner() ? button(t('Eliminar'), async function () {
        const ok = await confirmDialog({ title: 'Eliminar prompt', message: t('El borrado de un prompt es definitivo y queda auditado. ¿Continuar?'), confirmLabel: 'Eliminar', danger: true });
        if (!ok) return;
        try { await api('/api/v1/dashboard/prompts/' + encodeURIComponent(prompt.id), { method: 'DELETE' }); showToast(t('Prompt eliminado'), 'ok'); renderRoute(); }
        catch (err) { showErrorToast(err); }
      }, { small: true, kind: 'danger' }) : null;
      return el('article', { class: 'card stack' },
        el('div', { class: 'row-between' },
          el('div', { class: 'row' }, badge(prompt.project || t('Sin proyecto'), 'info'), prompt.session_id ? el('a', { class: 'small', href: sessionHref(prompt.session_id), text: t('Sesión') + ' ' + shortId(prompt.session_id) }) : null, el('span', { class: 'small muted', text: fmtDate(prompt.created_at) })),
          el('div', { class: 'list-actions' }, copyIdButton(prompt.id), delAction)
        ),
        el('pre', { class: 'pre', text: prompt.content || '' }),
        el('div', { class: 'list-meta' }, el('span', { class: 'mono tiny', text: 'hash: ' + prompt.content_hash }), prompt.inbox_key ? el('span', { class: 'mono tiny', text: 'inbox: ' + prompt.inbox_key }) : null)
      );
    })));
  }
  setView(seq, el('div', { class: 'stack' },
    pageHead({ eyebrow: t('Memoria'), title: 'Prompts', lede: t('Prompts guardados con opt-in explícito. Se redactan antes de almacenar y nunca salen del dispositivo salvo política explícita del workspace.'), actions: actions }),
    body
  ));
}
`;
