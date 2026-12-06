import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREATED_BY_CLIENT } from '../src/core/jmap.ts';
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
  it('auto-opens Settings and closes popup when unconfigured', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter();

    await bootstrapPopup(doc, () => harness.adapter);

    expect(harness.getOpenOptionsCount()).toBe(1);
    expect(harness.getClosePopupCount()).toBe(1);
  });

  it('closes popup when clicking Settings button in configured state', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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

  it('hides Email Domain field when no additional domains are configured', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.net',
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    expect(queryRequired<HTMLElement>(doc, '#email-domain-field').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#address-preview').textContent).toBe(
      'shopexampleorg.<code16>@example.net',
    );
  });

  it('prefills form with Email Domain select, auto-clamps duration inputs, supports presets, and shows UTC offset expiration on result', async () => {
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
      activeTabUrl: 'https://www.shop.example.org/checkout?step=1',
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.net',
          apiKey: SYNTHETIC_API_KEY,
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
    const emailDomainField = queryRequired<HTMLElement>(doc, '#email-domain-field');
    const emailDomainSelect = queryRequired<HTMLSelectElement>(doc, '#email-domain');
    const clearPrefixButton = queryRequired<HTMLButtonElement>(doc, '#clear-prefix-button');
    const preview = queryRequired<HTMLElement>(doc, '#address-preview');
    const daysInput = queryRequired<HTMLInputElement>(doc, '#exp-days');
    const hoursInput = queryRequired<HTMLInputElement>(doc, '#exp-hours');
    const minutesInput = queryRequired<HTMLInputElement>(doc, '#exp-minutes');
    const resultExpiration = queryRequired<HTMLElement>(doc, '#result-expiration');
    const preset15m = queryRequired<HTMLButtonElement>(doc, '[data-exp-minutes="15"]');
    const presetNever = queryRequired<HTMLButtonElement>(
      doc,
      '[data-exp-days="0"][data-exp-hours="0"][data-exp-minutes="0"]',
    );

    expect(prefixInput.value).toBe('shopexampleorg');
    expect(descInput.value).toBe('shop.example.org');
    expect(forDomainInput.value).toBe('https://www.shop.example.org');
    expect(emailDomainField.hidden).toBe(false);
    expect(emailDomainSelect.value).toBe('alias.example.org');
    expect(preview.textContent).toBe('shopexampleorg.<code16>@alias.example.org');
    expect(clearPrefixButton.disabled).toBe(false);
    expect(presetNever.classList.contains('preset-btn-active')).toBe(true);

    emailDomainSelect.value = 'second.example.net';
    emailDomainSelect.dispatchEvent(new Event('change'));
    expect(preview.textContent).toBe('shopexampleorg.<code16>@second.example.net');

    clearPrefixButton.click();
    expect(prefixInput.value).toBe('');
    expect(clearPrefixButton.disabled).toBe(true);
    expect(preview.textContent).toBe('<random16>.<code16>@second.example.net');

    const minusKeyEvent = new KeyboardEvent('keydown', { cancelable: true, key: '-' });
    hoursInput.dispatchEvent(minusKeyEvent);
    expect(minusKeyEvent.defaultPrevented).toBe(true);

    hoursInput.value = '99';
    hoursInput.dispatchEvent(new Event('input'));
    expect(hoursInput.value).toBe('23');

    minutesInput.value = '75';
    minutesInput.dispatchEvent(new Event('input'));
    expect(minutesInput.value).toBe('59');

    daysInput.value = '9999';
    daysInput.dispatchEvent(new Event('input'));
    expect(daysInput.value).toBe('3650');

    daysInput.value = '';
    daysInput.dispatchEvent(new Event('blur'));
    expect(daysInput.value).toBe('0');

    preset15m.click();
    expect(daysInput.value).toBe('0');
    expect(hoursInput.value).toBe('0');
    expect(minutesInput.value).toBe('15');
    expect(preset15m.classList.contains('preset-btn-active')).toBe(true);
    expect(presetNever.classList.contains('preset-btn-active')).toBe(false);

    daysInput.value = '1';
    hoursInput.value = '2';
    minutesInput.value = '30';
    daysInput.dispatchEvent(new Event('input'));
    expect(preset15m.classList.contains('preset-btn-active')).toBe(false);
    expect(presetNever.classList.contains('preset-btn-active')).toBe(false);

    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    vi.useRealTimers();
    await flushPromises();

    expect(sentCreateEntry).toEqual({
      createdBy: CREATED_BY_CLIENT,
      description: 'shop.example.org',
      emailDomain: 'second.example.net',
      enable: true,
      expiresAt: '1970-01-02T02:30:00Z',
      forDomain: 'https://www.shop.example.org',
    });
    expect(resultExpiration.hidden).toBe(false);
    expect(resultExpiration.textContent).toMatch(
      /^Expires: \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC(?:[+-]\d{1,2}(?::\d{2})?)?\)$/u,
    );
  });

  it('prevents duplicate submissions while in flight, renders result via textContent, and copies to clipboard', async () => {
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
          ['x:MaskedEmail/set', { created: { m1: { email: SYNTHETIC_MASKED_EMAIL } } }, 'c1'],
        ],
      });
    });

    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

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
    expect(queryRequired<HTMLElement>(doc, '#result-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#result-expiration').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#generated-email').textContent).toBe(
      SYNTHETIC_MASKED_EMAIL,
    );
    expect(harness.clipboardCalls).toEqual([SYNTHETIC_MASKED_EMAIL]);

    queryRequired<HTMLButtonElement>(doc, '#copy-again-button').click();
    await flushPromises();
    expect(harness.clipboardCalls).toEqual([SYNTHETIC_MASKED_EMAIL, SYNTHETIC_MASKED_EMAIL]);

    queryRequired<HTMLButtonElement>(doc, '#create-another-button').click();
    expect(queryRequired<HTMLElement>(doc, '#form-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#result-panel').hidden).toBe(true);
  });

  it('shows permission error if host permission is missing, clipboard fallback, and never leaks API key', async () => {
    const docMissingPerm: Document = loadHtmlDocument('popup.html');
    const noPermHarness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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

    expect(queryRequired<HTMLElement>(docFailCopy, '#copy-status').textContent).toBe(
      'Copy failed — use button below',
    );

    const doc: Document = loadHtmlDocument('popup.html');
    const fetchMock = vi.fn<FetchFn>(async (url) => {
      if (url.endsWith('/jmap/session')) {
        return createJsonResponse(createStalwartSessionPayload());
      }
      return createJsonResponse({
        methodResponses: [
          ['error', { description: `Rejected for ${SYNTHETIC_API_KEY}`, type: 'forbidden' }, 'c1'],
        ],
      });
    });

    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: 'example.com',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);
    queryRequired<HTMLFormElement>(doc, '#create-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    const banner = queryRequired<HTMLElement>(doc, '#popup-status');
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).not.toContain(SYNTHETIC_API_KEY);
    expect(doc.body.textContent).not.toContain(SYNTHETIC_API_KEY);
  });

  it('handles corrupted storage, openOptionsPage failure fallback, and activeTabUrl rejection', async () => {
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

    const openFailDoc: Document = loadHtmlDocument('popup.html');
    const openFailHarness = createFakeAdapter();
    vi.spyOn(openFailHarness.adapter, 'openOptionsPage').mockRejectedValueOnce(
      new Error('Options blocked'),
    );
    await bootstrapPopup(openFailDoc, () => openFailHarness.adapter);
    expect(queryRequired<HTMLElement>(openFailDoc, '#unconfigured-panel').hidden).toBe(false);

    const tabFailDoc: Document = loadHtmlDocument('popup.html');
    const tabFailHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });
    vi.spyOn(tabFailHarness.adapter, 'getActiveTabUrl').mockRejectedValueOnce(
      new Error('Tab query failed'),
    );
    await bootstrapPopup(tabFailDoc, () => tabFailHarness.adapter);
    expect(queryRequired<HTMLElement>(tabFailDoc, '#form-panel').hidden).toBe(false);
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#email-prefix').value).toBe('');
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#description').value).toBe('');
    expect(queryRequired<HTMLInputElement>(tabFailDoc, '#for-domain').value).toBe('');
  });

  it('handles account default label without host, empty preview domain, live prefix errors, duration edge events, and empty copy guard', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          emailDomains: ['alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    const domainSelect = queryRequired<HTMLSelectElement>(doc, '#email-domain');
    expect(domainSelect.options.item(0)?.textContent).toBe('Account default');
    expect(queryRequired<HTMLElement>(doc, '#address-preview').textContent).toBe(
      'shopexampleorg.<code16>@account-default',
    );

    queryRequired<HTMLButtonElement>(doc, '#copy-again-button').click();
    await flushPromises();
    expect(harness.clipboardCalls).toEqual([]);

    const prefixInput = queryRequired<HTMLInputElement>(doc, '#email-prefix');
    prefixInput.value = 'bad prefix!';
    prefixInput.dispatchEvent(new Event('input'));
    expect(
      queryRequired<HTMLElement>(doc, '#prefix-feedback').classList.contains('field-hint-error'),
    ).toBe(true);

    const daysInput = queryRequired<HTMLInputElement>(doc, '#exp-days');
    const hoursInput = queryRequired<HTMLInputElement>(doc, '#exp-hours');
    const allowedKey = new KeyboardEvent('keydown', { cancelable: true, key: '5' });
    daysInput.dispatchEvent(allowedKey);
    expect(allowedKey.defaultPrevented).toBe(false);

    const selectSpy = vi.spyOn(daysInput, 'select');
    daysInput.dispatchEvent(new Event('focus'));
    expect(selectSpy).toHaveBeenCalledTimes(1);

    daysInput.value = '5';
    daysInput.dispatchEvent(new Event('blur'));
    expect(daysInput.value).toBe('5');

    hoursInput.value = '99';
    daysInput.dispatchEvent(new Event('input'));
    expect(doc.querySelectorAll('.preset-btn-active')).toHaveLength(0);

    const presetButtons = doc.querySelectorAll<HTMLButtonElement>('[data-exp-preset]');
    const strippedPreset = presetButtons.item(presetButtons.length - 1);
    strippedPreset.removeAttribute('data-exp-days');
    strippedPreset.removeAttribute('data-exp-hours');
    strippedPreset.removeAttribute('data-exp-minutes');
    strippedPreset.click();
    expect(daysInput.value).toBe('0');
    expect(hoursInput.value).toBe('0');
    expect(queryRequired<HTMLInputElement>(doc, '#exp-minutes').value).toBe('0');
  });

  it('rejects invalid create form fields, handles session discovery failure, and uses server expiresAt', async () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const fetchMock = vi
      .fn<FetchFn>()
      .mockResolvedValueOnce(createJsonResponse({ error: 'unauthorized' }, 401))
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()))
      .mockResolvedValueOnce(
        createJsonResponse({
          methodResponses: [
            [
              'x:MaskedEmail/set',
              {
                created: {
                  m1: {
                    email: SYNTHETIC_MASKED_EMAIL,
                    expiresAt: '1970-01-01T01:00:00Z',
                  },
                },
              },
              'c1',
            ],
          ],
        }),
      );
    const harness = createFakeAdapter({
      activeTabUrl: 'https://shop.example.org/login',
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          emailDomains: ['alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapPopup(doc, () => harness.adapter);

    const form = queryRequired<HTMLFormElement>(doc, '#create-form');
    const status = queryRequired<HTMLElement>(doc, '#popup-status');
    const prefixInput = queryRequired<HTMLInputElement>(doc, '#email-prefix');
    const descInput = queryRequired<HTMLInputElement>(doc, '#description');
    const forDomainInput = queryRequired<HTMLInputElement>(doc, '#for-domain');
    const emailDomainSelect = queryRequired<HTMLSelectElement>(doc, '#email-domain');
    const daysInput = queryRequired<HTMLInputElement>(doc, '#exp-days');
    const minutesInput = queryRequired<HTMLInputElement>(doc, '#exp-minutes');

    prefixInput.value = 'bad prefix!';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);

    prefixInput.value = 'validprefix';
    descInput.value = 'bad\u0007desc';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);

    descInput.value = 'shop.example.org';
    forDomainInput.value = 'ftp://shop.example.org';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);

    forDomainInput.value = 'https://shop.example.org';
    const badOption = doc.createElement('option');
    badOption.value = 'bad_domain';
    badOption.textContent = 'bad_domain';
    emailDomainSelect.appendChild(badOption);
    emailDomainSelect.value = 'bad_domain';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);

    emailDomainSelect.value = '';
    daysInput.value = '99999';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);

    daysInput.value = '0';
    minutesInput.value = '99';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    minutesInput.value = '0';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    descInput.value = '';
    forDomainInput.value = '';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(queryRequired<HTMLElement>(doc, '#result-panel').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#result-expiration').hidden).toBe(false);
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
        storage: { local: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() } },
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
