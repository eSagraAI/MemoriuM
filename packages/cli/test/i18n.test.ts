import { describe, expect, it } from 'vitest';
import { commandHelp, mainHelp, resolveCliLang, type HelpContext } from '../src/i18n.js';

const CONTEXT: HelpContext = {
  version: '1.0.1',
  observationTypes: ['decision', 'discovery'],
  profileNames: ['core', 'agent', 'admin'],
  hookEvents: ['session-start', 'session-end'],
  setupHosts: ['generic', 'claude-code'],
};

describe('CLI language resolution', () => {
  it('uses --lang before MEMORIUM_LANG and the system locale, and strips the flag', () => {
    const resolution = resolveCliLang(
      ['save', '--lang', 'en', 'texto'],
      { MEMORIUM_LANG: 'es', LANG: 'es_ES.UTF-8' },
      'es-ES',
    );
    expect(resolution.lang).toBe('en');
    expect(resolution.args).toEqual(['save', 'texto']);
    expect(resolution.invalidFlag).toBeUndefined();
  });

  it('supports --lang=es at the leading position', () => {
    const resolution = resolveCliLang(['--lang=es', '--help'], { LANG: 'en_US.UTF-8' }, 'en-US');
    expect(resolution.lang).toBe('es');
    expect(resolution.args).toEqual(['--help']);
  });

  it('uses MEMORIUM_LANG before the system locale; non-es values map to English', () => {
    expect(
      resolveCliLang([], { MEMORIUM_LANG: 'es', LANG: 'en_US.UTF-8' }, 'en-US').lang,
    ).toBe('es');
    expect(
      resolveCliLang([], { MEMORIUM_LANG: 'fr_FR', LANG: 'es_ES.UTF-8' }, 'es-ES').lang,
    ).toBe('en');
  });

  it('detects Spanish from LC_ALL/LANG/Intl locale and defaults to English otherwise', () => {
    expect(resolveCliLang([], { LANG: 'es_ES.UTF-8' }, 'en-US').lang).toBe('es');
    expect(resolveCliLang([], { LANG: 'fr_FR.UTF-8' }, 'es-ES').lang).toBe('en');
    expect(resolveCliLang([], { LC_ALL: 'en_US.UTF-8', LANG: 'es_ES.UTF-8' }, 'es-ES').lang).toBe('en');
    expect(resolveCliLang([], { LC_ALL: 'es_MX.UTF-8' }, 'en-US').lang).toBe('es');
    expect(resolveCliLang([], {}, 'es-AR').lang).toBe('es');
    expect(resolveCliLang([], {}, 'en-GB').lang).toBe('en');
    expect(resolveCliLang([], {}, 'ja-JP').lang).toBe('en');
  });

  it('marks invalid --lang values without losing deterministic fallback language', () => {
    const resolution = resolveCliLang(['--lang', 'fr', '--help'], { MEMORIUM_LANG: 'es' }, 'en-US');
    expect(resolution.invalidFlag).toBe('fr');
    expect(resolution.lang).toBe('es');
    expect(resolution.args).toEqual(['--help']);
  });

  it('localizes main and command help, documenting --lang and MEMORIUM_LANG', () => {
    const enMain = mainHelp('en', CONTEXT);
    const esMain = mainHelp('es', CONTEXT);
    expect(enMain).toContain('Usage: memorium <command> [options]');
    expect(enMain).toContain('--lang <en|es>');
    expect(enMain).toContain('MEMORIUM_LANG');
    expect(enMain).not.toContain('Uso:');
    expect(esMain).toContain('Uso: memorium <comando> [opciones]');
    expect(esMain).toContain('--lang <en|es>');
    expect(esMain).toContain('MEMORIUM_LANG');
    expect(esMain).not.toContain('Usage:');

    for (const command of ['init', 'doctor', 'save', 'search', 'dashboard', 'sync', 'repair']) {
      const en = commandHelp('en', command, CONTEXT);
      const es = commandHelp('es', command, CONTEXT);
      expect(en, command).toBeDefined();
      expect(es, command).toBeDefined();
      expect(en).toContain('Usage: memorium');
      expect(en).not.toContain('Uso:');
      expect(es).toContain('Uso: memorium');
      expect(es).not.toContain('Usage:');
    }

    const enSave = commandHelp('en', 'save', CONTEXT) ?? '';
    const esSave = commandHelp('es', 'save', CONTEXT) ?? '';
    expect(enSave).toContain('quick save');
    expect(enSave).toContain('--lang <en|es>');
    expect(esSave).toContain('guardado rápido');
    expect(esSave).toContain('--lang <en|es>');
    expect(commandHelp('en', 'nope', CONTEXT)).toBeUndefined();
    expect(commandHelp('es', 'nope', CONTEXT)).toBeUndefined();
  });
});
