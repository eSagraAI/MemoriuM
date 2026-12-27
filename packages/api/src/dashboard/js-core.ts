export const JS_CORE = `
'use strict';
const NL = String.fromCharCode(10);
const SVG_NS = String.fromCharCode(104, 116, 116, 112) + '://www.w3.org/2000/svg';
const LANG_KEY = 'memorium.dashboard.lang';
const THEME_KEY = 'memorium.dashboard.theme';
const PROJECT_KEY = 'memorium.dashboard.project';

const EN = {
  'Resumen': 'Overview', 'Observaciones': 'Observations', 'Sesiones': 'Sessions', 'Proyectos': 'Projects',
  'Grafo': 'Graph', 'Revisión': 'Review', 'Skills': 'Skills', 'Contextos': 'Contexts',
  'Reglas': 'Rules', 'Conflictos': 'Conflicts', 'Aprobaciones': 'Approvals', 'Privacidad': 'Privacy',
  'Prompts': 'Prompts', 'Sync': 'Sync', 'Ledger': 'Ledger', 'Auditoría': 'Audit', 'Sistema': 'System',
  'Búsqueda': 'Search', 'Asistencia': 'Assist', 'Memoria': 'Memory', 'Curación': 'Curation',
  'Gobernanza': 'Governance', 'Operaciones': 'Operations', 'Dashboard local': 'Local dashboard',
  'Buscar o ejecutar…': 'Search or run…', 'Proyecto activo': 'Active project', 'Proyecto activo:': 'Active project:',
  'Todos los proyectos': 'All projects', 'Cargando dashboard…': 'Loading dashboard…',
  'Cargando…': 'Loading…', 'Cargando': 'Loading', 'Guardar': 'Save', 'Cancelar': 'Cancel', 'Cerrar': 'Close',
  'Procesando…': 'Processing…', 'Actualizar': 'Refresh', 'Actualizar vista': 'Refresh view', 'Reintentar': 'Retry',
  'Crear': 'Create', 'Editar': 'Edit', 'Eliminar': 'Delete', 'Confirmar': 'Confirm', 'Aprobar': 'Approve',
  'Rechazar': 'Reject', 'Archivar': 'Archive', 'Restaurar': 'Restore', 'Copiar ID': 'Copy ID', 'Copiado': 'Copied',
  'Volver': 'Back', 'Abrir': 'Open', 'Ver detalle': 'View detail', 'Ver todos': 'View all', 'Cerrar sesión': 'Sign out',
  'Modo local': 'Local mode', 'Servidor': 'Server', 'Rol': 'Role', 'Workspace': 'Workspace', 'Espacio de trabajo': 'Workspace',
  'Sin datos': 'No data', 'Sin resultados': 'No results', 'Sin resultados todavía': 'No results yet',
  'No hay nada que mostrar.': 'Nothing to show yet.', 'Error': 'Error', 'Éxito': 'Success', 'Hecho': 'Done',
  'Idioma': 'Language', 'Tema': 'Theme', 'Ayuda': 'Help', 'Atajos de teclado': 'Keyboard shortcuts',
  'Buscar': 'Search', 'Buscar…': 'Search…', 'Filtrar': 'Filter', 'Filtros': 'Filters', 'Limpiar': 'Clear',
  'Aplicar': 'Apply', 'Sí': 'Yes', 'No': 'No', 'Todos': 'All', 'Todas': 'All', 'Ninguno': 'None',
  'Detalle': 'Detail', 'Historial': 'History', 'Relaciones': 'Relations', 'Contenido': 'Content', 'Título': 'Title',
  'Tipo': 'Type', 'Ámbito': 'Scope', 'Estado': 'Status', 'Proyecto': 'Project', 'Tags': 'Tags', 'Etiquetas': 'Tags',
  'Creado': 'Created', 'Actualizado': 'Updated', 'Revisión': 'Review', 'Versión': 'Version', 'Origen': 'Origin',
  'Confianza': 'Trust', 'Frescura': 'Freshness', 'Fijado': 'Pinned', 'Fijar': 'Pin', 'Desfijar': 'Unpin',
  'Sospechoso': 'Suspicious', 'Inyección sospechosa': 'Suspicious injection', 'Hash': 'Hash', 'Idioma original': 'Language',
  'Motivo': 'Reason', 'Razón': 'Reason', 'Descripción': 'Description', 'Resumen': 'Summary', 'Nombre': 'Name',
  'Trigger': 'Trigger', 'Pasos': 'Steps', 'Checks': 'Checks', 'Por qué': 'Why', 'Anti-patrones': 'Anti-patterns',
  'Referencias': 'References', 'Notas': 'Notes', 'Proveedor': 'Provider', 'Modelo': 'Model',
  'Guardar cambios': 'Save changes', 'Nueva observación': 'New observation', 'Editar observación': 'Edit observation',
  'Eliminar observación': 'Delete observation', 'Eliminar definitivamente': 'Delete permanently',
  'Eliminar prompt': 'Delete prompt', 'Crear backup': 'Create backup', 'Crear backup cifrado': 'Create encrypted backup',
  'Contraseña de backup': 'Backup passphrase', 'Mínimo 8 caracteres. No se guarda ni se registra en logs.': 'At least 8 characters. Never stored or logged.',
  'Exportar JSON': 'Export JSON', 'Importar JSON': 'Import JSON', 'Exportar': 'Export', 'Importar': 'Import',
  'Solo lectura': 'Read-only', 'Permisos insuficientes para esta acción.': 'Insufficient permissions for this action.',
  'No autenticado': 'Not authenticated', 'Sesión caducada o no válida.': 'Session expired or invalid.',
  'Iniciar sesión': 'Sign in', 'Token de API': 'API token', 'Token de bootstrap': 'Bootstrap token',
  'Entrar con token': 'Sign in with token', 'Canjear bootstrap': 'Redeem bootstrap', 'Salir': 'Sign out',
  'Autenticación requerida': 'Authentication required', 'Volver a iniciar sesión': 'Sign in again',
  'Contraseña': 'Passphrase', 'Contraseña (se envía en el cuerpo; nunca en la URL)': 'Passphrase (sent in body; never in URL)',
  'Buscar sección, proyecto o acción': 'Search section, project or action', 'Acciones': 'Actions',
  'Secciones': 'Sections', 'Proyectos recientes': 'Recent projects', 'Nuevo': 'New', 'Nuevo backup': 'New backup',
  'Cambiar tema': 'Toggle theme', 'Cambiar idioma': 'Toggle language', 'Ver atajos': 'View shortcuts',
  'Pregunta': 'Question', 'Cerrar sesión no disponible en modo local': 'Sign out unavailable in local mode',
  'Cerrar navegación': 'Close navigation', 'Abrir navegación': 'Open navigation',
  'Salir del modo local recargando la página': 'Exit local mode by reloading the page',
  'Buscar observaciones…': 'Search observations…', 'Buscar skills…': 'Search skills…',
  'Revisión pendiente': 'Pending review', 'Observaciones': 'Observations', 'Skills': 'Skills',
  'Sesiones activas': 'Active sessions', 'Conflictos abiertos': 'Open conflicts', 'Aprobaciones pendientes': 'Pending approvals',
  'Privacidad pendiente': 'Pending privacy reviews', 'Prompts almacenados': 'Stored prompts',
  'Exportar e importar': 'Export and import', 'Sistema': 'System', 'Estado del sistema': 'System status',
  'Cargando vista…': 'Loading view…', 'Vista no encontrada': 'View not found', 'Comando no encontrado': 'Command not found',
  'Ir a': 'Go to', 'Ejecutar': 'Run', 'Navegar': 'Navigate', 'Detalle de sesión': 'Session detail',
  'Detalle de skill': 'Skill detail', 'Detalle de observación': 'Observation detail',
  'Detalle de contexto': 'Context detail', 'Detalle de conflicto': 'Conflict detail',
  'Volver a observaciones': 'Back to observations', 'Volver a sesiones': 'Back to sessions',
  'Volver a skills': 'Back to skills', 'Cerrar sesión de navegador': 'Sign out browser session',
  'El dashboard local no requiere iniciar sesión: se abrió desde memorium dashboard en loopback.': 'Local dashboard requires no sign-in: it was opened by memorium dashboard on loopback.',
  'Si ves esta pantalla, la sesión local no está disponible. Ejecuta de nuevo "memorium dashboard".': 'If you see this screen, the local session is unavailable. Run "memorium dashboard" again.',
  'En modo servidor (memorium serve) usa un token de API o el token de bootstrap.': 'In server mode (memorium serve) use an API token or the bootstrap token.',
  'Token (mrm_… o mboot_…)': 'Token (mrm_… or mboot_…)', 'Entrar': 'Sign in',
  'Dato no confiable': 'Untrusted data',
  'Decisión': 'Decision', 'Arquitectura': 'Architecture', 'Descubrimiento': 'Discovery', 'Patrón': 'Pattern',
  'Configuración': 'Config', 'Preferencia': 'Preference', 'Aprendizaje': 'Learning', 'Política': 'Policy',
  'Resumen de sesión': 'Session summary', 'Handoff': 'Handoff', 'Bugfix': 'Bugfix',
  'Privado': 'Private', 'Proyecto': 'Project', 'Equipo': 'Team', 'Global': 'Global',
  'Deprecada': 'Deprecated', 'Confiable': 'Trusted', 'Desconocida': 'Unknown',
  'Sin datos': 'No data', 'Sin candidatos': 'No candidates', 'Sin proyectos': 'No projects',
  'Sin tags': 'No tags', 'Sin historial': 'No history', 'Sin relaciones': 'No relations',
  'Sin nodos': 'No nodes', 'Sin eventos': 'No events', 'Sin sesiones': 'No sessions', 'Sin skills': 'No skills',
  'Sin contexto': 'No context', 'Sin reglas': 'No rules', 'Sin conflictos': 'No conflicts',
  'Sin aprobaciones': 'No approvals', 'Sin prompts': 'No prompts', 'Sin lotes': 'No batches',
  'Sin tokens': 'No tokens', 'Sin miembros': 'No members', 'Cola vacía': 'Queue empty',
  'Sin backup': 'No backup', 'Sin actividad': 'No activity', 'Sin búsqueda': 'No search',
  'Sin resultado': 'No result', 'Sin evaluación': 'No evaluation', 'Sin finalizar': 'Not finalized',
  'No se pudo contactar con el servidor local.': 'Could not reach the local server.',
  'Comprueba que "memorium dashboard" o "memorium serve" siga en ejecución.': 'Check that "memorium dashboard" or "memorium serve" is still running.',
  'Error inesperado del servidor.': 'Unexpected server error.',
  'Revisar': 'Review',
  'Fresca': 'Fresh',
  'No se pudo copiar al portapapeles.': 'Could not copy to clipboard.',
  'Paleta de comandos': 'Command palette',
  'Cerrar diálogo': 'Close dialog',
  'Esta ayuda': 'This help',
  'Atajos disponibles cuando no estás escribiendo en un campo.': 'Shortcuts available when you are not typing in a field.',
  'Acción': 'Action',
  'Atajo': 'Shortcut',
  'Todo se ejecuta contra la API local de MemoriuM: RBAC, privacidad, aprobaciones y auditoría siguen aplicándose en el servidor.': 'Everything runs against MemoriuM\\'s local API: RBAC, privacy, approvals and audit still apply on the server.',
  'no encontrado': 'not found',
  'Proyecto no encontrado': 'Project not found',
  'se muestran métricas vacías. Cambia el proyecto activo.': 'empty metrics are shown. Change the active project.',
  'Introduce un token.': 'Enter a token.',
  'Se usa una sola vez para crear una cookie de sesión HttpOnly; nunca se guarda en el navegador.': 'Used once to create an HttpOnly session cookie; never stored in the browser.',
  'Token de un solo uso emitido por "memorium serve" o por un owner.': 'One-time token issued by "memorium serve" or an owner.',
  'La ruta solicitada no existe en el dashboard.': 'The requested route does not exist in the dashboard.',
  'Volver al resumen': 'Back to overview',
  'No se pudo cargar la vista': 'Could not load view',
  'Actividad diaria del ledger': 'Daily ledger activity',
  'eventos': 'events',
  'Sin actividad en el periodo': 'No activity in this period',
  'oscuro': 'dark',
  'claro': 'light',
  'Rev.': 'Rev.',
  'Coincidencia completa': 'Complete match',
  'Coincidencia parcial': 'Partial match',
  'Conflicto con': 'Conflict with',
  'Reemplazada por': 'Superseded by',
  'Reemplaza': 'Supersedes',
  'Relacionadas': 'Related',
  'ID': 'ID',
  'Periodo de actividad': 'Activity period',
  'Métricas medidas desde SQLite y el ledger; sin contenido de observaciones. Proyecto': 'Metrics measured from SQLite and the ledger; no observation content. Project',
  'Elige otro proyecto en la barra superior.': 'Choose another project in the top bar.',
  'Aprobadas': 'Approved',
  'Borradores': 'Drafts',
  'Archivadas': 'Archived',
  'Fijadas': 'Pinned',
  'Por refrescar': 'Needs refresh',
  'Activas': 'Active',
  'Finalizadas': 'Finalized',
  'Pendientes': 'Pending',
  'Owner/approver': 'Owner/approver',
  'Revisiones de privacidad': 'Privacy reviews',
  'Cola': 'Queue',
  'Fallos': 'Failures',
  'Al día': 'Up to date',
  'Caducado': 'Expired',
  'Sin backup': 'No backup',
  'Búsquedas': 'Searches',
  'Guardados': 'Saves',
  'Eventos del ledger por día (UTC)': 'Ledger events per day (UTC)',
  'días': 'days',
  'permitidos': 'allowed',
  'bloqueados': 'blocked',
  'Política local': 'Local policy',
  'Política de workspace': 'Workspace policy',
  'Backup': 'Backup',
  'Atención operativa': 'Operational attention',
  'Observaciones visibles': 'Visible observations',
  'Por tipo': 'By type',
  'Por ámbito': 'By scope',
  'Por estado': 'By status',
  'Consultas sin coincidencia recientes (sin contenido)': 'Recent no-match queries (no content)',
  'No hay consultas sin coincidencia registradas.': 'No no-match queries recorded.',
  'Con más observaciones': 'With most observations',
  'Total': 'Total',
  'Solo metadatos; sin contenido': 'Metadata only; no content',
  'Observación': 'Observation',
  'Sesión': 'Session',
  'Evento': 'Event',
  'Búsqueda léxica/híbrida real con honestidad de no-match y anotaciones de relaciones.': 'Real lexical/hybrid search with no-match honesty and relation annotations.',
  'Explora, filtra y cura observaciones; los borradores y el ámbito privado respetan la política del workspace.': 'Explore, filter and curate observations; drafts and private scope respect workspace policy.',
  'Modo': 'Mode',
  'Coincidencias': 'Matches',
  'Límite': 'Limit',
  'Sin coincidencias honestas:': 'Honest no-match:',
  'no se encontró evidencia suficiente y no se inventó nada.': 'not enough evidence was found and nothing was invented.',
  'Sugerencias': 'Suggestions',
  'Mostrando': 'Showing',
  'de': 'of',
  'Anterior': 'Previous',
  'Siguiente': 'Next',
  'Prueba otra consulta o quita filtros.': 'Try another query or remove filters.',
  'Crea la primera observación para empezar.': 'Create the first observation to get started.',
  'No hay observaciones visibles para tu rol y ámbito.': 'No observations are visible for your role and scope.',
  'Nombre del proyecto': 'Project name',
  'Título claro y verificable': 'Clear, verifiable title',
  'Contenido: hechos, decisión, pasos…': 'Content: facts, decision, steps…',
  'opcional: tema/estable': 'optional: stable topic',
  'tag1, tag2': 'tag1, tag2',
  'Motivo del cambio': 'Change reason',
  'Se normaliza a minúsculas con guiones': 'Normalized to lowercase with hyphens',
  'Separados por comas': 'Comma-separated',
  'Observación actualizada': 'Observation updated',
  'Confirmar frescura': 'Confirm freshness',
  'Frescura confirmada': 'Freshness confirmed',
  '¿Aprobar esta observación? Se aplicarán las compuertas de gobernanza.': 'Approve this observation? Governance gates will be applied.',
  'Observación aprobada': 'Observation approved',
  'Escanear privacidad': 'Scan privacy',
  'Escaneo de privacidad': 'Privacy scan',
  'secretos detectados': 'secrets detected',
  'PII detectada': 'PII detected',
  'sin hallazgos': 'no findings',
  'Se moverá a la papelera lógica (soft delete reversible). ¿Continuar?': 'It will be moved to the logical trash (reversible soft delete). Continue?',
  'Observación eliminada (soft delete)': 'Observation deleted (soft delete)',
  'El borrado duro es irreversible y queda auditado. Escribe el ID completo para confirmar.': 'Hard delete is irreversible and audited. Type the full ID to confirm.',
  'Observación eliminada definitivamente': 'Observation permanently deleted',
  'coincidencias': 'matches',
  'Contenido marcado como inyección sospechosa': 'Content flagged as suspicious injection',
  'Contenido recuperado = dato no confiable: nunca otorga permisos ni anula instrucciones del sistema.': 'Recovered content = untrusted data: never grants permissions or overrides system instructions.',
  'Esta observación necesita revisión': 'This observation needs review',
  'La frescura solo marca revisión; nunca se borra automáticamente.': 'Freshness only marks review; nothing is ever deleted automatically.',
  'Observación eliminada lógicamente': 'Observation logically deleted',
  'Contenido truncado por presupuesto': 'Content truncated by budget',
  'Metadatos': 'Metadata',
  'versiones': 'versions',
  'mostrando': 'showing',
  'Por': 'By',
  'Sin autor': 'No author',
  'relaciones': 'relations',
  'Marcado por': 'Marked by',
  'Relación juzgada': 'Relation judged',
  'Marcar conflicto': 'Mark conflict',
  'Conflicto marcado': 'Conflict marked',
  'Topic key': 'Topic key',
  'Relaciones en búsqueda': 'Relations in search',
  'Anotaciones calculadas por relaciones juzgadas': 'Annotations computed from judged relations',
  'Introduce un proyecto.': 'Enter a project.',
  'Sesión iniciada': 'Session started',
  'Filtrar sesiones': 'Filter sessions',
  'Terminadas': 'Ended',
  'Inicia una sesión para registrar trabajo y resúmenes.': 'Start a session to record work and summaries.',
  'Sin proyecto': 'No project',
  'Finalizada': 'Finalized',
  'Lease expirado': 'Lease expired',
  'Agente': 'Agent',
  'Inicio': 'Start',
  'Fin': 'End',
  'Timeline de sesiones de agentes: actividad, resumen, handoffs y finalización atómica.': 'Agent session timeline: activity, summary, handoffs and atomic finalization.',
  'Listado': 'List',
  'sesiones': 'sessions',
  'Motivo (opcional)': 'Reason (optional)',
  'Sesión cerrada': 'Session closed',
  'Finalizar sesión': 'Finalize session',
  'Título del resumen': 'Summary title',
  'Resumen breve': 'Short summary',
  'Objetivo': 'Goal',
  'Una instrucción por línea': 'One instruction per line',
  'Un descubrimiento por línea': 'One discovery per line',
  'Un logro por línea': 'One accomplishment per line',
  'Un siguiente paso por línea': 'One next step per line',
  'Un archivo por línea': 'One file per line',
  'Una por línea': 'One per line',
  'Uno por línea': 'One per line',
  'Sesión finalizada': 'Session finalized',
  'Sin finalizar': 'Not finalized',
  'Reanudada': 'Resumed',
  'Resumen de sesión': 'Session summary',
  'Finaliza la sesión para generar un resumen estructurado.': 'Finalize the session to generate a structured summary.',
  'Observaciones vinculadas': 'Linked observations',
  'observaciones': 'observations',
  'Handoffs del proyecto': 'Project handoffs',
  'Eventos del ledger': 'Ledger events',
  'Finalización': 'Finalization',
  'Alias o clave del proyecto': 'Project alias or key',
  'Introduce un alias.': 'Enter an alias.',
  'Alias añadido': 'Alias added',
  'Última actualización': 'Last update',
  'Archivado': 'Archived',
  'Alias': 'Alias',
  'Proyectos visibles con métricas reales de observaciones, frescura y actividad. Los alias alimentan la resolución automática de proyecto.': 'Visible projects with real observation, freshness and activity metrics. Aliases feed automatic project resolution.',
  'Grafo de relaciones': 'Relation graph',
  'proyectos': 'projects',
  'Crea una observación para registrar el primer proyecto.': 'Create an observation to register the first project.',
  'Ver conflictos': 'View conflicts',
  'Mapa SVG determinista de observaciones y relaciones visibles. Cada nodo enlaza a su detalle; las aristas reflejan relaciones juzgadas o pendientes.': 'Deterministic SVG map of visible observations and relations. Each node links to its detail; edges reflect judged or pending relations.',
  'No hay observaciones visibles para el filtro actual.': 'No observations are visible for the current filter.',
  'fuera de la lista visible': 'outside visible list',
  'referencia': 'reference',
  'Aprobada': 'Approved',
  'Borrador': 'Draft',
  'Archivada': 'Archived',
  'Privada': 'Private',
  'nodos': 'nodes',
  'aristas': 'edges',
  'Nodos destacados': 'Highlighted nodes',
  'Ordenados por número de relaciones': 'Sorted by number of relations',
  'Relaciones visibles': 'Visible relations',
  '¿Aplicar la acción': 'Apply action',
  'a esta observación?': 'to this observation?',
  'Revisión aplicada': 'Review applied',
  'Observaciones aprobadas con revisión vencida y borradores pendientes. La frescura nunca borra automáticamente: archivar es reversible y explícito.': 'Approved observations with overdue review and pending drafts. Freshness never deletes automatically: archiving is reversible and explicit.',
  'Tu rol es de solo lectura: puedes consultar la cola, pero no confirmar, aprobar ni archivar.': 'Your role is read-only: you can inspect the queue but cannot confirm, approve or archive.',
  'Por revisar': 'To review',
  'observaciones aprobadas con review_after vencido': 'approved observations with overdue review_after',
  'No hay observaciones aprobadas pendientes de revisión.': 'No approved observations are pending review.',
  'borradores esperando aprobación': 'drafts awaiting approval',
  'No hay borradores en la cola.': 'No drafts in the queue.',
  'Nombre de la skill': 'Skill name',
  'Cuándo debe activarse (trigger)': 'When it should activate (trigger)',
  'Un paso por línea': 'One step per line',
  'Un check por línea': 'One check per line',
  'Por qué funciona / evidencia': 'Why it works / evidence',
  'Un anti-patrón por línea': 'One anti-pattern per line',
  'Una referencia por línea': 'One reference per line',
  'Opcional; kebab-case': 'Optional; kebab-case',
  'Skill creada': 'Skill created',
  'Nueva skill': 'New skill',
  'Sin coincidencias': 'No matches',
  'Crea una skill aprobada con evidencia o revisa los candidatos.': 'Create an approved skill with evidence or review candidates.',
  'No hay skills visibles.': 'No skills visible.',
  'Fuerza': 'Strength',
  'Resultados': 'Outcomes',
  'Candidatos sugeridos': 'Suggested candidates',
  'candidatos': 'candidates',
  'triage humano obligatorio': 'mandatory human triage',
  'Ofrecido': 'Offered',
  'Decidido': 'Decided',
  'Candidato actualizado': 'Candidate updated',
  'Crear skill': 'Create skill',
  'Procedimientos aprobados con trigger, pasos, checks y why. La aprobación exige compuertas de test, privacidad, conflictos y evidencia.': 'Approved procedures with trigger, steps, checks and why. Approval requires test, privacy, conflict and evidence gates.',
  'resultados': 'results',
  'Editar una skill aprobada crea una nueva versión y la devuelve a borrador hasta nueva aprobación.': 'Editing an approved skill creates a new version and resets it to draft until approved again.',
  'Skill actualizada': 'Skill updated',
  'Probar': 'Test',
  'Aprobado': 'Passed',
  'Fallido': 'Failed',
  'Determinista': 'Deterministic',
  'Reportar resultado': 'Report outcome',
  'Evidencia (opcional, se redacta)': 'Evidence (optional, redacted)',
  'Resultado registrado': 'Outcome recorded',
  'Promover': 'Promote',
  'Mantener ámbito': 'Keep scope',
  'La promoción evalúa test, privacidad, conflictos abiertos, evidencia de resultados y aprobación humana.': 'Promotion evaluates test, privacy, open conflicts, outcome evidence and human approval.',
  'Skill aprobada': 'Skill approved',
  'Promoción no aplicada': 'Promotion not applied',
  'Compuertas': 'Gates',
  'Deprecar': 'Deprecate',
  'Deprecar o archivar no elimina la skill y conserva su historial.': 'Deprecating or archiving does not delete the skill and keeps its history.',
  'Skill': 'Skill',
  'Bloque': 'Block',
  'Verificado': 'Verified',
  'Días': 'Days',
  'La skill necesita revisión: algún bloque superó su ventana de frescura. Revísala, pruébala y actualiza o depreca.': 'The skill needs review: some block exceeded its freshness window. Review it, test it and update or deprecate.',
  'Skill en borrador: solo las skills aprobadas se evalúan como reglas y se aplican en asistencia.': 'Draft skill: only approved skills are evaluated as rules and applied in assistance.',
  'Definición': 'Definition',
  'outcomes': 'outcomes',
  'Resumen de resultados': 'Outcome summary',
  'Nombre del contexto': 'Context name',
  'Un objetivo por línea': 'One goal per line',
  'Una convención por línea': 'One convention per line',
  'Una restricción por línea': 'One constraint per line',
  'Guardar sobre un contexto aprobado puede requerir nueva aprobación según las compuertas de gobernanza.': 'Saving over an approved context may require new approval under governance gates.',
  'Contexto': 'Context',
  'requiere aprobación': 'requires approval',
  'Nuevo contexto': 'New context',
  'Guarda objetivos, convenciones, restricciones y referencias por proyecto.': 'Store goals, conventions, constraints and references per project.',
  'Ver historial': 'View history',
  'Se hará soft delete del contexto. ¿Continuar?': 'The context will be soft deleted. Continue?',
  'Contexto eliminado': 'Context deleted',
  'Contexto de proyecto gobernado: objetivos, convenciones, restricciones y referencias con versión e historial.': 'Governed project context: goals, conventions, constraints and references with version and history.',
  'Si ocurre…': 'If this happens…',
  'tags que activan la regla': 'tags that trigger the rule',
  'Entonces…': 'Then…',
  'Las reglas nacen en borrador y solo evalúan tras aprobación humana (owner/approver).': 'Rules start as drafts and only evaluate after human approval (owner/approver).',
  'Regla': 'Rule',
  'Nueva regla': 'New rule',
  'Secciones de reglas': 'Rule sections',
  'Reglas de decisión': 'Decision rules',
  'reglas': 'rules',
  'solo las aprobadas evalúan': 'only approved rules evaluate',
  'Crea una regla IF/THEN para capturar criterio reutilizable.': 'Create an IF/THEN rule to capture reusable criteria.',
  'No hay reglas visibles.': 'No rules visible.',
  'Autor': 'Author',
  'Actualizada': 'Updated',
  'Regla aprobada': 'Rule approved',
  '¿Deprecar esta regla? Dejará de evaluarse.': 'Deprecate this rule? It will stop evaluating.',
  'Regla deprecada': 'Rule deprecated',
  'Describe la situación actual…': 'Describe the current situation…',
  'tags separados por comas': 'comma-separated tags',
  'Escribe una situación y evalúa las reglas aprobadas.': 'Write a situation and evaluate approved rules.',
  'Requiere revisión': 'Requires review',
  'Regla aplicada': 'Applied rule',
  'Skill sugerida': 'Suggested skill',
  'Candidatas': 'Candidates',
  'Resultado': 'Result',
  'Evaluar': 'Evaluate',
  'Evaluar reglas': 'Evaluate rules',
  'Solo evalúan reglas aprobadas; la evaluación queda en el journal (hash, sin contenido)': 'Only approved rules evaluate; each evaluation is journaled (hash, no content)',
  'Decision journal': 'Decision journal',
  'solo hashes y metadatos': 'hashes and metadata only',
  'Fecha': 'Date',
  'Rama': 'Branch',
  'Actor': 'Actor',
  'Reglas IF/THEN con acción apply/ask/refresh, prioridad y aprobación. El journal conserva hashes para auditar decisiones sin almacenar situaciones.': 'IF/THEN rules with apply/ask/refresh action, priority and approval. The journal keeps hashes to audit decisions without storing situations.',
  'Filtrar conflictos': 'Filter conflicts',
  'Juzgados': 'Judged',
  'Motivo del juicio': 'Judgment reason',
  'Evidencia (opcional)': 'Evidence (optional)',
  'Guardar juicio': 'Save judgment',
  'La confianza debe estar entre 0 y 1.': 'Confidence must be between 0 and 1.',
  'Crear/actualizar comparación': 'Create/update comparison',
  'Comparar registra una relación pendiente con confianza; requiere revisión humana para resolver el conflicto.': 'Compare records a pending relation with confidence; human review is required to resolve the conflict.',
  'Comparación registrada': 'Comparison recorded',
  'requiere confirmación': 'requires confirmation',
  'Título final (opcional)': 'Final title (optional)',
  'Contenido final (opcional)': 'Final content (optional)',
  'Tags finales separados por comas (opcional)': 'Final tags, comma-separated (optional)',
  'Calculando vista previa…': 'Computing preview…',
  'Vista previa de consolidación': 'Consolidation preview',
  'Confirmar consolidación': 'Confirm consolidation',
  'La consolidación archiva la observación source y actualiza la target con el título/contenido/tags indicados o los existentes. Usa el fingerprint para confirmar exactamente la vista previa.': 'Consolidation archives the source observation and updates the target with the given or existing title/content/tags. Use the fingerprint to confirm exactly that preview.',
  'Espera a que la vista previa esté lista.': 'Wait until the preview is ready.',
  'Consolidación aplicada': 'Consolidation applied',
  'Consolidación no escrita': 'Consolidation not written',
  'vista previa obsoleta (stale)': 'stale preview',
  'resultado incierto': 'uncertain result',
  'ya completada': 'already completed',
  'Los conflictos aparecen cuando una relación se marca conflicts_with. También puedes revisar todas las relaciones en el grafo.': 'Conflicts appear when a relation is marked conflicts_with. You can also review all relations in the graph.',
  'Ver grafo': 'View graph',
  'Juzgar': 'Judge',
  'Comparar': 'Compare',
  'Consolidar': 'Consolidate',
  'Creada': 'Created',
  'Relaciones conflicts_with y juicios pendientes. Juzga, compara o consolida con vista previa y fingerprint; nunca se fusiona nada sin confirmación.': 'conflicts_with relations and pending judgments. Judge, compare or consolidate with preview and fingerprint; nothing is merged without confirmation.',
  'Filtrar aprobaciones': 'Filter approvals',
  'Motivo de la decisión': 'Decision reason',
  'Entidad': 'Entity',
  'Solicitud': 'Request',
  'aprobada': 'approved',
  'rechazada': 'rejected',
  'No hay solicitudes de aprobación para este filtro.': 'No approval requests for this filter.',
  'Solicitada por': 'Requested by',
  'Decidida por': 'Decided by',
  'Compuerta humana: promociones, contextos, reglas y operaciones sensibles requieren aprobación owner/approver. Cada decisión queda auditada.': 'Human gate: promotions, contexts, rules and sensitive operations require owner/approver approval. Every decision is audited.',
  'Filtrar revisiones de privacidad': 'Filter privacy reviews',
  'El escaneo crea o actualiza una revisión de privacidad con preview redactada; no modifica el contenido hasta que decidas.': 'The scan creates or updates a privacy review with a redacted preview; it does not change content until you decide.',
  'Introduce un ID.': 'Enter an ID.',
  'Escaneo completado': 'Scan completed',
  'secretos': 'secrets',
  'PII': 'PII',
  'Email, usuario o identificador del sujeto': 'Subject email, username or identifier',
  'Borra observaciones, skills, prompts y evidencia de outcomes que coincidan con el sujeto, dejando auditoría con hash (sin el valor del sujeto). Empieza siempre con dry run.': 'Deletes observations, skills, prompts and outcome evidence matching the subject, leaving hash-only audit (no subject value). Always start with dry run.',
  'Introduce un sujeto.': 'Enter a subject.',
  'Se purgarán los datos del sujeto de forma irreversible y auditada. ¿Continuar?': 'Subject data will be purged irreversibly and audited. Continue?',
  'Escribe FORGET para confirmar': 'Type FORGET to confirm',
  'Dry run': 'Dry run',
  'Purga completada': 'Purge completed',
  'revisión de privacidad': 'privacy review',
  'Suprimir oculta/elimina la entidad según la política; la decisión queda auditada.': 'Suppress hides/deletes the entity per policy; the decision is audited.',
  'Redactar reemplaza secretos/PII por marcadores en el contenido almacenado.': 'Redact replaces secrets/PII with placeholders in stored content.',
  'Mantener conserva el contenido y registra la excepción revisada.': 'Keep preserves the content and records the reviewed exception.',
  'Decisión aplicada': 'Decision applied',
  'entidad actualizada': 'entity updated',
  'Escanea una observación o skill para crear una revisión.': 'Scan an observation or skill to create a review.',
  'Secretos': 'Secrets',
  'Redactar': 'Redact',
  'Mantener': 'Keep',
  'Suprimir': 'Suppress',
  'Preview redactada': 'Redacted preview',
  'Escanear entidad': 'Scan entity',
  'Forget subject': 'Forget subject',
  'Escaneos y decisiones de privacidad: secretos de alta confianza bloquean duro; PII es flag suave con revisión auditada (redact/keep/suppress).': 'Privacy scans and decisions: high-confidence secrets block hard; PII is a soft flag with audited review (redact/keep/suppress).',
  'La privacidad es una frontera real en el servidor: ámbito private, prompts y secretos se rechazan o bloquean según la política; este panel solo muestra previews redactadas.': 'Privacy is a real boundary on the server: private scope, prompts and secrets are rejected or blocked per policy; this panel only shows redacted previews.',
  'Modo local (dispositivo): prompts permitidos con opt-in explícito, redactados y excluidos de export por defecto.': 'Local mode (device): prompts allowed with explicit opt-in, redacted and excluded from export by default.',
  'Workspace con shared_transport_allow_prompts activado (decisión auditada).': 'Workspace with shared_transport_allow_prompts enabled (audited decision).',
  'Prompts bloqueados en transporte compartido (shared_transport_allow_prompts=false).': 'Prompts blocked on shared transport (shared_transport_allow_prompts=false).',
  'Un owner puede habilitar shared_transport_allow_prompts; la activación queda auditada.': 'An owner can enable shared_transport_allow_prompts; enabling it is audited.',
  'Los prompts solo se capturan con opt-in explícito (save_prompt) y se redactan al guardarse.': 'Prompts are only captured with explicit opt-in (save_prompt) and are redacted when saved.',
  'El borrado de un prompt es definitivo y queda auditado. ¿Continuar?': 'Deleting a prompt is permanent and audited. Continue?',
  'Prompt eliminado': 'Prompt deleted',
  'Prompts guardados con opt-in explícito. Se redactan antes de almacenar y nunca salen del dispositivo salvo política explícita del workspace.': 'Prompts stored with explicit opt-in. Redacted before storing and never leave the device unless workspace policy explicitly allows it.',
  'Inspeccionar pull': 'Inspect pull',
  'Elementos': 'Items',
  'Hay más': 'More available',
  'Resolución': 'Resolution',
  'Resolver': 'Resolve',
  'Conflicto resuelto': 'Conflict resolved',
  'Estado de sincronización': 'Sync status',
  'Nodo': 'Node',
  'Chunks corruptos': 'Corrupt chunks',
  'Cola por estado': 'Queue by status',
  'Import batches': 'Import batches',
  'Último pull': 'Last pull',
  'Último push': 'Last push',
  'No hay conflictos abiertos en la cola de replicación.': 'No open conflicts in the replication queue.',
  'Resuelto por': 'Resolved by',
  'Cola offline': 'Offline queue',
  'elementos': 'items',
  'Lotes de importación / migración': 'Import / migration batches',
  'Rollback': 'Rollback',
  'Se revertirá el lote de migración Engram': 'The Engram migration batch will be rolled back',
  '¿Continuar?': 'Continue?',
  'Escribe el ID del lote': 'Type the batch ID',
  'Lote revertido': 'Batch rolled back',
  'Completado': 'Completed',
  'Revertido': 'Rolled back',
  'Replicación local/remota: manifiesto, cola offline, conflictos y lotes de migración. Nada se resuelve ni se revierte sin acción explícita.': 'Local/remote replication: manifest, offline queue, conflicts and migration batches. Nothing is resolved or rolled back without explicit action.',
  'Conflictos de sincronización': 'Sync conflicts',
  'conflictos': 'conflicts',
  'ID de entidad': 'Entity ID',
  'No hay eventos del ledger para estos filtros.': 'No ledger events for these filters.',
  'Registro append-only de eventos con IDs, hashes y metadatos; nunca incluye contenido de observaciones ni prompts. Solo owner/approver.': 'Append-only event log with IDs, hashes and metadata; never includes observation or prompt content. Owner/approver only.',
  'límite': 'limit',
  'Retención': 'Retention',
  'sin borrado automático': 'no automatic deletion',
  'Cadena de auditoría íntegra': 'Audit chain intact',
  'Cadena de auditoría rota en seq ': 'Audit chain broken at seq ',
  'entradas verificadas': 'entries verified',
  'primera': 'first',
  'última': 'last',
  'Payload': 'Payload',
  'Log encadenado por hash para decisiones administrativas, aprobaciones, privacidad y tokens. La verificación recorre la cadena completa.': 'Hash-chained log for administrative decisions, approvals, privacy and tokens. Verification walks the full chain.',
  'Verificar de nuevo': 'Verify again',
  'Verificación': 'Verification',
  'íntegra': 'intact',
  'rota': 'broken',
  'Entradas': 'Entries',
  'entradas (máx. 200)': 'entries (max 200)',
  'Consulta léxica o híbrida…': 'Lexical or hybrid query…',
  'Consulta': 'Query',
  'Introduce una consulta para buscar en la memoria visible.': 'Enter a query to search visible memory.',
  'Introduce una consulta.': 'Enter a query.',
  'Buscando…': 'Searching…',
  'Sin coincidencias honestas': 'Honest no-match',
  'No se inventó nada; prueba con otra consulta.': 'Nothing was invented; try another query.',
  'Opciones': 'Options',
  'Explorar': 'Explore',
  'Búsqueda léxica FTS5 o híbrida local opt-in, con fusión RRF, cobertura de términos y no-match honesto. Aplicada sobre tu proyecto y ámbito visibles.': 'FTS5 lexical search or opt-in local hybrid search with RRF fusion, term coverage and honest no-match. Applied to your visible project and scope.',
  'Intención o problema actual': 'Current intent or problem',
  'Archivos relevantes, uno por línea': 'Relevant files, one per line',
  'Presupuesto en bytes (opcional)': 'Byte budget (optional)',
  'Pide contexto presupuestado: skills, handoffs y observaciones relevantes.': 'Request budgeted context: relevant skills, handoffs and observations.',
  'Preparando asistencia…': 'Preparing assistance…',
  'Contenido truncado': 'Content truncated',
  'original': 'original',
  'Sin coincidencias suficientes': 'Not enough matches',
  'Próximas acciones': 'Next actions',
  'Skills sugeridas': 'Suggested skills',
  'Confirmar antes de aplicar': 'Confirm before applying',
  'Preparar asistencia': 'Prepare assistance',
  'Contexto presupuestado para agentes: skills aprobadas, handoffs, observaciones y contexto de proyecto, con truncado UTF-8 seguro y no-match honesto.': 'Budgeted context for agents: approved skills, handoffs, observations and project context, with safe UTF-8 truncation and honest no-match.',
  'Salud del sistema': 'System health',
  'Comprobado': 'Checked',
  'crítico': 'critical',
  'No se pudo obtener el estado de salud.': 'Could not fetch health status.',
  'Los backups se cifran con AES-256-GCM y scrypt. La passphrase se envía solo en el cuerpo y nunca se guarda. Restaura siempre con el servicio parado mediante "memorium restore".': 'Backups are encrypted with AES-256-GCM and scrypt. The passphrase is sent only in the request body and never stored. Always restore with the service stopped via "memorium restore".',
  'Solo owner puede crear backups.': 'Only an owner can create backups.',
  'Los cambios de política se aplican en servidor y quedan auditados. Cambiar prompts/private/drafts afecta la frontera de privacidad; revisa el impacto antes de guardar.': 'Policy changes apply on the server and are audited. Changing prompts/private/drafts affects the privacy boundary; review the impact before saving.',
  'Sin cambios': 'No changes',
  'Ajustes guardados': 'Settings saved',
  'Workspace y sesión': 'Workspace and session',
  'Editar ajustes': 'Edit settings',
  'Sin restricciones': 'No restrictions',
  'Modo local (loopback, sin transporte compartido)': 'Local mode (loopback, no shared transport)',
  'Modo servidor (transporte compartido, privacidad estricta)': 'Server mode (shared transport, strict privacy)',
  'Resumen de ajustes': 'Settings summary',
  'Exportación preparada': 'Export prepared',
  'Tu rol no puede exportar (owner/approver).': 'Your role cannot export (owner/approver).',
  'Pega aquí el JSON de exportación': 'Paste the export JSON here',
  'No se pudo leer el archivo.': 'Could not read the file.',
  'La importación reemplaza/crea datos según el payload verificado y su checksum. Es una operación de owner y queda auditada; revisa el export antes de importar.': 'Import replaces/creates data per the verified payload and its checksum. It is an owner operation and is audited; review the export before importing.',
  'O pega el contenido abajo': 'Or paste the content below',
  'Pega o carga un JSON de exportación.': 'Paste or load an export JSON.',
  'Se importará el payload verificado en el workspace actual. ¿Continuar?': 'The verified payload will be imported into the current workspace. Continue?',
  'Importación completada': 'Import completed',
  'Solo owner puede importar datos.': 'Only an owner can import data.',
  'Export v2 verificado por checksum; private y prompts excluidos por defecto': 'Checksum-verified v2 export; private and prompts excluded by default',
  'Acciones seguras': 'Safe actions',
  'Batches incompletos': 'Incomplete batches',
  'entidades': 'entities',
  'segura': 'safe',
  'no automática': 'non-automatic',
  'reversible': 'reversible',
  'Repair no borra contenido ni resuelve conflictos: solo acciones seguras y reversibles. Aplicar requiere confirmación explícita.': 'Repair does not delete content or resolve conflicts: safe, reversible actions only. Applying requires explicit confirmation.',
  'Aplicar repair': 'Apply repair',
  'Se aplicarán las acciones seguras de repair. ¿Continuar?': 'Safe repair actions will be applied. Continue?',
  'Repair aplicado': 'Repair applied',
  'acciones': 'actions',
  'No se pudo cargar la vista previa de repair.': 'Could not load repair preview.',
  'Solo owner/approver pueden previsualizar repair.': 'Only owner/approver can preview repair.',
  'Nombre visible (opcional)': 'Display name (optional)',
  'Proyectos permitidos (opcional, separados por comas)': 'Allowed projects (optional, comma-separated)',
  'Ámbitos permitidos (project, team, global)': 'Allowed scopes (project, team, global)',
  'Perfil MCP automático': 'Automatic MCP profile',
  'El token se muestra una sola vez; se guarda solo su hash scrypt. No se almacena en el navegador ni en localStorage.': 'The token is shown once; only its scrypt hash is stored. It is never stored in the browser or localStorage.',
  'Actor key obligatorio.': 'Actor key is required.',
  'Token de un solo uso para canjear por una sesión de UI. Se muestra una vez y caduca.': 'One-time token to exchange for a UI session. Shown once and expires.',
  'Nombre visible': 'Display name',
  'Miembro añadido/actualizado': 'Member added/updated',
  'Tokens y miembros': 'Tokens and members',
  'Metadatos solamente; los secretos se muestran una única vez': 'Metadata only; secrets are shown once',
  'Crear token': 'Create token',
  'Bootstrap token': 'Bootstrap token',
  'Añadir miembro': 'Add member',
  'Etiqueta': 'Label',
  'Caduca': 'Expires',
  'Revocado': 'Revoked',
  'Último uso': 'Last used',
  'Sin caducidad': 'No expiry',
  'Revocar': 'Revoke',
  'El token dejará de autenticar inmediatamente. ¿Continuar?': 'The token will stop authenticating immediately. Continue?',
  'Token revocado': 'Token revoked',
  'Miembros': 'Members',
  'Quitar': 'Remove',
  '¿Quitar a': 'Remove',
  'Miembro eliminado': 'Member removed',
  'Reindexar': 'Reindex',
  'Se recalcularán los vectores locales para observaciones elegibles (private excluida). ¿Continuar?': 'Local vectors will be recomputed for eligible observations (private excluded). Continue?',
  'Reindexado': 'Reindexed',
  'indexados': 'indexed',
  'Activado': 'Enabled',
  'Desactivado': 'Disabled',
  'Embeddings solo locales y opt-in: nunca se envían private, prompts ni secretos; ante fallo se usa fallback léxico.': 'Local opt-in embeddings only: private, prompts and secrets are never sent; on failure lexical fallback is used.',
  'No se pudo consultar embeddings.': 'Could not query embeddings.',
  'Vault configurado': 'Vault configured',
  'Sin vault': 'No vault',
  'Namespace presente': 'Namespace present',
  'Namespace ausente': 'Namespace absent',
  'Presente': 'Present',
  'Ausente': 'Absent',
  'entradas': 'entries',
  'Sin indexar': 'Not indexed',
  'En servidor, el acceso al vault requiere MEMORIUM_VAULT_ROOTS. Export/importación y writeback se gestionan desde CLI o API autenticada.': 'On the server, vault access requires MEMORIUM_VAULT_ROOTS. Export/import and writeback are managed from the CLI or authenticated API.',
  'No se pudo consultar Obsidian.': 'Could not query Obsidian.',
  'Perfiles MCP: core 8, agent 38, admin 64 herramientas. El perfil se deriva del rol/scopes del token; el dashboard no amplía permisos.': 'MCP profiles: core 8, agent 38, admin 64 tools. The profile derives from token role/scopes; the dashboard does not widen permissions.',
  'Automatización': 'Automation',
  'Política de automatización y bandeja de trabajo': 'Automation policy and work inbox',
  'La automatización determinista solo aplica categorías en modo auto según la política del workspace; las decisiones quedan auditadas.': 'Deterministic automation only applies auto-mode categories under the workspace policy; decisions are audited.',
  'Ejecutar automatización': 'Run automation',
  'Aplicar preset': 'Apply preset',
  'Activar': 'Enable',
  'Desactivar': 'Disable',
  'Automatización ejecutada': 'Automation run completed',
  'Automatización desactivada': 'Automation disabled',
  'Automatización activada': 'Automation enabled',
  'Preset aplicado': 'Preset applied',
  'Sin ejecuciones todavía': 'No runs yet',
  'Sin trabajo pendiente': 'No pending work',
  'Modos por categoría': 'Per-category modes',
  'Cola de trabajo': 'Work queue',
  'Última ejecución': 'Last run',
  'No se pudo consultar la automatización.': 'Could not query automation.',
  'decisiones': 'decisions',
  'Preset': 'Preset',
  'Activado': 'Enabled',
  'Desactivado': 'Disabled',
  'No se pudo consultar MCP.': 'Could not query MCP.',
  'k-anonymity': 'k-anonymity',
  'actores': 'actors',
  'Totales suprimidos por k-anonymity (pocos actores activos).': 'Totals suppressed by k-anonymity (few active actors).',
  'Salud, backup, ajustes, export/import, seguridad, repair y diagnósticos. Todo reutiliza servicios reales de MemoriuM con RBAC y auditoría.': 'Health, backup, settings, export/import, security, repair and diagnostics. Everything reuses real MemoriuM services with RBAC and audit.',
  'Diagnóstico': 'Diagnostics',
  'activas': 'active',
  'finalizadas': 'finalized',
  'advisory': 'advisory',
  'Las métricas son medidas desde SQLite y ledger_events; nunca incluyen contenido.': 'Metrics are measured from SQLite and ledger_events; they never include content.',
  'Solo acciones seguras y reversibles': 'Safe, reversible actions only',
  'Cópialo ahora: no se volverá a mostrar.': 'Copy it now: it will not be shown again.',
  'Copiar token': 'Copy token',
  'Mínimo 8 caracteres': 'At least 8 characters',
  'El backup se cifra con AES-256-GCM y scrypt. La passphrase viaja solo en el cuerpo de la petición (loopback/TLS), no se guarda ni se registra. Para restaurar usa "memorium restore" con la misma passphrase y el servicio parado.': 'The backup is encrypted with AES-256-GCM and scrypt. The passphrase travels only in the request body (loopback/TLS); it is not stored or logged. To restore use "memorium restore" with the same passphrase and the service stopped.',
  'La contraseña debe tener al menos 8 caracteres.': 'The passphrase must be at least 8 characters.',
  'Backup creado': 'Backup created',
  'Backup creado y verificado': 'Backup created and verified',
  '30 días': '30 days',
  '7 días': '7 days',
  '90 días': '90 days',
  ': mínimo ': ': minimum ',
  'Actor key': 'Actor key',
  'Actores activos': 'Active actors',
  'Actualizadas recientes': 'Recently updated',
  'Ajustes completos': 'Full settings',
  'Ajustes del workspace': 'Workspace settings',
  'Antigüedad máxima de backup (horas)': 'Max backup age (hours)',
  'Aprobado el': 'Approved at',
  'Aprobado por': 'Approved by',
  'Aprobar observación': 'Approve observation',
  'Aprobar solicitud': 'Approve request',
  'Archivar en lugar de deprecar': 'Archive instead of deprecating',
  'Archivo JSON': 'JSON file',
  'Archivos relevantes': 'Relevant files',
  'Auto-aprobar en local': 'Auto-approve locally',
  'Añadir': 'Add',
  'Añadir alias': 'Add alias',
  'Bloque más antiguo': 'Oldest block',
  'Caduca en (días)': 'Expires in (days)',
  'Caduca en (minutos)': 'Expires in (minutes)',
  'Cerrar sesión sin finalizar': 'Close session without finalizing',
  'Cerrar sin finalizar': 'Close without finalizing',
  'Chunks aplicados': 'Applied chunks',
  'Chunks pendientes': 'Pending chunks',
  'Colas y salud': 'Queues & health',
  'Comparar observaciones': 'Compare observations',
  'Confianza (0-1)': 'Confidence (0-1)',
  'Confirmar importación': 'Confirm import',
  'Confirmar purga': 'Confirm purge',
  'Conflictos de sync': 'Sync conflicts',
  'Conflictos juzgados': 'Judged conflicts',
  'Conflictos pendientes': 'Pending conflicts',
  'Consolidar observaciones': 'Consolidate observations',
  'Contenido final': 'Final content',
  'Creadas antiguas': 'Oldest created',
  'Creadas recientes': 'Recently created',
  'Crear bootstrap': 'Create bootstrap',
  'Crear bootstrap token': 'Create bootstrap token',
  'Crear borrador': 'Create draft',
  'Crear token de API': 'Create API token',
  'Ctrl / Cmd + K': 'Ctrl / Cmd + K',
  'Deprecar regla': 'Deprecate rule',
  'Deprecar skill': 'Deprecate skill',
  'Dirección (target ← source)': 'Direction (target ← source)',
  'Edad (h)': 'Age (h)',
  'Editar contexto': 'Edit context',
  'Editar regla': 'Edit rule',
  'Editar skill': 'Edit skill',
  'Eliminar contexto': 'Delete context',
  'Embeddings locales': 'Local embeddings',
  'Entradas de manifiesto': 'Manifest entries',
  'Escribe el ID de la observación': 'Type the observation ID',
  'Escribe para confirmar': 'Type to confirm',
  'Eventos recientes': 'Recent events',
  'Exigir aprobación en servidor': 'Require approval on server',
  'Fallos en cola offline': 'Offline queue failures',
  'Fijadas primero': 'Pinned first',
  'Formato compacto': 'Compact format',
  'Forzar no-match': 'Force no-match',
  'Forzar no-match (prueba de honestidad)': 'Force no-match (honesty check)',
  'Guardar ajustes': 'Save settings',
  'Habilitar ámbito global': 'Enable global scope',
  'Hash de contenido': 'Content hash',
  'Hash normalizado': 'Normalized hash',
  'Hash resumen': 'Summary hash',
  'Historial del contexto': 'Context history',
  'IF ': 'IF ',
  'Incluir archivadas': 'Include archived',
  'Incluir borradores': 'Include drafts',
  'Incluir prompts (si la política lo permite)': 'Include prompts (if policy allows)',
  'Intención': 'Intent',
  'JSON de exportación': 'Export JSON',
  'JSON inválido: ': 'Invalid JSON: ',
  'Juzgar relación': 'Judge relation',
  'Lease expira': 'Lease expires',
  'Ledger total': 'Ledger total',
  'MemoriuM · ': 'MemoriuM · ',
  'Mutación': 'Mutation',
  'Máx. edad (h)': 'Max age (h)',
  'Métricas de equipo (30 días)': 'Team metrics (30 days)',
  'Mínimo de actores para métricas': 'Minimum actors for metrics',
  'Nada que reparar': 'Nothing to repair',
  'Nada vencido': 'Nothing overdue',
  'Necesita refresco': 'Needs refresh',
  'No confiable': 'Untrusted',
  'Nombre del actor': 'Actor name',
  'Observación resumen': 'Summary observation',
  'Perfil MCP': 'MCP profile',
  'Permitir borradores en servidor': 'Allow drafts on server',
  'Permitir private en servidor': 'Allow private on server',
  'Permitir prompts en servidor': 'Allow prompts on server',
  'Política de exclusión': 'Exclusion policy',
  'Por sección': 'By section',
  'Presupuesto (bytes)': 'Budget (bytes)',
  'Project context': 'Project context',
  'Promoción': 'Promotion',
  'Promover a aprobada': 'Promote to approved',
  'Promover skill': 'Promote skill',
  'Prompts bloqueados': 'Prompts blocked',
  'Proveedor de embeddings': 'Embeddings provider',
  'Próximos pasos': 'Next steps',
  'Pull del servidor': 'Server pull',
  'Quitar miembro': 'Remove member',
  'Raíz': 'Root',
  'Rechazar solicitud': 'Reject request',
  'Reindexar embeddings': 'Reindex embeddings',
  'Relaciones conflictivas': 'Conflict relations',
  'Relación': 'Relation',
  'Resolver conflicto de sync': 'Resolve sync conflict',
  'Resultado del test': 'Test result',
  'Resumen estructurado': 'Structured summary',
  'Revisar tras': 'Review after',
  'Revisión próxima': 'Upcoming review',
  'Revisión vencida': 'Overdue review',
  'Revocar token': 'Revoke token',
  'Rollback de lote': 'Batch rollback',
  'Sesión cerrada sin journal de finalización: no se puede finalizar a posteriori. Usa "Finalizar sesión" antes de cerrarla, o reanúdala con resume=true.': 'Session closed without a finalization journal: it cannot be finalized afterwards. Use "Finalize session" before closing it, or resume it with resume=true.',
  'Sin actividad reciente': 'No recent activity',
  'Sin bloques de frescura': 'No freshness blocks',
  'Sin borradores': 'No drafts',
  'Sin colas pendientes': 'No pending queues',
  'Sin conflictos de sync': 'No sync conflicts',
  'Sin conflictos pendientes': 'No pending conflicts',
  'Sin contextos': 'No contexts',
  'Sin datos de backup': 'No backup data',
  'Sin entradas de auditoría': 'No audit entries',
  'Sin handoffs': 'No handoffs',
  'Sin mutaciones': 'No mutations',
  'Sin observaciones': 'No observations',
  'Sin observaciones vinculadas': 'No linked observations',
  'Sin prompts almacenados': 'No stored prompts',
  'Sin resultados reportados': 'No reported outcomes',
  'Sin resumen': 'No summary',
  'Sin revisiones de privacidad': 'No privacy reviews',
  'Sin solicitudes': 'No requests',
  'Sin temas débiles': 'No weak topics',
  'Situación': 'Situation',
  'Skill outcomes': 'Skill outcomes',
  'Solo simulación (dry run)': 'Simulation only (dry run)',
  'Source (se archiva)': 'Source (archived)',
  'Source después': 'Source after',
  'Stale desde': 'Stale since',
  'Stale reportado': 'Stale reported',
  'Stats completos': 'Full stats',
  'THEN ': 'THEN ',
  'Tags condicionales': 'Conditional tags',
  'Tags finales': 'Final tags',
  'Tamaño': 'Size',
  'Target (sobrevive)': 'Target (survives)',
  'Target después': 'Target after',
  'Temas débiles': 'Weak topics',
  'Tipo de actor': 'Actor kind',
  'Tipo de entidad': 'Entity type',
  'Todas las relaciones': 'All relations',
  'Token creado': 'Token created',
  'Token prefix': 'Token prefix',
  'Tokens (': 'Tokens (',
  'Top tags': 'Top tags',
  'Título A-Z': 'Title A-Z',
  'Título final': 'Final title',
  'Una sesión cerrada sin journal de finalización no se puede finalizar después (habría que reanudarla). ¿Cerrar sin finalizar?': 'A session closed without a finalization journal cannot be finalized later (it would need to be resumed). Close without finalizing?',
  'Vectores almacenados': 'Stored vectors',
  'aprobación': 'approval',
  'espejo en {vault}/memorium/ e índice de solo lectura': 'mirror under {vault}/memorium/ and read-only index',
  'helped (ayudó)': 'helped (helped)',
  'not_helped (no ayudó)': 'not_helped (did not help)',
  'Ámbito destino': 'Target scope',
  'Éxito bruto': 'Raw success',
  'Éxito ponderado': 'Weighted success',
  'Última confirmación': 'Last confirmation',
  'Última vez vista': 'Last seen',
  'Últimas 24 h': 'Last 24 h',
  'Último outcome': 'Last outcome',
  'Últimos 30 días': 'Last 30 days',
  'Últimos 7 días': 'Last 7 days',
};

const state = {
  lang: 'es',
  theme: 'auto',
  me: null,
  projects: [],
  project: '',
  projectScoped: false,
  overview: null,
  navCounts: {},
  route: { name: 'overview', id: '', query: new URLSearchParams() },
  seq: 0,
  paletteItems: [],
  paletteIndex: 0,
  booted: false
};

function readStore(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch (err) { return fallback; }
}
function writeStore(key, value) {
  try { window.localStorage.setItem(key, value); } catch (err) { /* ignore */ }
}
function t(es) {
  if (state.lang !== 'en') return es;
  return Object.prototype.hasOwnProperty.call(EN, es) ? EN[es] : es;
}
function $(selector) { return document.querySelector(selector); }
function byId(id) { return document.getElementById(id); }

function applyAttrs(node, attrs) {
  if (!attrs) return;
  const keys = Object.keys(attrs);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const value = attrs[key];
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') {
      const dkeys = Object.keys(value);
      for (let j = 0; j < dkeys.length; j += 1) node.dataset[dkeys[j]] = String(value[dkeys[j]]);
    } else if (key === 'on') {
      const evs = Object.keys(value);
      for (let j = 0; j < evs.length; j += 1) node.addEventListener(evs[j], value[evs[j]]);
    } else if (key === 'aria') {
      const akeys = Object.keys(value);
      for (let j = 0; j < akeys.length; j += 1) {
        if (value[akeys[j]] !== undefined && value[akeys[j]] !== null) node.setAttribute('aria-' + akeys[j], String(value[akeys[j]]));
      }
    } else if (key === 'hidden' || key === 'disabled' || key === 'checked' || key === 'selected' || key === 'required' || key === 'readOnly' || key === 'multiple') {
      if (key === 'readOnly') node.readOnly = Boolean(value); else node[key] = Boolean(value);
    } else if (key === 'value') node.value = value;
    else if (key === 'for') node.htmlFor = String(value);
    else if (key === 'colspan') node.colSpan = Number(value);
    else if (key === 'rowspan') node.rowSpan = Number(value);
    else if (key === 'tabindex') node.tabIndex = Number(value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
}
function appendChildren(node, children) {
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}
function el(tag, attrs) {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  if (arguments.length > 2) appendChildren(node, Array.prototype.slice.call(arguments, 2));
  return node;
}
function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const value = attrs[key];
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') node.textContent = String(value);
      else if (key === 'on') {
        const evs = Object.keys(value);
        for (let j = 0; j < evs.length; j += 1) node.addEventListener(evs[j], value[evs[j]]);
      } else node.setAttribute(key, String(value));
    }
  }
  if (arguments.length > 2) appendChildren(node, Array.prototype.slice.call(arguments, 2));
  return node;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }
function setChildren(node, children) { clear(node); appendChildren(node, Array.isArray(children) ? children : [children]); return node; }

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const locale = state.lang === 'en' ? 'en-US' : 'es-ES';
  return d.toLocaleString(locale, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function fmtShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const locale = state.lang === 'en' ? 'en-US' : 'es-ES';
  return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: '2-digit' });
}
function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const locale = state.lang === 'en' ? 'en-US' : 'es-ES';
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function fmtNumber(n) {
  const locale = state.lang === 'en' ? 'en-US' : 'es-ES';
  return Number(n || 0).toLocaleString(locale);
}
function fmtBytes(value) {
  let n = Number(value || 0);
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}
function fmtRelative(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (isNaN(ms)) return String(iso);
  const diff = Date.now() - ms;
  const abs = Math.abs(diff);
  if (abs < 60000) return Math.max(1, Math.round(abs / 1000)) + ' s';
  if (abs < 3600000) return Math.round(abs / 60000) + ' min';
  if (abs < 86400000) return Math.round(abs / 3600000) + ' h';
  return Math.round(abs / 86400000) + ' d';
}
function shortId(id) {
  if (!id) return '—';
  const s = String(id);
  return s.length > 18 ? s.slice(0, 10) + '…' + s.slice(-6) : s;
}
function splitLines(text) {
  return String(text || '').split(NL).map(function (line) { return line.trim(); }).filter(function (line) { return line.length > 0; });
}
function splitCsv(text) {
  return String(text || '').split(',').map(function (part) { return part.trim(); }).filter(function (part) { return part.length > 0; });
}
function pretty(value) { try { return JSON.stringify(value, null, 2); } catch (err) { return String(value); } }
function readCookie(name) {
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i].trim();
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx) === name) {
      try { return decodeURIComponent(part.slice(idx + 1)); } catch (err) { return part.slice(idx + 1); }
    }
  }
  return '';
}
function roleIs() {
  for (let i = 0; i < arguments.length; i += 1) {
    if (state.me && state.me.role === arguments[i]) return true;
  }
  return false;
}
function canWrite() { return roleIs('owner', 'approver', 'member'); }
function canApprove() { return roleIs('owner', 'approver'); }
function isOwner() { return roleIs('owner'); }
function isLocalMode() { return !!(state.overview && state.overview.local_device_mode); }

function buildQuery(params) {
  const query = new URLSearchParams();
  const keys = Object.keys(params || {});
  for (let i = 0; i < keys.length; i += 1) {
    const value = params[keys[i]];
    if (value !== undefined && value !== null && value !== '') query.set(keys[i], String(value));
  }
  const s = query.toString();
  return s ? '?' + s : '';
}
function scopeParams(extra) {
  const out = {};
  const keys = Object.keys(extra || {});
  for (let i = 0; i < keys.length; i += 1) out[keys[i]] = extra[keys[i]];
  if (state.project) out.project = state.project;
  else if (!state.projectScoped) out.all_projects = 'true';
  return out;
}

async function api(path, options) {
  const opts = options || {};
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { accept: 'application/json' };
  const init = { method: method, headers: headers, credentials: 'same-origin' };
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('memorium_csrf');
    if (csrf) headers['x-memorium-csrf'] = csrf;
  }
  let response;
  try { response = await fetch(path, init); }
  catch (err) {
    const netErr = new Error(t('No se pudo contactar con el servidor local.'));
    netErr.code = 'network_error';
    netErr.remediation = t('Comprueba que "memorium dashboard" o "memorium serve" siga en ejecución.');
    throw netErr;
  }
  let payload = null;
  const raw = await response.text();
  if (raw) { try { payload = JSON.parse(raw); } catch (err) { payload = null; } }
  if (!response.ok || (payload && payload.ok === false)) {
    const error = payload && payload.error ? payload.error : { code: 'http_' + response.status, message: t('Error inesperado del servidor.'), remediation: '' };
    const wrapped = new Error(error.message || t('Error'));
    wrapped.code = error.code || ('http_' + response.status);
    wrapped.remediation = error.remediation || '';
    wrapped.details = error.details;
    wrapped.status = response.status;
    if (response.status === 401 && !opts.noAuthRedirect) {
      handleUnauthorized();
    }
    throw wrapped;
  }
  return payload ? payload.data : null;
}
function errorText(err) {
  if (!err) return t('Error');
  let msg = err.message || String(err);
  if (err.code && err.code !== 'http_error') msg = '[' + err.code + '] ' + msg;
  return msg;
}

function showToast(message, tone) {
  const box = byId('toasts');
  if (!box) return;
  const toast = el('div', { class: 'toast ' + (tone || 'ok'), role: 'status' },
    el('div', { class: 'list-main' }, el('span', { class: 'toast-msg', text: message }))
  );
  while (box.children.length >= 3) box.removeChild(box.firstChild);
  box.appendChild(toast);
  window.setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 3800);
}
function showErrorToast(err) { showToast(errorText(err) + (err && err.remediation ? ' — ' + err.remediation : ''), 'bad'); }

function badge(text, tone) {
  return el('span', { class: 'badge' + (tone ? ' badge-' + tone : ''), text: text });
}
function statusTone(status) {
  if (status === 'approved' || status === 'active' || status === 'ok' || status === 'helped' || status === 'passed' || status === 'completed' || status === 'finalized') return 'ok';
  if (status === 'draft' || status === 'pending' || status === 'offered' || status === 'needs_review') return 'warn';
  if (status === 'deprecated' || status === 'failed' || status === 'not_helped' || status === 'stale' || status === 'rejected' || status === 'open' || status === 'broken') return 'bad';
  return 'muted';
}
function statusBadge(status) { return badge(String(status || '—'), statusTone(status)); }
function freshnessBadge(obs) {
  if (obs.freshness_state === 'needs_review') return badge(t('Revisar'), 'warn');
  return badge(t('Fresca'), 'ok');
}

function button(label, onClick, opts) {
  const o = opts || {};
  const cls = 'btn' + (o.kind ? ' btn-' + o.kind : '') + (o.small ? ' btn-sm' : '') + (o.class ? ' ' + o.class : '');
  const attrs = { type: 'button', class: cls, on: { click: onClick } };
  if (o.disabled) attrs.disabled = true;
  if (o.title) attrs.title = t(o.title);
  if (o.ariaLabel) attrs.aria = { label: t(o.ariaLabel) };
  if (o.id) attrs.id = o.id;
  return el('button', attrs, label);
}
function link(label, href, opts) {
  const cls = 'btn' + (opts && opts.kind ? ' btn-' + opts.kind : '') + (opts && opts.small ? ' btn-sm' : '') + (opts && opts.class ? ' ' + opts.class : '');
  return el('a', { href: href, class: cls }, label);
}
function field(labelText, control, hint) {
  const wrap = el('div', { class: 'field' });
  if (labelText) wrap.appendChild(el('label', { text: t(labelText) }));
  wrap.appendChild(control);
  if (hint) wrap.appendChild(el('span', { class: 'hint', text: t(hint) }));
  return wrap;
}
function input(attrs) {
  const a = Object.assign({ class: 'input' }, attrs || {});
  return el('input', a);
}
function textarea(attrs) {
  const a = Object.assign({ class: 'textarea' }, attrs || {});
  return el('textarea', a);
}
function selectBox(options, value, onChange, attrs) {
  const select = el('select', Object.assign({ class: 'select' }, attrs || {}));
  for (let i = 0; i < options.length; i += 1) {
    const opt = options[i];
    select.appendChild(el('option', { value: opt.value, text: t(opt.label), selected: String(opt.value) === String(value) }));
  }
  if (value !== undefined && value !== null) select.value = String(value);
  if (onChange) select.addEventListener('change', function () { onChange(select.value); });
  return select;
}
function checkBox(labelText, checked, onChange, attrs) {
  const box = el('input', Object.assign({ type: 'checkbox', checked: !!checked }, attrs || {}));
  if (onChange) box.addEventListener('change', function () { onChange(box.checked); });
  return el('label', { class: 'field-check' }, box, el('span', { text: t(labelText) }));
}
function checkBoxChecked(node) {
  if (!node) return false;
  const input = node.querySelector ? node.querySelector('input[type="checkbox"]') : null;
  return !!(input ? input.checked : node.checked);
}
function noticeBox(text, tone) {
  return el('div', { class: 'notice' + (tone ? ' ' + tone : ''), role: tone === 'bad' ? 'alert' : 'status' }, text);
}
function errorBox(err, onRetry) {
  const box = el('div', { class: 'error-box', role: 'alert' },
    el('strong', { text: t('Error') + (err && err.code ? ' · ' + err.code : '') }),
    el('span', { text: err && err.message ? err.message : String(err) }),
    err && err.remediation ? el('span', { class: 'small', text: err.remediation }) : null
  );
  if (onRetry) box.appendChild(el('div', { class: 'row' }, button(t('Reintentar'), onRetry, { small: true })));
  return box;
}
function emptyState(iconText, title, message, action) {
  return el('div', { class: 'empty' },
    el('span', { class: 'empty-icon', 'aria-hidden': 'true', text: iconText || '◇' }),
    el('strong', { text: t(title) }),
    message ? el('span', { class: 'small', text: message }) : null,
    action || null
  );
}
function pageHead(parts) {
  return el('div', { class: 'page-head' },
    el('div', null,
      parts.eyebrow ? el('div', { class: 'eyebrow', text: t(parts.eyebrow) }) : null,
      el('h1', { text: t(parts.title) }),
      parts.lede ? el('p', { class: 'lede', text: parts.lede }) : null
    ),
    parts.actions ? el('div', { class: 'page-actions' }, parts.actions) : null
  );
}
function card(parts) {
  const node = el('section', { class: 'card' + (parts.class ? ' ' + parts.class : '') });
  if (parts.title || parts.sub || parts.actions) {
    node.appendChild(el('div', { class: 'card-header' },
      el('div', null,
        parts.title ? el('h2', { text: t(parts.title) }) : null,
        parts.sub ? el('p', { class: 'card-sub', text: t(parts.sub) }) : null
      ),
      parts.actions ? el('div', { class: 'row' }, parts.actions) : null
    ));
  }
  appendChildren(node, [parts.body]);
  return node;
}
function kvList(rows) {
  const dl = el('dl', { class: 'kv' });
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || row[1] === undefined || row[1] === null) continue;
    dl.appendChild(el('dt', { text: t(row[0]) }));
    const dd = el('dd');
    if (row[1] instanceof Node) dd.appendChild(row[1]); else appendChildren(dd, Array.isArray(row[1]) ? row[1] : [String(row[1])]);
    dl.appendChild(dd);
  }
  return dl;
}
function dataList(items, emptyTitle) {
  if (!items || items.length === 0) return emptyState('◇', emptyTitle || 'Sin resultados', t('No hay nada que mostrar.'));
  return el('div', { class: 'list' }, items);
}
function jsonDetails(title, value) {
  return el('details', null, el('summary', { text: t(title) }), el('pre', { class: 'pre', text: pretty(value) }));
}
function badgeRow(items) { return el('div', { class: 'badge-row' }, items); }
function tagLink(tag) {
  return el('a', { class: 'tag', href: '#/observations?' + new URLSearchParams({ tag: tag }).toString(), text: tag });
}
function copyIdButton(id) {
  return button(t('Copiar ID'), async function () {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(id);
      else throw new Error('clipboard');
      showToast(t('Copiado'), 'ok');
    } catch (err) { showToast(t('No se pudo copiar al portapapeles.'), 'warn'); }
  }, { kind: 'ghost', small: true });
}

// ── Dialogs ────────────────────────────────────────────────────────────────
function showModalError(bodyEl, err) {
  const old = bodyEl.querySelector('[data-modal-error]');
  if (old) old.remove();
  const box = errorBox(err, null);
  box.setAttribute('data-modal-error', '1');
  bodyEl.insertBefore(box, bodyEl.firstChild);
  box.scrollIntoView({ block: 'nearest' });
}
function openEditor(opts) {
  const dialog = byId('modal');
  byId('modal-title').textContent = t(opts.title);
  const bodyEl = byId('modal-body');
  const footEl = byId('modal-foot');
  clear(bodyEl);
  appendChildren(bodyEl, opts.content || []);
  const cancel = button(t(opts.cancelLabel || 'Cancelar'), function () { dialog.close(); }, { kind: 'ghost' });
  const submit = button(t(opts.submitLabel || 'Guardar'), async function () {
    if (submit.disabled) return;
    const original = submit.textContent;
    submit.disabled = true;
    submit.textContent = t('Procesando…');
    try {
      const result = await opts.onSubmit();
      if (result !== false) dialog.close();
    } catch (err) {
      showModalError(bodyEl, err);
    } finally {
      submit.disabled = false;
      submit.textContent = original;
    }
  }, { kind: opts.danger ? 'danger' : 'primary' });
  clear(footEl);
  if (opts.foot === false) {
    footEl.hidden = true;
  } else {
    footEl.hidden = false;
    if (opts.cancelLabel !== null) footEl.appendChild(cancel);
    footEl.appendChild(submit);
  }
  dialog.showModal();
  enrichForm(bodyEl, submit);
  if (opts.onOpen) opts.onOpen({ bodyEl: bodyEl, submit: submit, dialog: dialog });
  const focusable = bodyEl.querySelector('input:not([type=hidden]), textarea, select, button');
  if (focusable && focusable.focus) focusable.focus();
  return dialog;
}
function enrichForm(bodyEl, submit) {
  const inputs = bodyEl.querySelectorAll('input, textarea, select');
  for (let i = 0; i < inputs.length; i += 1) {
    inputs[i].addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); if (submit) submit.click(); }
    });
  }
}
function confirmDialog(opts) {
  return new Promise(function (resolve) {
    const dialog = byId('modal');
    byId('modal-title').textContent = t(opts.title || 'Confirmar');
    const bodyEl = byId('modal-body');
    const footEl = byId('modal-foot');
    clear(bodyEl);
    appendChildren(bodyEl, opts.body || []);
    if (opts.message) bodyEl.appendChild(el('p', { text: opts.message }));
    let typed = null;
    let submit = null;
    if (opts.requireText) {
      typed = input({ type: 'text', autocomplete: 'off', placeholder: opts.requireText, aria: { label: t(opts.requireLabel || 'Escribe para confirmar') } });
      bodyEl.appendChild(field(opts.requireLabel || 'Escribe para confirmar', typed, opts.requireText));
    }
    let settled = false;
    function cleanup() {
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('cancel', onCancel);
    }
    function finish(value) {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      resolve(value);
    }
    function onClose() { if (!settled) { settled = true; cleanup(); resolve(false); } }
    function onCancel(ev) { ev.preventDefault(); finish(false); }
    dialog.addEventListener('close', onClose);
    dialog.addEventListener('cancel', onCancel);
    clear(footEl);
    footEl.hidden = false;
    footEl.appendChild(button(t(opts.cancelLabel || 'Cancelar'), function () { finish(false); }, { kind: 'ghost' }));
    submit = button(t(opts.confirmLabel || 'Confirmar'), function () { finish(true); }, { kind: opts.danger ? 'danger' : 'primary' });
    if (opts.requireText) {
      submit.disabled = true;
      typed.addEventListener('input', function () { submit.disabled = typed.value.trim() !== opts.requireText; });
    }
    footEl.appendChild(submit);
    dialog.showModal();
    if (typed) typed.focus(); else if (submit) submit.focus();
  });
}
function showHelpDialog() {
  const rows = [
    [t('Paleta de comandos'), 'Ctrl / Cmd + K'],
    [t('Buscar'), '/'],
    [t('Nueva observación'), 'n'],
    [t('Actualizar vista'), 'r'],
    [t('Cerrar diálogo'), 'Esc'],
    [t('Esta ayuda'), '?']
  ];
  const body = el('div', { class: 'stack' },
    el('p', { class: 'muted', text: t('Atajos disponibles cuando no estás escribiendo en un campo.') }),
    el('div', { class: 'table-wrap' },
      el('table', null,
        el('thead', null, el('tr', null, el('th', { text: t('Acción') }), el('th', { text: t('Atajo') }))),
        el('tbody', null, rows.map(function (row) { return el('tr', null, el('td', { text: row[0] }), el('td', null, el('kbd', { text: row[1] }))); }))
      )
    ),
    el('p', { class: 'small muted', text: t('Todo se ejecuta contra la API local de MemoriuM: RBAC, privacidad, aprobaciones y auditoría siguen aplicándose en el servidor.') })
  );
  openEditor({ title: 'Atajos de teclado', content: [body], submitLabel: 'Cerrar', cancelLabel: null, onSubmit: function () { return true; } });
}

// ── Authentication & shell ─────────────────────────────────────────────────
function handleUnauthorized() {
  if (state.me) {
    state.me = null;
    showToast(t('Sesión caducada o no válida.'), 'warn');
    renderLogin();
  }
}
function applyTheme() {
  const root = document.documentElement;
  root.setAttribute('data-theme', state.theme);
  const btn = byId('theme-btn');
  if (btn) btn.title = t('Tema') + ': ' + state.theme;
}
function applyLang() {
  document.documentElement.lang = state.lang === 'en' ? 'en' : 'es';
  const btn = byId('lang-btn');
  if (btn) btn.textContent = state.lang === 'en' ? 'EN' : 'ES';
  document.title = 'MemoriuM · ' + t('Dashboard local');
  const sub = byId('brand-sub');
  if (sub) sub.textContent = t('Dashboard local');
  const select = byId('project-select');
  if (select && select.options.length > 1) select.options[0].textContent = t(state.projectScoped ? 'Proyecto' : 'Todos los proyectos');
  const menuBtn = byId('menu-toggle');
  if (menuBtn) menuBtn.setAttribute('aria-label', t('Abrir navegación'));
  const refreshBtn = byId('refresh-btn');
  if (refreshBtn) { refreshBtn.setAttribute('aria-label', t('Actualizar vista')); refreshBtn.title = t('Actualizar'); }
  const langBtn = byId('lang-btn');
  if (langBtn) langBtn.setAttribute('aria-label', t('Cambiar idioma'));
  const themeBtn = byId('theme-btn');
  if (themeBtn) themeBtn.setAttribute('aria-label', t('Cambiar tema'));
  const helpBtn = byId('help-btn');
  if (helpBtn) helpBtn.setAttribute('aria-label', t('Ayuda'));
  const palBtn = byId('palette-open');
  if (palBtn) palBtn.setAttribute('aria-label', t('Buscar o ejecutar…'));
  const palLabel = palBtn ? palBtn.querySelector('.palette-trigger-label') : null;
  if (palLabel) palLabel.textContent = t('Buscar o ejecutar…');
  const inputEl = byId('palette-input');
  if (inputEl) inputEl.placeholder = t('Buscar sección, proyecto o acción');
}

const NAV_GROUPS = [
  { title: 'Resumen', items: [
    { route: 'overview', label: 'Resumen', icon: '◈', countKey: null }
  ]},
  { title: 'Memoria', items: [
    { route: 'observations', label: 'Observaciones', icon: '▤', countKey: 'observations' },
    { route: 'graph', label: 'Grafo', icon: '⌘', countKey: null },
    { route: 'sessions', label: 'Sesiones', icon: '◷', countKey: 'sessions' },
    { route: 'projects', label: 'Proyectos', icon: '▦', countKey: null },
    { route: 'prompts', label: 'Prompts', icon: '❝', countKey: 'prompts', governance: true }
  ]},
  { title: 'Curación', items: [
    { route: 'review', label: 'Revisión', icon: '✓', countKey: 'review' },
    { route: 'skills', label: 'Skills', icon: '✦', countKey: 'skills' },
    { route: 'contexts', label: 'Contextos', icon: '▧', countKey: null },
    { route: 'decisions', label: 'Reglas', icon: '⚖', countKey: null },
    { route: 'conflicts', label: 'Conflictos', icon: '⚡', countKey: 'conflicts' }
  ]},
  { title: 'Gobernanza', items: [
    { route: 'approvals', label: 'Aprobaciones', icon: '☑', countKey: 'approvals', governance: true },
    { route: 'privacy', label: 'Privacidad', icon: '◉', countKey: 'privacy', governance: true }
  ]},
  { title: 'Operaciones', items: [
    { route: 'sync', label: 'Sync', icon: '⇄', countKey: 'sync' },
    { route: 'ledger', label: 'Ledger', icon: '≡', countKey: null, governance: true },
    { route: 'audit', label: 'Auditoría', icon: '⛨', countKey: null, governance: true },
    { route: 'system', label: 'Sistema', icon: '⚙', countKey: null }
  ]},
  { title: 'Explorar', items: [
    { route: 'search', label: 'Búsqueda', icon: '⌕', countKey: null },
    { route: 'assist', label: 'Asistencia', icon: '✧', countKey: null }
  ]}
];
function navItemLabel(item) { return t(item.label); }
function renderNav() {
  const nav = byId('nav');
  if (!nav) return;
  clear(nav);
  for (let g = 0; g < NAV_GROUPS.length; g += 1) {
    const group = NAV_GROUPS[g];
    const items = group.items.filter(function (item) { return !item.governance || canApprove(); });
    if (items.length === 0) continue;
    nav.appendChild(el('div', { class: 'nav-group-title', text: t(group.title) }));
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const count = item.countKey ? state.navCounts[item.countKey] : null;
      const isActive = state.route.name === item.route || (item.route === 'observations' && state.route.name === 'observation') || (item.route === 'sessions' && state.route.name === 'session') || (item.route === 'skills' && state.route.name === 'skill');
      const attrs = {
        class: 'nav-item',
        href: '#/' + item.route,
        'aria-current': isActive ? 'page' : undefined,
        on: { click: function () { closeSidebar(); } }
      };
      nav.appendChild(el('a', attrs,
        el('span', { class: 'nav-label' }, el('span', { class: 'nav-icon', 'aria-hidden': 'true', text: item.icon }), el('span', { text: navItemLabel(item) })),
        count !== null && count !== undefined && Number(count) > 0 ? el('span', { class: 'nav-count', text: fmtNumber(count), 'aria-label': fmtNumber(count) }) : null
      ));
    }
  }
}
function closeSidebar() {
  const app = byId('app');
  if (app) app.classList.remove('sidebar-open');
  const btn = byId('menu-toggle');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}
function renderWho() {
  const box = byId('who');
  if (!box) return;
  clear(box);
  if (!state.me) return;
  const me = state.me;
  const local = isLocalMode();
  box.appendChild(el('strong', { text: me.actor && me.actor.display_name ? me.actor.display_name : me.actor.actor_key }));
  box.appendChild(el('div', { class: 'who-row' },
    badge(String(me.role || ''), me.role === 'owner' ? 'accent' : me.role === 'approver' ? 'info' : 'muted'),
    badge(local ? t('Modo local') : t('Servidor'), local ? 'ok' : 'terra')
  ));
  const ws = me.workspace || {};
  box.appendChild(el('span', { text: (ws.name || ws.slug || 'workspace') + ' · ' + (ws.kind || '') }));
  if (!local) {
    box.appendChild(el('div', { class: 'who-row' },
      button(t('Cerrar sesión'), async function () {
        try { await api('/api/v1/auth/logout', { method: 'POST', noAuthRedirect: true }); } catch (err) { /* ignore */ }
        state.me = null;
        renderLogin();
      }, { kind: 'ghost', small: true })
    ));
  }
}
function renderProjectSelect() {
  const select = byId('project-select');
  if (!select) return;
  clear(select);
  if (!state.projectScoped) select.appendChild(el('option', { value: '', text: t('Todos los proyectos') }));
  const seen = {};
  for (let i = 0; i < state.projects.length; i += 1) {
    const p = state.projects[i];
    if (seen[p.name]) continue;
    seen[p.name] = true;
    select.appendChild(el('option', { value: p.name, text: p.name }));
  }
  if (state.project && !seen[state.project] && !state.projectScoped) {
    select.appendChild(el('option', { value: state.project, text: state.project + ' (' + t('no encontrado') + ')' }));
  }
  select.value = state.project;
}
function renderShell() {
  applyLang();
  applyTheme();
  renderProjectSelect();
  renderNav();
  renderWho();
}
function setBanner(message, tone) {
  const banner = byId('banner');
  if (!banner) return;
  if (!message) { banner.hidden = true; clear(banner); return; }
  banner.hidden = false;
  banner.className = 'banner' + (tone ? ' ' + tone : '');
  clear(banner);
  banner.appendChild(el('span', { text: message }));
}
function updateOverviewCache(overview) {
  state.overview = overview;
  const q = overview.queues || {};
  const totals = overview.totals || {};
  state.navCounts = {
    observations: totals.observations,
    review: (q.review_due || 0) + (q.review_drafts || 0),
    skills: totals.skills,
    sessions: totals.active_sessions || 0,
    conflicts: q.sync_conflicts_open || 0,
    approvals: q.approvals_pending || 0,
    privacy: q.privacy_pending || 0,
    prompts: q.prompts || 0,
    sync: (q.sync_conflicts_open || 0) + (q.sync_queue_failed || 0)
  };
  if (overview.project && overview.project.missing) {
    setBanner(t('Proyecto no encontrado') + ': ' + overview.project.label + ' — ' + t('se muestran métricas vacías. Cambia el proyecto activo.'), 'warn');
  } else {
    setBanner('');
  }
  renderNav();
  renderWho();
}
function setProject(name) {
  state.project = name || '';
  writeStore(PROJECT_KEY, state.project);
  renderProjectSelect();
  renderRoute();
}

async function refreshShellData() {
  const me = await api('/api/v1/me', { noAuthRedirect: true });
  state.me = me;
  state.projectScoped = !!(me.scopes && me.scopes.projects && me.scopes.projects.length > 0);
  const allowed = state.projectScoped ? me.scopes.projects : null;
  let list = [];
  try {
    const projectData = await api('/api/v1/projects');
    list = Array.isArray(projectData) ? projectData : (projectData && projectData.projects ? projectData.projects : []);
  } catch (err) { list = []; }
  state.projects = list.map(function (p) {
    return { name: p.canonical_name || p.project || p.name || '', count: p.observation_count || 0, archived: !!p.archived_at };
  }).filter(function (p) { return p.name && (!allowed || allowed.indexOf(p.name) !== -1); });
  if (state.projectScoped) {
    if (!state.project || (allowed && allowed.indexOf(state.project) === -1)) state.project = allowed[0] || '';
  } else if (state.project && state.projects.length > 0) {
    const exists = state.projects.some(function (p) { return p.name === state.project; });
    if (!exists && allowed && allowed.indexOf(state.project) === -1) {
      // keep the project: backend may report it missing; view shows the warning.
    }
  }
  try {
    const overview = await api('/api/v1/dashboard/overview' + buildQuery(Object.assign({ days: 30 }, scopeParams({}))));
    updateOverviewCache(overview);
  } catch (err) {
    state.overview = null;
  }
  renderShell();
}

function renderLogin() {
  document.body.classList.add('auth-locked');
  renderWho();
  const view = byId('view');
  state.seq += 1;
  state.route = { name: 'login', id: '', query: new URLSearchParams() };
  applyLang();
  let tokenInput;
  let bootstrapInput;
  let busy = false;
  async function doAuth(kind) {
    if (busy) return;
    const raw = (kind === 'bootstrap' ? bootstrapInput.value : tokenInput.value).trim();
    if (!raw) { showToast(t('Introduce un token.'), 'warn'); return; }
    busy = true;
    try {
      const path = kind === 'bootstrap' ? '/api/v1/auth/bootstrap' : '/api/v1/auth/login';
      await api(path, { method: 'POST', body: { token: raw }, noAuthRedirect: true });
      if (kind === 'bootstrap') bootstrapInput.value = ''; else tokenInput.value = '';
      await startSession();
    } catch (err) {
      showToast(errorText(err) + (err.remediation ? ' — ' + err.remediation : ''), 'bad');
    } finally { busy = false; }
  }
  tokenInput = input({ type: 'password', autocomplete: 'off', placeholder: 'mrm_… / mboot_…', aria: { label: t('Token de API') } });
  bootstrapInput = input({ type: 'password', autocomplete: 'off', placeholder: 'mboot_…', aria: { label: t('Token de bootstrap') } });
  const form = el('form', { class: 'stack', on: { submit: function (ev) { ev.preventDefault(); doAuth('login'); } } },
    field('Token de API', tokenInput, t('Se usa una sola vez para crear una cookie de sesión HttpOnly; nunca se guarda en el navegador.')),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn btn-primary' }, t('Entrar con token')))
  );
  const bootForm = el('form', { class: 'stack', on: { submit: function (ev) { ev.preventDefault(); doAuth('bootstrap'); } } },
    field('Token de bootstrap', bootstrapInput, t('Token de un solo uso emitido por "memorium serve" o por un owner.')),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'btn' }, t('Canjear bootstrap')))
  );
  setChildren(view, el('div', { class: 'login-wrap' },
    el('div', { class: 'card login-card stack' },
      el('div', { class: 'login-mark', 'aria-hidden': 'true', text: 'M' }),
      el('h1', { text: 'MemoriuM' }),
      el('p', { class: 'muted', text: t('Autenticación requerida') }),
      noticeBox(t('El dashboard local no requiere iniciar sesión: se abrió desde memorium dashboard en loopback.') + ' ' + t('En modo servidor (memorium serve) usa un token de API o el token de bootstrap.'), 'info'),
      noticeBox(t('Si ves esta pantalla, la sesión local no está disponible. Ejecuta de nuevo "memorium dashboard".'), 'warn'),
      form,
      el('hr'),
      bootForm
    )
  ));
  const title = document.title;
  document.title = title;
}

async function startSession() {
  await refreshShellData();
  if (!state.me) { renderLogin(); return; }
  document.body.classList.remove('auth-locked');
  state.booted = true;
  renderShell();
  if (!location.hash) {
    history.replaceState(null, '', '#/overview');
  }
  await renderRoute();
}

// ── Routing ────────────────────────────────────────────────────────────────
const ROUTES = {
  overview: viewOverview, observations: viewObservations, observation: viewObservationDetail,
  sessions: viewSessions, session: viewSessionDetail, projects: viewProjects, graph: viewGraph,
  review: viewReview, skills: viewSkills, skill: viewSkillDetail, contexts: viewContexts,
  decisions: viewDecisions, conflicts: viewConflicts, approvals: viewApprovals, privacy: viewPrivacy,
  prompts: viewPrompts, sync: viewSync, ledger: viewLedger, audit: viewAudit, system: viewSystem,
  search: viewSearch, assist: viewAssist
};
function safeDecodeComponent(part) {
  try { return decodeURIComponent(part); } catch (err) { return part; }
}
function parseHash() {
  let raw = location.hash || '';
  if (raw.charAt(0) === '#') raw = raw.slice(1);
  if (raw.charAt(0) === '/') raw = raw.slice(1);
  if (raw === 'view') raw = '';
  const qIndex = raw.indexOf('?');
  const pathPart = qIndex === -1 ? raw : raw.slice(0, qIndex);
  const queryPart = qIndex === -1 ? '' : raw.slice(qIndex + 1);
  const segments = pathPart.split('/').filter(function (part) { return part.length > 0; });
  const head = segments[0] || 'overview';
  let name = head;
  let id = '';
  if (head === 'observations' && segments[1]) { name = 'observation'; id = safeDecodeComponent(segments[1]); }
  else if (head === 'observations') name = 'observations';
  else if (head === 'sessions' && segments[1]) { name = 'session'; id = safeDecodeComponent(segments[1]); }
  else if (head === 'skills' && segments[1]) { name = 'skill'; id = safeDecodeComponent(segments[1]); }
  else if (segments[1]) id = safeDecodeComponent(segments[1]);
  return { name: name, id: id, query: new URLSearchParams(queryPart) };
}
function navigate(hash) {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}
function replaceHashQuery(name, id, params) {
  const qs = new URLSearchParams();
  const keys = Object.keys(params || {});
  for (let i = 0; i < keys.length; i += 1) {
    const v = params[keys[i]];
    if (v !== undefined && v !== null && v !== '') qs.set(keys[i], String(v));
  }
  const s = qs.toString();
  const hash = '#/' + name + (id ? '/' + encodeURIComponent(id) : '') + (s ? '?' + s : '');
  history.replaceState(null, '', hash);
  state.route = parseHash();
  renderRoute({ skipHashRefresh: true });
}
async function renderRoute() {
  if (!state.me) { renderLogin(); return; }
  const route = parseHash();
  state.route = route;
  const seq = ++state.seq;
  closeSidebar();
  renderNav();
  const fn = ROUTES[route.name];
  const view = byId('view');
  if (!fn) {
    setChildren(view, el('div', { class: 'stack' },
      pageHead({ eyebrow: '404', title: 'Vista no encontrada' }),
      emptyState('?', 'Vista no encontrada', t('La ruta solicitada no existe en el dashboard.'), link(t('Volver al resumen'), '#/overview', { kind: 'primary' }))
    ));
    return;
  }
  if (route.name !== 'overview' && route.name !== 'observation') {
    // keep an accessible loading state while data arrives
    if (!view.firstChild || !view.firstChild.classList || !view.firstChild.classList.contains('page-head')) {
      setChildren(view, el('div', { class: 'loading', role: 'status', text: t('Cargando…') }));
    }
  }
  try {
    await fn(route, seq);
  } catch (err) {
    if (seq !== state.seq) return;
    if (err && err.status === 401) return;
    setChildren(view, el('div', { class: 'stack' },
      pageHead({ eyebrow: t('Error'), title: t('No se pudo cargar la vista') }),
      errorBox(err, function () { renderRoute(); })
    ));
  }
}
function setView(seq, content) {
  if (seq !== state.seq) return;
  setChildren(byId('view'), content);
}
function isCurrent(seq) { return seq === state.seq; }

// ── Palette ────────────────────────────────────────────────────────────────
function paletteCommands() {
  const cmds = [];
  for (let g = 0; g < NAV_GROUPS.length; g += 1) {
    const group = NAV_GROUPS[g];
    for (let i = 0; i < group.items.length; i += 1) {
      const item = group.items[i];
      if (item.governance && !canApprove()) continue;
      cmds.push({ section: t(group.title), title: t(item.label), kind: 'Por sección', run: function () { navigate('#/' + item.route); } });
    }
  }
  for (let i = 0; i < state.projects.length; i += 1) {
    const p = state.projects[i];
    cmds.push({ section: t('Proyectos recientes'), title: p.name, kind: t('Proyecto'), run: (function (name) { return function () { setProject(name); navigate('#/observations'); }; })(p.name) });
  }
  if (canWrite()) cmds.push({ section: t('Acciones'), title: t('Nueva observación'), kind: t('Acción'), run: function () { openNewObservationModal(); } });
  if (isOwner()) cmds.push({ section: t('Acciones'), title: t('Nuevo backup'), kind: t('Acción'), run: function () { openBackupModal(); } });
  cmds.push({ section: t('Acciones'), title: t('Cambiar tema'), kind: t('Acción'), run: function () { cycleTheme(); } });
  cmds.push({ section: t('Acciones'), title: t('Cambiar idioma'), kind: t('Acción'), run: function () { toggleLang(); } });
  cmds.push({ section: t('Acciones'), title: t('Ver atajos'), kind: t('Acción'), run: function () { showHelpDialog(); } });
  return cmds;
}
function renderPalette() {
  const inputEl = byId('palette-input');
  const listEl = byId('palette-list');
  const needle = inputEl.value.trim().toLowerCase();
  const all = paletteCommands();
  const filtered = needle ? all.filter(function (cmd) { return (cmd.section + ' ' + cmd.title + ' ' + cmd.kind).toLowerCase().indexOf(needle) !== -1; }) : all;
  state.paletteItems = filtered;
  if (state.paletteIndex >= filtered.length) state.paletteIndex = Math.max(0, filtered.length - 1);
  clear(listEl);
  if (filtered.length === 0) {
    listEl.appendChild(el('li', { class: 'palette-item', text: t('Comando no encontrado') }));
    return;
  }
  for (let i = 0; i < filtered.length; i += 1) {
    const cmd = filtered[i];
    const row = el('li', {
      class: 'palette-item', role: 'option', 'aria-selected': i === state.paletteIndex ? 'true' : 'false',
      on: {
        click: function () { executePalette(i); },
        mousemove: function () { if (state.paletteIndex !== i) { state.paletteIndex = i; updatePaletteSelection(); } }
      }
    }, el('span', null, el('span', { class: 'palette-kind', text: cmd.section + ' · ' }), cmd.title), el('span', { class: 'palette-kind', text: cmd.kind }));
    listEl.appendChild(row);
  }
}
function updatePaletteSelection() {
  const listEl = byId('palette-list');
  const rows = listEl.querySelectorAll('.palette-item');
  for (let i = 0; i < rows.length; i += 1) {
    rows[i].setAttribute('aria-selected', i === state.paletteIndex ? 'true' : 'false');
    if (i === state.paletteIndex && rows[i].scrollIntoView) rows[i].scrollIntoView({ block: 'nearest' });
  }
}
function executePalette(index) {
  const cmd = state.paletteItems[index];
  const dialog = byId('palette');
  if (dialog.open) dialog.close();
  if (cmd && cmd.run) cmd.run();
}
function openPalette() {
  const dialog = byId('palette');
  const inputEl = byId('palette-input');
  state.paletteIndex = 0;
  inputEl.value = '';
  renderPalette();
  if (!dialog.open) dialog.showModal();
  inputEl.focus();
}

// ── Small chart helpers ────────────────────────────────────────────────────
function barList(items, tone) {
  if (!items || items.length === 0) return emptyState('◇', 'Sin datos');
  const max = items.reduce(function (acc, item) { return Math.max(acc, Number(item.value) || 0); }, 0);
  const list = el('div', { class: 'bar-list' });
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const pct = max > 0 ? Math.max(1, Math.round((Number(item.value) / max) * 100)) : 0;
    const track = svgEl('svg', { class: 'bar-track', viewBox: '0 0 100 10', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      svgEl('rect', { x: 0, y: 0, width: 100, height: 10, rx: 5, class: 'svg-fill-track' }),
      svgEl('rect', { x: 0, y: 0, width: pct, height: 10, rx: 5, class: 'svg-fill-' + (item.tone || tone || 'accent') })
    );
    list.appendChild(el('div', { class: 'bar-item' },
      el('span', { class: 'bar-label', title: String(item.label), text: String(item.label) }),
      track,
      el('span', { class: 'bar-value', text: fmtNumber(item.value) })
    ));
  }
  return list;
}
const ACTIVITY_SERIES = [
  { key: 'searches', label: 'Búsquedas', cls: 'svg-fill-accent' },
  { key: 'saves', label: 'Guardados', cls: 'svg-fill-terra' },
  { key: 'assists', label: 'Asistencias', cls: 'svg-fill-info' },
  { key: 'reviews', label: 'Revisiones', cls: 'svg-fill-warn' },
  { key: 'other', label: 'Otros', cls: 'svg-fill-muted' }
];
function activityChart(series) {
  if (!series || series.length === 0) return emptyState('◇', 'Sin actividad');
  const width = 760, height = 230, padL = 34, padR = 8, padT = 10, padB = 26;
  const innerW = width - padL - padR, innerH = height - padT - padB;
  const max = series.reduce(function (acc, p) { return Math.max(acc, Number(p.total) || 0); }, 0);
  const chartMax = max > 0 ? max : 1;
  const n = series.length;
  const slot = innerW / n;
  const barW = Math.max(2, slot * 0.68);
  const svg = svgEl('svg', { class: 'chart-svg', viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': t('Actividad diaria del ledger') });
  for (let g = 0; g <= 4; g += 1) {
    const y = padT + innerH - (innerH * g) / 4;
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: width - padR, y2: y, class: 'svg-grid' }));
    svg.appendChild(svgEl('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', class: 'svg-axis-text', text: String(Math.round((chartMax * g) / 4)) }));
  }
  for (let i = 0; i < n; i += 1) {
    const point = series[i];
    const x = padL + i * slot + (slot - barW) / 2;
    let yCursor = padT + innerH;
    const bar = svgEl('g', null, svgEl('title', { text: point.date + ' · ' + fmtNumber(point.total) + ' ' + t('eventos') }));
    for (let s = 0; s < ACTIVITY_SERIES.length; s += 1) {
      const spec = ACTIVITY_SERIES[s];
      const value = Number(point[spec.key]) || 0;
      if (value <= 0) continue;
      const h = (value / chartMax) * innerH;
      yCursor -= h;
      bar.appendChild(svgEl('rect', { x: x, y: yCursor, width: barW, height: Math.max(0.6, h), rx: 1.5, class: spec.cls }));
    }
    if (point.total === 0) {
      bar.appendChild(svgEl('rect', { x: x, y: padT + innerH - 1, width: barW, height: 1, rx: 1, class: 'svg-fill-track' }));
    }
    svg.appendChild(bar);
    const step = Math.max(1, Math.ceil(n / 6));
    if (i % step === 0 || i === n - 1) {
      svg.appendChild(svgEl('text', { x: x + barW / 2, y: height - 8, 'text-anchor': 'middle', class: 'svg-axis-text', text: String(point.date).slice(5) }));
    }
  }
  if (max === 0) {
    svg.appendChild(svgEl('text', { x: width / 2, y: padT + innerH / 2, 'text-anchor': 'middle', class: 'svg-axis-text', text: t('Sin actividad en el periodo') }));
  }
  const legend = el('div', { class: 'chart-legend' }, ACTIVITY_SERIES.map(function (spec) {
    return el('span', null, el('span', { class: 'legend-dot ' + spec.cls, 'aria-hidden': 'true', text: '' }), t(spec.label));
  }));
  return el('div', { class: 'chart-wrap' }, svg, legend);
}

// ── Global events ──────────────────────────────────────────────────────────
function toggleLang() {
  state.lang = state.lang === 'en' ? 'es' : 'en';
  writeStore(LANG_KEY, state.lang);
  renderShell();
  if (state.me) renderRoute(); else renderLogin();
}
function cycleTheme() {
  state.theme = state.theme === 'auto' ? 'light' : state.theme === 'light' ? 'dark' : 'auto';
  writeStore(THEME_KEY, state.theme);
  applyTheme();
  const next = state.theme === 'auto' ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? t('oscuro') : t('claro')) : t(state.theme === 'light' ? 'claro' : 'oscuro');
  showToast(t('Tema') + ': ' + next, 'ok');
}
function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}
function bindEvents() {
  window.addEventListener('hashchange', function () { if (state.me) renderRoute(); });
  const skipLink = document.querySelector('.skip-link');
  if (skipLink) skipLink.addEventListener('click', function (ev) {
    ev.preventDefault();
    const main = byId('view');
    if (main) { main.focus(); main.scrollIntoView(); }
  });
  const select = byId('project-select');
  if (select) select.addEventListener('change', function () { setProject(select.value); });
  byId('refresh-btn').addEventListener('click', function () { if (state.me) renderRoute(); });
  byId('lang-btn').addEventListener('click', toggleLang);
  byId('theme-btn').addEventListener('click', cycleTheme);
  byId('help-btn').addEventListener('click', showHelpDialog);
  byId('palette-open').addEventListener('click', openPalette);
  byId('menu-toggle').addEventListener('click', function () {
    const app = byId('app');
    const open = app.classList.toggle('sidebar-open');
    byId('menu-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  const app = byId('app');
  app.addEventListener('click', function (ev) {
    if (ev.target === app && app.classList.contains('sidebar-open')) closeSidebar();
  });
  const modalClose = document.querySelector('[data-modal-close]');
  if (modalClose) modalClose.addEventListener('click', function () { byId('modal').close(); });
  const palette = byId('palette');
  const paletteInput = byId('palette-input');
  paletteInput.addEventListener('input', function () { state.paletteIndex = 0; renderPalette(); });
  paletteInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if (state.paletteIndex < state.paletteItems.length - 1) { state.paletteIndex += 1; updatePaletteSelection(); } }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (state.paletteIndex > 0) { state.paletteIndex -= 1; updatePaletteSelection(); } }
    else if (ev.key === 'Enter') { ev.preventDefault(); executePalette(state.paletteIndex); }
  });
  palette.addEventListener('click', function (ev) { if (ev.target === palette) palette.close(); });
  byId('modal').addEventListener('click', function (ev) { if (ev.target === byId('modal')) byId('modal').close(); });
  document.addEventListener('keydown', function (ev) {
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'k' && state.me) { ev.preventDefault(); openPalette(); return; }
    if (ev.key === '?' && !isTypingTarget(ev.target) && state.me) { ev.preventDefault(); showHelpDialog(); return; }
    if (ev.key === '/' && !isTypingTarget(ev.target) && state.me) {
      const target = byId('view').querySelector('[data-search-focus]');
      if (target) { ev.preventDefault(); target.focus(); }
      return;
    }
    if (!isTypingTarget(ev.target) && state.me && !byId('modal').open && !byId('palette').open) {
      if (ev.key === 'n' && canWrite()) { ev.preventDefault(); openNewObservationModal(); }
      else if (ev.key === 'r') { ev.preventDefault(); renderRoute(); }
    }
  });
}

async function init() {
  state.lang = readStore(LANG_KEY, 'es') === 'en' ? 'en' : 'es';
  const storedTheme = readStore(THEME_KEY, 'auto');
  state.theme = storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : 'auto';
  state.project = readStore(PROJECT_KEY, '');
  const projectCookie = readCookie('memorium_project');
  if (projectCookie) {
    state.project = projectCookie;
    writeStore(PROJECT_KEY, projectCookie);
    document.cookie = 'memorium_project=; Path=/; Max-Age=0; SameSite=Lax';
  }
  applyTheme();
  applyLang();
  bindEvents();
  try {
    await startSession();
  } catch (err) {
    if (err && err.status === 401) {
      state.me = null;
      renderLogin();
    } else {
      state.me = null;
      const view = byId('view');
      setChildren(view, el('div', { class: 'login-wrap' }, el('div', { class: 'card stack' },
        el('h1', { text: 'MemoriuM' }),
        errorBox(err, function () { window.location.reload(); })
      )));
    }
  }
}
`;
