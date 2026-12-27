import { DASHBOARD_CSS, DASHBOARD_HTML } from './assets.js';
import { JS_CORE } from './js-core.js';
import { JS_VIEWS_MEMORY } from './js-views-memory.js';
import { JS_VIEWS_CURATION } from './js-views-curation.js';
import { JS_VIEWS_GOVERNANCE } from './js-views-governance.js';
import { JS_VIEWS_OPS } from './js-views-ops.js';

export { DASHBOARD_CSS, DASHBOARD_HTML };

/**
 * SPA autocontenida del dashboard (sin CDN, sin recursos externos, sin innerHTML/eval).
 * Se concatena en un único IIFE servido en /dashboard.js bajo CSP `script-src 'self'`.
 */
export const DASHBOARD_JS = [
  '(function () {',
  JS_CORE,
  JS_VIEWS_MEMORY,
  JS_VIEWS_CURATION,
  JS_VIEWS_GOVERNANCE,
  JS_VIEWS_OPS,
  'init();',
  '})();',
  '',
].join('\n');
