import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JmapError, StorageError } from '../src/core/types.ts';
import {
  applyI18n,
  formatJmapError,
  formatStorageError,
  formatValidationError,
  localizeMessage,
  queryRequired,
  setBannerState,
} from '../src/ui/dom.ts';

function emptyTranslate(): string {
  return '';
}

function fixedTranslate(key: string): string {
  const dictionary: Record<string, string> = {
    al: 'Clear',
    lbl: 'Prefix',
    ph: 'Enter prefix',
  };
  return dictionary[key] ?? '';
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dom helpers', () => {
  it('queries required elements and throws when missing', () => {
    const doc: Document = new DOMParser().parseFromString('<div id="target">ok</div>', 'text/html');
    const el: HTMLElement = queryRequired<HTMLElement>(doc, '#target');
    expect(el.textContent).toBe('ok');
    expect(() => queryRequired(doc, '#missing')).toThrow('Missing required DOM element: #missing');
  });

  it('applies i18n attributes and skips empty, null, untranslated, or non-input placeholders', () => {
    const doc: Document = new DOMParser().parseFromString(
      '<label data-i18n="lbl"></label><span id="empty" data-i18n="">keep</span><span id="missing-key" data-i18n="unknown">original</span><span id="null-attr" data-i18n="lbl">keepNull</span><input data-i18n-placeholder="ph" /><div data-i18n-placeholder="ph"></div><button data-i18n-aria-label="al"></button>',
      'text/html',
    );
    const nullAttrEl: HTMLElement = queryRequired<HTMLElement>(doc, '#null-attr');
    vi.spyOn(nullAttrEl, 'getAttribute').mockReturnValueOnce(null);

    applyI18n(doc, fixedTranslate);

    expect(doc.querySelector('label')?.textContent).toBe('Prefix');
    expect(queryRequired<HTMLElement>(doc, '#empty').textContent).toBe('keep');
    expect(queryRequired<HTMLElement>(doc, '#missing-key').textContent).toBe('original');
    expect(nullAttrEl.textContent).toBe('keepNull');
    expect(doc.querySelector('input')?.placeholder).toBe('Enter prefix');
    expect(doc.querySelector('button')?.getAttribute('aria-label')).toBe('Clear');
    expect(localizeMessage(fixedTranslate, 'lbl', 'Fallback')).toBe('Prefix');
    expect(localizeMessage(emptyTranslate, 'lbl', 'Fallback')).toBe('Fallback');
  });

  it('toggles banner classes and visibility via textContent and hidden', () => {
    const doc: Document = new DOMParser().parseFromString(
      '<div id="banner" hidden></div>',
      'text/html',
    );
    const banner: HTMLElement = queryRequired<HTMLElement>(doc, '#banner');

    setBannerState(banner, 'error', 'Failed');
    expect(banner.hidden).toBe(false);
    expect(banner.classList.contains('status-banner-error')).toBe(true);
    expect(banner.textContent).toBe('Failed');

    setBannerState(banner, 'info', 'Info');
    expect(banner.classList.contains('status-banner-info')).toBe(true);
    expect(banner.textContent).toBe('Info');

    setBannerState(banner, 'success', 'Done');
    expect(banner.classList.contains('status-banner-error')).toBe(false);
    expect(banner.classList.contains('status-banner-success')).toBe(true);

    setBannerState(banner, 'none', '');
    expect(banner.hidden).toBe(true);
    expect(banner.textContent).toBe('');
  });

  it('formats validation errors with fallback messages', () => {
    expect(formatValidationError({ code: 'server_url_invalid' }, emptyTranslate)).toContain(
      'HTTPS',
    );
  });

  it.each<{ error: JmapError; expectedFragment: string }>([
    { error: { code: 'unauthorized' }, expectedFragment: 'Authentication failed' },
    { error: { code: 'capability_missing' }, expectedFragment: 'urn:stalwart:jmap' },
    { error: { code: 'same_origin_violation' }, expectedFragment: 'cross-origin' },
    { error: { code: 'response_too_large' }, expectedFragment: '64 KB' },
    { error: { code: 'timeout' }, expectedFragment: 'timed out' },
    { error: { code: 'network_error' }, expectedFragment: 'Network error' },
    { error: { code: 'invalid_payload' }, expectedFragment: 'unexpected JMAP' },
    { error: { code: 'http_error', detail: 'HTTP 502' }, expectedFragment: 'HTTP 502' },
    { error: { code: 'method_failed' }, expectedFragment: 'Unknown server error' },
  ])('formats JMAP error $error.code with fallback message', ({ error, expectedFragment }) => {
    expect(formatJmapError(error, emptyTranslate)).toContain(expectedFragment);
  });

  it.each<{ error: StorageError; expectedFragment: string }>([
    { error: { code: 'corrupted' }, expectedFragment: 'corrupted' },
    { error: { code: 'permission_denied' }, expectedFragment: 'denied' },
    { error: { code: 'storage_failure' }, expectedFragment: 'Unable to access extension storage.' },
  ])('formats storage error $error.code with fallback message', ({ error, expectedFragment }) => {
    expect(formatStorageError(error, emptyTranslate)).toContain(expectedFragment);
  });
});
