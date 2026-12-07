import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREATED_BY_CLIENT } from '../src/core/jmap.ts';
import { SESSION_AUTH_STORAGE_KEY, SESSION_EMAILS_STORAGE_KEY } from '../src/core/session.ts';
import { SETTINGS_STORAGE_KEY } from '../src/core/storage.ts';
import type { FetchFn } from '../src/core/types.ts';
import { queryRequired } from '../src/ui/dom.ts';
import { bootstrapPopup } from '../src/ui/popup.ts';
import {
  createFakeAdapter,
  createJsonResponse,
  createStalwartSessionPayload,
  loadHtmlDocument,
  SYNTHETIC_API_KEY,
  SYNTHETIC_MASKED_EMAIL,
  SYNTHETIC_SERVER_ORIGIN,
} from './helpers.ts';

function noopClose(): void {}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
  document.body.removeAttribute('data-popup-root');
  Reflect.deleteProperty(globalThis, 'browser');
});

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('popup controller', () => {
  it('auto-opens Settings and closes popup when unconfigured or when session API key is missing', async () => {
    const unconfiguredDoc: Document = loadHtmlDocument('popup.html');
    const unconfiguredHarness = createFakeAdapter();

    await bootstrapPopup(unconfiguredDoc, () => unconfiguredHarness.adapter);
    expect(unconfiguredHarness.getOpenOptionsCount()).toBe(1);
    expect(unconfiguredHarness.getClosePopupCount()).toBe(1);

    const lockedDoc: Document = loadHtmlDocument('popup.html');
    const lockedHarness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(lockedDoc, () => lockedHarness.adapter);
    expect(lockedHarness.getOpenOptionsCount()).toBe(1);
    expect(lockedHarness.getClosePopupCount()).toBe(1);
  });

  it('closes popup when clicking Settings button in configured active session', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    queryRequired<HTMLButtonElement>(doc, '#open-settings-header').click();
    await flushPromises();
    expect(harness.getOpenOptionsCount()).toBe(1);
    expect(harness.getClosePopupCount()).toBe(1);
  });

  it('shows empty-tab session overview, supports manual creation, copy, and context-scoped history clear', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const emptyDoc: Document = loadHtmlDocument('popup.html');
    const emptyHarness = createFakeAdapter({
      activeTabUrl: 'about:newtab',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(emptyDoc, () => emptyHarness.adapter);
    expect(queryRequired<HTMLElement>(emptyDoc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(emptyDoc, '#form-panel').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(emptyDoc, '#session-empty-notice').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(emptyDoc, '#session-email-list').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(emptyDoc, '#clear-history-button').hidden).toBe(true);

    queryRequired<HTMLButtonElement>(emptyDoc, '#session-create-button').click();
    expect(queryRequired<HTMLElement>(emptyDoc, '#form-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(emptyDoc, '#session-panel').hidden).toBe(true);

    const populatedDoc: Document = loadHtmlDocument('popup.html');
    const populatedHarness = createFakeAdapter({
      activeTabUrl: 'about:newtab',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [
            {
              createdAt: '1970-01-01T00:00:05Z',
              description: 'Shop Example',
              email: 'active.one@example.com',
              expiresAt: '1970-01-01T01:00:00Z',
              forDomain: 'https://www.shop.example.org',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:04Z',
              email: 'manual.only@example.com',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:03Z',
              email: 'private.secret@example.com',
              forDomain: 'https://private.example.org',
              incognito: true,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'expired.alias@example.com',
              expiresAt: '1970-01-01T00:00:10Z',
              forDomain: 'https://expired.example.org',
              incognito: false,
            },
          ],
        },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(populatedDoc, () => populatedHarness.adapter);

    const items = populatedDoc.querySelectorAll('.session-email-item');
    expect(items).toHaveLength(2);
    expect(populatedDoc.body.textContent).not.toContain('private.secret@example.com');
    expect(populatedDoc.body.textContent).not.toContain('expired.alias@example.com');

    populatedDoc.querySelectorAll<HTMLButtonElement>('.session-copy-btn').item(1).click();
    vi.useRealTimers();
    await flushPromises();
    expect(populatedHarness.clipboardCalls).toEqual(['manual.only@example.com']);
    expect(queryRequired<HTMLElement>(populatedDoc, '#session-copy-status').hidden).toBe(false);

    queryRequired<HTMLButtonElement>(populatedDoc, '#clear-history-button').click();
    await flushPromises();
    expect(queryRequired<HTMLElement>(populatedDoc, '#session-empty-notice').hidden).toBe(false);
    expect(populatedHarness.sessionStorageState.get(SESSION_EMAILS_STORAGE_KEY)).toEqual({
      entries: [
        {
          createdAt: '1970-01-01T00:00:03Z',
          email: 'private.secret@example.com',
          forDomain: 'https://private.example.org',
          incognito: true,
        },
      ],
    });
  });

  it('filters site-scoped aliases across subdomains, hides unrelated aliases, and supports Create Another', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://auth.shop.example.org/login',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [
            {
              createdAt: '1970-01-01T00:00:02Z',
              description: 'Shop Login',
              email: 'shop.alias@example.com',
              forDomain: 'https://www.shop.example.org',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'unrelated.other@example.com',
              forDomain: 'https://other.example.net',
              incognito: false,
            },
          ],
        },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#form-panel').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#clear-history-button').hidden).toBe(true);
    expect(doc.querySelectorAll('.session-email-item')).toHaveLength(1);
    expect(doc.body.textContent).toContain('shop.alias@example.com');
    expect(doc.body.textContent).not.toContain('unrelated.other@example.com');
    expect(queryRequired<HTMLButtonElement>(doc, '#session-create-button').textContent).toBe(
      'Create Another',
    );

    queryRequired<HTMLButtonElement>(doc, '.session-copy-btn').click();
    await flushPromises();
    expect(harness.clipboardCalls).toEqual(['shop.alias@example.com']);

    queryRequired<HTMLButtonElement>(doc, '#session-create-button').click();
    expect(queryRequired<HTMLElement>(doc, '#form-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(true);
  });

  it('opens form directly on a web tab with zero matching session aliases even when unrelated aliases exist', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'other.site@example.com',
              forDomain: 'https://other.example.net',
              incognito: false,
            },
          ],
        },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.net',
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    expect(queryRequired<HTMLElement>(doc, '#form-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#email-domain-field').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#address-preview').textContent).toBe(
      'shopexampleorg.<code16>@example.net',
    );
  });

  it('prefills form, clamps durations, records session email with UTC offset expiration, and copies to clipboard', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const doc: Document = loadHtmlDocument('popup.html');
    let sentCreateEntry: Record<string, unknown> | undefined;
    const fetchMock = vi.fn<FetchFn>(async (url, init) => {
      if (url.endsWith('/jmap/session')) {
        return createJsonResponse(createStalwartSessionPayload());
      }
      const body = JSON.parse(String(init.body)) as {
        methodCalls: [[string, { create: { m1: Record<string, unknown> } }, string]];
      };
      sentCreateEntry = body.methodCalls[0][1].create.m1;
      return createJsonResponse({
        methodResponses: [
          ['x:MaskedEmail/set', { created: { m1: { email: SYNTHETIC_MASKED_EMAIL } } }, 'c1'],
        ],
      });
    });

    const harness = createFakeAdapter({
      activeTabIncognito: true,
      activeTabUrl: 'https://www.shop.example.org/checkout?step=1',
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.net',
          defaultEmailDomain: 'alias.example.org',
          emailDomains: ['alias.example.org', 'second.example.net'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    const prefixInput = queryRequired<HTMLInputElement>(doc, '#email-prefix');
    const descInput = queryRequired<HTMLInputElement>(doc, '#description');
    const forDomainInput = queryRequired<HTMLInputElement>(doc, '#for-domain');
    const emailDomainSelect = queryRequired<HTMLSelectElement>(doc, '#email-domain');
    const clearPrefixButton = queryRequired<HTMLButtonElement>(doc, '#clear-prefix-button');
    const daysInput = queryRequired<HTMLInputElement>(doc, '#exp-days');
    const hoursInput = queryRequired<HTMLInputElement>(doc, '#exp-hours');
    const minutesInput = queryRequired<HTMLInputElement>(doc, '#exp-minutes');
    const preset15m = queryRequired<HTMLButtonElement>(doc, '[data-exp-minutes="15"]');

    expect(prefixInput.value).toBe('shopexampleorg');
    expect(descInput.value).toBe('shop.example.org');
    expect(forDomainInput.value).toBe('https://www.shop.example.org');
    emailDomainSelect.value = 'second.example.net';
    emailDomainSelect.dispatchEvent(new Event('change'));
    clearPrefixButton.click();

    preset15m.click();
    daysInput.value = '1';
    hoursInput.value = '2';
    minutesInput.value = '30';
    daysInput.dispatchEvent(new Event('input'));

    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();

    expect(sentCreateEntry).toEqual({
      createdBy: CREATED_BY_CLIENT,
      description: 'shop.example.org',
      emailDomain: 'second.example.net',
      enable: true,
      expiresAt: '1970-01-02T02:30:00Z',
      forDomain: 'https://www.shop.example.org',
    });
    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#session-panel-title').textContent).toBe(
      'Masked Email Created',
    );
    expect(queryRequired<HTMLElement>(doc, '.session-email-item-recent').textContent).toContain(
      SYNTHETIC_MASKED_EMAIL,
    );
    expect(queryRequired<HTMLElement>(doc, '.session-email-meta').textContent).toMatch(
      /Expires: \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC(?:[+-]\d{1,2}(?::\d{2})?)?\)$/u,
    );
    expect(harness.clipboardCalls).toEqual([SYNTHETIC_MASKED_EMAIL]);
    expect(harness.sessionStorageState.get(SESSION_EMAILS_STORAGE_KEY)).toEqual({
      entries: [
        {
          createdAt: '1970-01-01T00:00:00.000Z',
          description: 'shop.example.org',
          email: SYNTHETIC_MASKED_EMAIL,
          expiresAt: '1970-01-02T02:30:00Z',
          forDomain: 'https://www.shop.example.org',
          incognito: true,
        },
      ],
    });
  });

  it('prevents duplicate submissions while in flight and preserves created email display even when forDomain is cleared', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    let resolveSession: ((response: Response) => void) | undefined;
    let callCount: number = 0;

    const fetchMock = vi.fn<FetchFn>(async (url) => {
      callCount += 1;
      if (url.endsWith('/jmap/session')) {
        return new Promise<Response>((resolve) => {
          resolveSession = resolve;
        });
      }
      return createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: {
                m1: {
                  email: SYNTHETIC_MASKED_EMAIL,
                  expiresAt: '2099-01-01T00:00:00Z',
                },
              },
            },
            'c1',
          ],
        ],
      });
    });

    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    queryRequired<HTMLInputElement>(doc, '#for-domain').value = '';
    const form = queryRequired<HTMLFormElement>(doc, '#create-form');
    const createButton = queryRequired<HTMLButtonElement>(doc, '#create-button');

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(createButton.disabled).toBe(true);

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(callCount).toBe(1);

    resolveSession?.(createJsonResponse(createStalwartSessionPayload()));
    await flushPromises();

    expect(createButton.disabled).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '.session-email-address').textContent).toBe(
      SYNTHETIC_MASKED_EMAIL,
    );
    expect(harness.clipboardCalls).toEqual([SYNTHETIC_MASKED_EMAIL]);
  });

  it('shows permission, clipboard, JMAP, validation, and storage error states safely without leaking API key', async () => {
    const docMissingPerm: Document = loadHtmlDocument('popup.html');
    const noPermHarness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    await bootstrapPopup(docMissingPerm, () => noPermHarness.adapter);
    queryRequired<HTMLFormElement>(docMissingPerm, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(queryRequired<HTMLElement>(docMissingPerm, '#popup-status').textContent).toContain(
      'Host permission is missing',
    );

    const docFailCopy: Document = loadHtmlDocument('popup.html');
    const copyFailFetch = vi.fn<FetchFn>(async (url) => {
      if (url.endsWith('/jmap/session')) {
        return createJsonResponse(createStalwartSessionPayload());
      }
      return createJsonResponse({
        methodResponses: [
          ['x:MaskedEmail/set', { created: { m1: { email: SYNTHETIC_MASKED_EMAIL } } }, 'c1'],
        ],
      });
    });
    const copyFailHarness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      clipboardResult: false,
      fetchHttp: copyFailFetch,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(docFailCopy, () => copyFailHarness.adapter);
    queryRequired<HTMLFormElement>(docFailCopy, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(queryRequired<HTMLElement>(docFailCopy, '#session-copy-status').textContent).toBe(
      'Copy failed — use button below',
    );

    const doc: Document = loadHtmlDocument('popup.html');
    const fetchMock = vi
      .fn<FetchFn>()
      .mockResolvedValueOnce(createJsonResponse({ error: 'unauthorized' }, 401))
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()))
      .mockResolvedValueOnce(
        createJsonResponse({
          methodResponses: [
            [
              'error',
              { description: `Rejected for ${SYNTHETIC_API_KEY}`, type: 'forbidden' },
              'c1',
            ],
          ],
        }),
      )
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()))
      .mockResolvedValueOnce(
        createJsonResponse({
          methodResponses: [
            ['x:MaskedEmail/set', { created: { m1: { email: SYNTHETIC_MASKED_EMAIL } } }, 'c1'],
          ],
        }),
      );

    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    const prefixInput = queryRequired<HTMLInputElement>(doc, '#email-prefix');
    prefixInput.value = 'bad prefix!';
    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    expect(
      queryRequired<HTMLElement>(doc, '#popup-status').classList.contains('status-banner-error'),
    ).toBe(true);

    prefixInput.value = 'validprefix';
    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(
      queryRequired<HTMLElement>(doc, '#popup-status').classList.contains('status-banner-error'),
    ).toBe(true);

    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    const banner = queryRequired<HTMLElement>(doc, '#popup-status');
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).not.toContain(SYNTHETIC_API_KEY);
    expect(doc.body.textContent).not.toContain(SYNTHETIC_API_KEY);

    queryRequired<HTMLButtonElement>(doc, '#session-create-button').click();
    queryRequired<HTMLInputElement>(doc, '#description').value = '';
    const presetButtons = doc.querySelectorAll<HTMLButtonElement>('[data-exp-preset]');
    const strippedPreset = presetButtons.item(presetButtons.length - 1);
    strippedPreset.removeAttribute('data-exp-days');
    strippedPreset.removeAttribute('data-exp-hours');
    strippedPreset.removeAttribute('data-exp-minutes');
    strippedPreset.click();
    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Session write failed'),
    );
    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(queryRequired<HTMLElement>(doc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '.session-email-address').textContent).toBe(
      SYNTHETIC_MASKED_EMAIL,
    );
  });

  it('handles corrupted storage, session storage failures, openOptionsPage fallback, and getActiveTabContext failure', async () => {
    const corruptedDoc: Document = loadHtmlDocument('popup.html');
    const corruptedHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: 'corrupted-record',
      },
    });
    await bootstrapPopup(corruptedDoc, () => corruptedHarness.adapter);
    expect(queryRequired<HTMLElement>(corruptedDoc, '#unconfigured-panel').hidden).toBe(false);
    expect(
      queryRequired<HTMLElement>(corruptedDoc, '#popup-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);

    const badSessionDoc: Document = loadHtmlDocument('popup.html');
    const badSessionHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: 'corrupted-auth',
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    await bootstrapPopup(badSessionDoc, () => badSessionHarness.adapter);
    expect(queryRequired<HTMLElement>(badSessionDoc, '#unconfigured-panel').hidden).toBe(false);
    expect(
      queryRequired<HTMLElement>(badSessionDoc, '#popup-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);

    const openFailDoc: Document = loadHtmlDocument('popup.html');
    const openFailHarness = createFakeAdapter();
    vi.spyOn(openFailHarness.adapter, 'openOptionsPage').mockRejectedValueOnce(
      new Error('Options blocked'),
    );
    await bootstrapPopup(openFailDoc, () => openFailHarness.adapter);
    expect(queryRequired<HTMLElement>(openFailDoc, '#unconfigured-panel').hidden).toBe(false);

    const tabFailDoc: Document = loadHtmlDocument('popup.html');
    const tabFailHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });
    vi.spyOn(tabFailHarness.adapter, 'getActiveTabContext').mockRejectedValueOnce(
      new Error('Tab query failed'),
    );
    await bootstrapPopup(tabFailDoc, () => tabFailHarness.adapter);
    expect(queryRequired<HTMLElement>(tabFailDoc, '#session-panel').hidden).toBe(false);
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#email-prefix').value).toBe('');
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#description').value).toBe('');
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#for-domain').value).toBe('');

    const sessionReadFailDoc: Document = loadHtmlDocument('popup.html');
    const sessionReadFailHarness = createFakeAdapter({
      activeTabUrl: 'about:newtab',
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    const originalGet = sessionReadFailHarness.adapter.sessionStorage.get;
    vi.spyOn(sessionReadFailHarness.adapter.sessionStorage, 'get').mockImplementation(
      async (key: string) => {
        if (key === SESSION_EMAILS_STORAGE_KEY) {
          throw new Error('Session email read error');
        }
        return originalGet(key);
      },
    );
    await bootstrapPopup(sessionReadFailDoc, () => sessionReadFailHarness.adapter);
    expect(
      queryRequired<HTMLElement>(sessionReadFailDoc, '#popup-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);

    vi.spyOn(sessionReadFailHarness.adapter.sessionStorage, 'remove').mockRejectedValueOnce(
      new Error('Clear failed'),
    );
    queryRequired<HTMLButtonElement>(sessionReadFailDoc, '#clear-history-button').click();
    await flushPromises();
    expect(
      queryRequired<HTMLElement>(sessionReadFailDoc, '#popup-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);
  });

  it('supports default bootstrap arguments and module auto-bootstrap guard', async () => {
    const sourceDoc: Document = loadHtmlDocument('popup.html');
    const bodyNodes = Array.from(sourceDoc.body.childNodes).filter(
      (node) => node.nodeName.toLowerCase() !== 'script',
    );
    const openOptionsMock = vi.fn(async () => undefined);
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(noopClose);

    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: {
        i18n: { getMessage: vi.fn(() => '') },
        permissions: { contains: vi.fn(), remove: vi.fn(), request: vi.fn() },
        runtime: { openOptionsPage: openOptionsMock },
        storage: {
          local: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() },
          session: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() },
        },
        tabs: { query: vi.fn() },
      },
      writable: true,
    });
    document.body.setAttribute('data-popup-root', 'true');
    document.body.replaceChildren(...bodyNodes.map((node) => document.importNode(node, true)));

    await bootstrapPopup();
    expect(openOptionsMock).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);

    vi.resetModules();
    await import('../src/ui/popup.ts');
    await flushPromises();
    expect(openOptionsMock).toHaveBeenCalledTimes(2);

    vi.stubGlobal('document', undefined);
    vi.resetModules();
    await import('../src/ui/popup.ts');
  });
});
