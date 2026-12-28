import { DASHBOARD_HTML, DASHBOARD_ICON } from './assets.js';
import { JS_CORE } from './js-core.js';
import { JS_CURATION } from './js-curation.js';
import { JS_HOME } from './js-home.js';
import { EN } from './js-i18n.js';
import { JS_INBOX } from './js-inbox.js';
import { JS_MEMORY } from './js-memory.js';
import { JS_SKILLS } from './js-skills.js';
import { JS_SYSTEM } from './js-system.js';
import { JS_VALUE } from './js-value.js';
import { JS_UI } from './js-ui.js';
import { DASHBOARD_CSS } from './styles.js';

export { DASHBOARD_CSS, DASHBOARD_HTML, DASHBOARD_ICON };

export const DASHBOARD_JS = [
  '(function () {',
  "'use strict';",
  `const EN = ${JSON.stringify(EN)};`,
  JS_CORE,
  JS_UI,
  JS_HOME,
  JS_INBOX,
  JS_MEMORY,
  JS_CURATION,
  JS_SKILLS,
  JS_SYSTEM,
  JS_VALUE,
  'init();',
  '})();',
  '',
].join('\n');
