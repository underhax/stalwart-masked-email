import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryRequired } from '../src/ui/dom.ts';
import {
  applyControlStates,
  collectOptionsElements,
  renderOptionsSectionVisibility,
} from '../src/ui/options-view.ts';
import { loadHtmlDocument, SYNTHETIC_API_KEY, SYNTHETIC_SERVER_ORIGIN } from './helpers.ts';

function noopSelect(): void {}

function emptyTranslate(): string {
  return '';
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('options view rendering and control states', () => {
  it('renders unconfigured, session-locked, and session-active states with write-only inputs cleared', () => {
    const doc: Document = loadHtmlDocument('options.html');
    const elements = collectOptionsElements(doc);
    const onSelect = vi.fn<(domain: string) => void>();
    const onRemove = vi.fn<(domain: string) => void>();

    elements.apiKeyInput.value = SYNTHETIC_API_KEY;
    elements.unlockApiKeyInput.value = SYNTHETIC_API_KEY;

    renderOptionsSectionVisibility(
      doc,
      elements,
      {
        defaultEmailDomain: '',
        emailDomains: [],
        hasSessionKey: false,
        isConfigured: false,
        serverOrigin: '',
      },
      emptyTranslate,
      onSelect,
      onRemove,
    );
    expect(elements.setupSection.hidden).toBe(false);
    expect(elements.configuredSection.hidden).toBe(true);
    expect(elements.apiKeyInput.value).toBe('');
    expect(elements.unlockApiKeyInput.value).toBe('');

    renderOptionsSectionVisibility(
      doc,
      elements,
      {
        accountDomain: 'example.com',
        defaultEmailDomain: 'alias.example.org',
        emailDomains: ['alias.example.org'],
        hasSessionKey: false,
        isConfigured: true,
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
      emptyTranslate,
      onSelect,
      onRemove,
    );
    expect(elements.setupSection.hidden).toBe(true);
    expect(elements.configuredSection.hidden).toBe(false);
    expect(elements.unlockSection.hidden).toBe(false);
    expect(elements.testButton.hidden).toBe(true);
    expect(elements.endSessionButton.hidden).toBe(true);
    expect(elements.sessionStatusBadge.classList.contains('status-badge-locked')).toBe(true);
    expect(elements.sessionStatusBadge.textContent).toBe('Session locked');

    queryRequired<HTMLInputElement>(
      doc,
      'input[name="default-email-domain"][value="alias.example.org"]',
    ).dispatchEvent(new Event('change'));
    expect(onSelect).toHaveBeenCalledWith('alias.example.org');

    queryRequired<HTMLButtonElement>(doc, '.domain-remove-btn').click();
    expect(onRemove).toHaveBeenCalledWith('alias.example.org');

    renderOptionsSectionVisibility(
      doc,
      elements,
      {
        defaultEmailDomain: '',
        emailDomains: [],
        hasSessionKey: true,
        isConfigured: true,
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
      emptyTranslate,
      noopSelect,
      noopSelect,
    );
    expect(elements.unlockSection.hidden).toBe(true);
    expect(elements.testButton.hidden).toBe(false);
    expect(elements.endSessionButton.hidden).toBe(false);
    expect(elements.sessionStatusBadge.classList.contains('status-badge-active')).toBe(true);
    expect(elements.sessionStatusBadge.textContent).toBe('Active (session)');
  });

  it('updates action button labels and disabled states across active actions', () => {
    const doc: Document = loadHtmlDocument('options.html');
    const elements = collectOptionsElements(doc);
    const lockedView = {
      defaultEmailDomain: '',
      emailDomains: [],
      hasSessionKey: false,
      isConfigured: true,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    };

    elements.unlockApiKeyInput.value = SYNTHETIC_API_KEY;
    applyControlStates(elements, lockedView, 'idle', emptyTranslate);
    expect(elements.unlockButton.disabled).toBe(false);
    expect(elements.unlockButton.textContent).toBe('Verify & Unlock Session');

    applyControlStates(elements, lockedView, 'unlocking', emptyTranslate);
    expect(elements.unlockButton.disabled).toBe(true);
    expect(elements.unlockButton.textContent).toBe('Verifying & Unlocking...');

    applyControlStates(elements, lockedView, 'saving', emptyTranslate);
    expect(elements.saveButton.textContent).toBe('Verifying & Saving...');

    applyControlStates(elements, lockedView, 'testing', emptyTranslate);
    expect(elements.testButton.textContent).toBe('Testing...');
  });
});
