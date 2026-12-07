import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_AUTH_STORAGE_KEY, SESSION_EMAILS_STORAGE_KEY } from '../src/core/session.ts';
import { MAX_EMAIL_DOMAINS, SETTINGS_STORAGE_KEY } from '../src/core/storage.ts';
import type { FetchFn } from '../src/core/types.ts';
import { queryRequired } from '../src/ui/dom.ts';
import { bootstrapOptions } from '../src/ui/options.ts';
import {
  createFakeAdapter,
  createJsonResponse,
  createStalwartSessionPayload,
  loadHtmlDocument,
  SYNTHETIC_API_KEY,
  SYNTHETIC_MASKED_EMAIL,
  SYNTHETIC_SERVER_ORIGIN,
} from './helpers.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.body.removeAttribute('data-options-root');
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

describe('options page controller', () => {
  it('shows setup section when unconfigured and enables Verify & Save only with required inputs', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter();

    await bootstrapOptions(doc, () => harness.adapter);

    const setupSection = queryRequired<HTMLElement>(doc, '#setup-section');
    const configuredSection = queryRequired<HTMLElement>(doc, '#configured-section');
    const serverInput = queryRequired<HTMLInputElement>(doc, '#server-url');
    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    const saveButton = queryRequired<HTMLButtonElement>(doc, '#save-button');

    expect(setupSection.hidden).toBe(false);
    expect(configuredSection.hidden).toBe(true);
    expect(saveButton.disabled).toBe(true);

    serverInput.value = SYNTHETIC_SERVER_ORIGIN;
    serverInput.dispatchEvent(new Event('input'));
    expect(saveButton.disabled).toBe(true);

    apiKeyInput.value = SYNTHETIC_API_KEY;
    apiKeyInput.dispatchEvent(new Event('input'));
    expect(saveButton.disabled).toBe(false);
  });

  it('verifies connection before saving non-secret settings to local storage and API key to session storage', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse(createStalwartSessionPayload()),
    );
    const harness = createFakeAdapter({ fetchHttp: fetchMock });

    await bootstrapOptions(doc, () => harness.adapter);

    const setupSection = queryRequired<HTMLElement>(doc, '#setup-section');
    const configuredSection = queryRequired<HTMLElement>(doc, '#configured-section');
    const configuredServer = queryRequired<HTMLElement>(doc, '#configured-server');
    const serverInput = queryRequired<HTMLInputElement>(doc, '#server-url');
    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    const form = queryRequired<HTMLFormElement>(doc, '#options-form');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    serverInput.value = `${SYNTHETIC_SERVER_ORIGIN}/`;
    apiKeyInput.value = SYNTHETIC_API_KEY;

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();

    expect(harness.permissionRequests).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(harness.sessionStorageState.get(SESSION_AUTH_STORAGE_KEY)).toEqual({
      apiKey: SYNTHETIC_API_KEY,
    });
    expect(apiKeyInput.value).toBe('');
    expect(setupSection.hidden).toBe(true);
    expect(configuredSection.hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#unlock-section').hidden).toBe(true);
    expect(configuredServer.textContent).toBe(SYNTHETIC_SERVER_ORIGIN);
    expect(doc.body.textContent).not.toContain(SYNTHETIC_API_KEY);
    expect(status.classList.contains('status-banner-success')).toBe(true);
  });

  it('shows locked session view when configured without session key, supports unlock and End Session', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse(
        createStalwartSessionPayload({
          accounts: {
            d: {
              accountCapabilities: { 'urn:stalwart:jmap': {} },
              name: 'user@updated.example.org',
            },
          },
        }),
      ),
    );
    const harness = createFakeAdapter({
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [
            {
              createdAt: '1970-01-01T00:00:00Z',
              email: SYNTHETIC_MASKED_EMAIL,
              incognito: false,
            },
          ],
        },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          defaultEmailDomain: '',
          emailDomains: ['updated.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set(),
    });

    await bootstrapOptions(doc, () => harness.adapter);

    const unlockSection = queryRequired<HTMLElement>(doc, '#unlock-section');
    const unlockKeyInput = queryRequired<HTMLInputElement>(doc, '#unlock-api-key');
    const unlockButton = queryRequired<HTMLButtonElement>(doc, '#unlock-button');
    const testButton = queryRequired<HTMLButtonElement>(doc, '#test-button');
    const endSessionButton = queryRequired<HTMLButtonElement>(doc, '#end-session-button');
    const badge = queryRequired<HTMLElement>(doc, '#session-status-badge');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    expect(queryRequired<HTMLElement>(doc, '#configured-section').hidden).toBe(false);
    expect(unlockSection.hidden).toBe(false);
    expect(testButton.hidden).toBe(true);
    expect(endSessionButton.hidden).toBe(true);
    expect(unlockButton.disabled).toBe(true);
    expect(badge.textContent).toBe('Session locked');

    unlockKeyInput.value = 'bad key';
    unlockKeyInput.dispatchEvent(new Event('input'));
    expect(unlockButton.disabled).toBe(false);
    queryRequired<HTMLFormElement>(doc, '#unlock-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);

    unlockKeyInput.value = SYNTHETIC_API_KEY;
    queryRequired<HTMLFormElement>(doc, '#unlock-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    expect(harness.permissionRequests).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(harness.sessionStorageState.get(SESSION_AUTH_STORAGE_KEY)).toEqual({
      apiKey: SYNTHETIC_API_KEY,
    });
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'updated.example.org',
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(unlockKeyInput.value).toBe('');
    expect(unlockSection.hidden).toBe(true);
    expect(testButton.hidden).toBe(false);
    expect(endSessionButton.hidden).toBe(false);
    expect(badge.textContent).toBe('Active (session)');
    expect(status.classList.contains('status-banner-success')).toBe(true);

    endSessionButton.click();
    await flushPromises();
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
    expect(harness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);
    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(true);
    expect(unlockSection.hidden).toBe(false);
    expect(badge.textContent).toBe('Session locked');
    expect(status.classList.contains('status-banner-info')).toBe(true);
  });

  it('handles unlock errors (permission denied, JMAP error, account/session storage failure) and end session failure', async () => {
    const deniedDoc: Document = loadHtmlDocument('options.html');
    const deniedHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionGranted: false,
      permissionsGrantedSet: new Set(),
    });
    await bootstrapOptions(deniedDoc, () => deniedHarness.adapter);
    queryRequired<HTMLInputElement>(deniedDoc, '#unlock-api-key').value = SYNTHETIC_API_KEY;
    queryRequired<HTMLFormElement>(deniedDoc, '#unlock-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(queryRequired<HTMLElement>(deniedDoc, '#options-status').textContent).toContain(
      'Host permission was denied',
    );

    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi
      .fn<FetchFn>()
      .mockResolvedValueOnce(createJsonResponse({ error: 'unauthorized' }, 401))
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()))
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()))
      .mockResolvedValueOnce(createJsonResponse(createStalwartSessionPayload()));
    const harness = createFakeAdapter({
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });
    await bootstrapOptions(doc, () => harness.adapter);

    const unlockInput = queryRequired<HTMLInputElement>(doc, '#unlock-api-key');
    const unlockForm = queryRequired<HTMLFormElement>(doc, '#unlock-form');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    unlockInput.value = SYNTHETIC_API_KEY;
    unlockForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    vi.spyOn(harness.adapter.storage, 'set').mockRejectedValueOnce(new Error('Disk error'));
    unlockForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Session error'),
    );
    unlockForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);

    unlockInput.value = SYNTHETIC_API_KEY;
    unlockForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-success')).toBe(true);

    vi.spyOn(harness.adapter.sessionStorage, 'remove').mockRejectedValueOnce(
      new Error('Session remove failed'),
    );
    queryRequired<HTMLButtonElement>(doc, '#end-session-button').click();
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
  });

  it('revokes unverified origin and stays in setup view when Verify & Save fails', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse({ error: 'unauthorized' }, 401),
    );
    const harness = createFakeAdapter({ fetchHttp: fetchMock });

    await bootstrapOptions(doc, () => harness.adapter);

    queryRequired<HTMLInputElement>(doc, '#server-url').value = SYNTHETIC_SERVER_ORIGIN;
    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    apiKeyInput.value = SYNTHETIC_API_KEY;

    queryRequired<HTMLFormElement>(doc, '#options-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    expect(harness.permissionRequests).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#setup-section').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#configured-section').hidden).toBe(true);
    expect(apiKeyInput.value).toBe(SYNTHETIC_API_KEY);
    const status = queryRequired<HTMLElement>(doc, '#options-status');
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(status.textContent).not.toContain(SYNTHETIC_API_KEY);
  });

  it('renders configured view, manages Email Domains list (add, default, remove), and rejects invalid/duplicate domains', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapOptions(doc, () => harness.adapter);

    expect(queryRequired<HTMLElement>(doc, '#setup-section').hidden).toBe(true);
    expect(queryRequired<HTMLElement>(doc, '#configured-section').hidden).toBe(false);
    expect(queryRequired<HTMLElement>(doc, '#configured-server').textContent).toBe(
      SYNTHETIC_SERVER_ORIGIN,
    );
    expect(doc.body.textContent).not.toContain(SYNTHETIC_API_KEY);

    const addDomainForm = queryRequired<HTMLFormElement>(doc, '#add-domain-form');
    const newDomainInput = queryRequired<HTMLInputElement>(doc, '#new-domain-input');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    newDomainInput.value = 'invalid_domain';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    newDomainInput.value = 'EXAMPLE.COM';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(status.textContent).toContain('already in the list');

    newDomainInput.value = 'ALIAS.EXAMPLE.ORG';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(newDomainInput.value).toBe('');
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: '',
      emailDomains: ['alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    newDomainInput.value = 'alias.example.org';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(status.textContent).toContain('already in the list');

    const aliasRadio = queryRequired<HTMLInputElement>(
      doc,
      'input[name="default-email-domain"][value="alias.example.org"]',
    );
    aliasRadio.checked = true;
    aliasRadio.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    queryRequired<HTMLButtonElement>(doc, '.domain-remove-btn').click();
    await flushPromises();
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
  });

  it('blocks persistence and shows error when runtime permission is denied', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter({ permissionGranted: false });

    await bootstrapOptions(doc, () => harness.adapter);

    queryRequired<HTMLInputElement>(doc, '#server-url').value = SYNTHETIC_SERVER_ORIGIN;
    queryRequired<HTMLInputElement>(doc, '#api-key').value = SYNTHETIC_API_KEY;
    queryRequired<HTMLFormElement>(doc, '#options-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(false);
    const status = queryRequired<HTMLElement>(doc, '#options-status');
    expect(status.hidden).toBe(false);
    expect(status.classList.contains('status-banner-error')).toBe(true);
  });

  it('runs Test Connection and Reset All Settings returning to setup view', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse(createStalwartSessionPayload()),
    );
    const harness = createFakeAdapter({
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          defaultEmailDomain: '',
          emailDomains: ['alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapOptions(doc, () => harness.adapter);

    const setupSection = queryRequired<HTMLElement>(doc, '#setup-section');
    const configuredSection = queryRequired<HTMLElement>(doc, '#configured-section');
    const testButton = queryRequired<HTMLButtonElement>(doc, '#test-button');
    const resetButton = queryRequired<HTMLButtonElement>(doc, '#reset-button');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    testButton.click();
    await flushPromises();
    expect(status.classList.contains('status-banner-success')).toBe(true);

    resetButton.click();
    await flushPromises();
    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(setupSection.hidden).toBe(false);
    expect(configuredSection.hidden).toBe(true);
    expect(queryRequired<HTMLInputElement>(doc, '#server-url').value).toBe('');
  });

  it('clears both key inputs on pagehide and rolls back local storage/permission if persistence fails', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse(createStalwartSessionPayload()),
    );
    const harness = createFakeAdapter({ fetchHttp: fetchMock });
    vi.spyOn(harness.adapter.storage, 'set').mockRejectedValueOnce(new Error('Disk full'));

    await bootstrapOptions(doc, () => harness.adapter);

    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    const unlockKeyInput = queryRequired<HTMLInputElement>(doc, '#unlock-api-key');
    queryRequired<HTMLInputElement>(doc, '#server-url').value = SYNTHETIC_SERVER_ORIGIN;
    apiKeyInput.value = SYNTHETIC_API_KEY;
    queryRequired<HTMLFormElement>(doc, '#options-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();

    expect(harness.permissionRequests).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(
      queryRequired<HTMLElement>(doc, '#options-status').classList.contains('status-banner-error'),
    ).toBe(true);

    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Session write failed'),
    );
    vi.spyOn(harness.adapter.storage, 'remove').mockRejectedValueOnce(
      new Error('Rollback remove failed'),
    );
    vi.spyOn(harness.adapter.permissions, 'removeOrigin').mockRejectedValueOnce(
      new Error('Rollback revoke failed'),
    );
    queryRequired<HTMLFormElement>(doc, '#options-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(
      queryRequired<HTMLElement>(doc, '#options-status').classList.contains('status-banner-error'),
    ).toBe(true);

    unlockKeyInput.value = SYNTHETIC_API_KEY;
    doc.defaultView?.dispatchEvent(new Event('pagehide'));
    expect(apiKeyInput.value).toBe('');
    expect(unlockKeyInput.value).toBe('');
  });

  it('shows load error on corrupted local or session storage, enforces validation, and ignores unconfigured controls', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: 'corrupted-record',
      },
    });

    await bootstrapOptions(doc, () => harness.adapter);

    const status = queryRequired<HTMLElement>(doc, '#options-status');
    expect(status.classList.contains('status-banner-error')).toBe(true);

    queryRequired<HTMLFormElement>(doc, '#add-domain-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    queryRequired<HTMLFormElement>(doc, '#unlock-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    queryRequired<HTMLButtonElement>(doc, '#test-button').dispatchEvent(new Event('click'));
    queryRequired<HTMLButtonElement>(doc, '#end-session-button').dispatchEvent(new Event('click'));
    queryRequired<HTMLButtonElement>(doc, '#reset-button').dispatchEvent(new Event('click'));
    await flushPromises();
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toBe('corrupted-record');

    queryRequired<HTMLInputElement>(doc, '#server-url').value = 'http://mail.example.com';
    queryRequired<HTMLInputElement>(doc, '#api-key').value = SYNTHETIC_API_KEY;
    queryRequired<HTMLFormElement>(doc, '#options-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    const badSessionDoc: Document = loadHtmlDocument('options.html');
    const badSessionHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: 'corrupted-session',
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    await bootstrapOptions(badSessionDoc, () => badSessionHarness.adapter);
    expect(
      queryRequired<HTMLElement>(badSessionDoc, '#options-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);
    expect(queryRequired<HTMLElement>(badSessionDoc, '#unlock-section').hidden).toBe(false);
  });

  it('handles missing accountDomain, non-default domain removal, limits, storage errors, and detached row events', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: 'first.example.org',
          emailDomains: ['first.example.org', 'second.example.net'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapOptions(doc, () => harness.adapter);

    const defaultRowText = queryRequired<HTMLElement>(doc, '#domain-list .domain-name').textContent;
    expect(defaultRowText).toBe('Account default');

    const addDomainForm = queryRequired<HTMLFormElement>(doc, '#add-domain-form');
    const newDomainInput = queryRequired<HTMLInputElement>(doc, '#new-domain-input');
    const status = queryRequired<HTMLElement>(doc, '#options-status');

    newDomainInput.value = '   ';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    const removeButtons = doc.querySelectorAll<HTMLButtonElement>('.domain-remove-btn');
    const secondRemoveButton = removeButtons.item(1);
    secondRemoveButton.click();
    await flushPromises();
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      defaultEmailDomain: 'first.example.org',
      emailDomains: ['first.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    vi.spyOn(harness.adapter.storage, 'set').mockRejectedValueOnce(new Error('Disk full'));
    newDomainInput.value = 'third.example.org';
    addDomainForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(newDomainInput.value).toBe('third.example.org');

    const firstRadio = queryRequired<HTMLInputElement>(
      doc,
      'input[name="default-email-domain"][value="first.example.org"]',
    );
    const firstRemove = queryRequired<HTMLButtonElement>(doc, '.domain-remove-btn');

    queryRequired<HTMLButtonElement>(doc, '#reset-button').click();
    await flushPromises();

    const setSpy = vi.spyOn(harness.adapter.storage, 'set');
    setSpy.mockClear();
    firstRadio.dispatchEvent(new Event('change'));
    firstRemove.dispatchEvent(new Event('click'));
    await flushPromises();
    expect(setSpy).not.toHaveBeenCalled();

    const maxDoc: Document = loadHtmlDocument('options.html');
    const maxDomains = Array.from(
      { length: MAX_EMAIL_DOMAINS },
      (_, index) => `d${String(index)}.example.com`,
    );
    const maxHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: maxDomains,
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapOptions(maxDoc, () => maxHarness.adapter);
    queryRequired<HTMLInputElement>(maxDoc, '#new-domain-input').value = 'd50.example.com';
    queryRequired<HTMLFormElement>(maxDoc, '#add-domain-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flushPromises();
    expect(queryRequired<HTMLElement>(maxDoc, '#options-status').textContent).toContain('50');
  });

  it('guards in-flight save and test operations against concurrent actions', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    let resolveFetch: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn<FetchFn>(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const harness = createFakeAdapter({ fetchHttp: fetchMock });

    await bootstrapOptions(doc, () => harness.adapter);

    const serverInput = queryRequired<HTMLInputElement>(doc, '#server-url');
    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    const optionsForm = queryRequired<HTMLFormElement>(doc, '#options-form');
    serverInput.value = SYNTHETIC_SERVER_ORIGIN;
    apiKeyInput.value = SYNTHETIC_API_KEY;

    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();

    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    serverInput.dispatchEvent(new Event('input'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch?.(
      createJsonResponse({
        apiUrl: `${SYNTHETIC_SERVER_ORIGIN}/jmap/`,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
          'urn:stalwart:jmap': {},
        },
      }),
    );
    await flushPromises();

    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(harness.sessionStorageState.get(SESSION_AUTH_STORAGE_KEY)).toEqual({
      apiKey: SYNTHETIC_API_KEY,
    });

    const testButton = queryRequired<HTMLButtonElement>(doc, '#test-button');
    testButton.click();
    await flushPromises();

    testButton.dispatchEvent(new Event('click'));
    queryRequired<HTMLButtonElement>(doc, '#end-session-button').dispatchEvent(new Event('click'));
    queryRequired<HTMLButtonElement>(doc, '#reset-button').dispatchEvent(new Event('click'));
    queryRequired<HTMLFormElement>(doc, '#add-domain-form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    queryRequired<HTMLInputElement>(
      doc,
      'input[name="default-email-domain"][value=""]',
    ).dispatchEvent(new Event('change'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolveFetch?.(
      createJsonResponse({
        apiUrl: `${SYNTHETIC_SERVER_ORIGIN}/jmap/`,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
          'urn:stalwart:jmap': {},
        },
      }),
    );
    await flushPromises();
  });

  it('handles test connection failures and reset failure edge cases', async () => {
    const noPermDoc: Document = loadHtmlDocument('options.html');
    const noPermHarness = createFakeAdapter({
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
      permissionsGrantedSet: new Set(),
    });
    await bootstrapOptions(noPermDoc, () => noPermHarness.adapter);
    queryRequired<HTMLButtonElement>(noPermDoc, '#test-button').click();
    await flushPromises();
    expect(
      queryRequired<HTMLElement>(noPermDoc, '#options-status').classList.contains(
        'status-banner-error',
      ),
    ).toBe(true);

    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi
      .fn<FetchFn>()
      .mockResolvedValueOnce(createJsonResponse({ error: 'denied' }, 401))
      .mockResolvedValueOnce(createJsonResponse({ error: 'denied' }, 401))
      .mockResolvedValueOnce(createJsonResponse({ error: 'denied' }, 401))
      .mockResolvedValueOnce(
        createJsonResponse(
          createStalwartSessionPayload({
            accounts: {
              d: {
                accountCapabilities: { 'urn:stalwart:jmap': {} },
                name: 'user@alias.example.org',
              },
            },
            apiUrl: 'https://other.example.org/jmap/',
          }),
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          createStalwartSessionPayload({
            accounts: {
              d: {
                accountCapabilities: { 'urn:stalwart:jmap': {} },
                name: 'user@alias.example.org',
              },
            },
            apiUrl: 'https://other.example.org/jmap/',
          }),
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          apiUrl: 'https://third.example.org/jmap/',
          capabilities: {
            'urn:ietf:params:jmap:core': {},
            'urn:stalwart:jmap': {},
          },
        }),
      );
    const harness = createFakeAdapter({
      fetchHttp: fetchMock,
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          defaultEmailDomain: 'alias.example.org',
          emailDomains: ['alias.example.org', 'keep.example.net'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    await bootstrapOptions(doc, () => harness.adapter);

    const status = queryRequired<HTMLElement>(doc, '#options-status');
    queryRequired<HTMLButtonElement>(doc, '#test-button').click();
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    vi.spyOn(harness.adapter.storage, 'remove').mockRejectedValueOnce(new Error('Remove failed'));
    queryRequired<HTMLButtonElement>(doc, '#reset-button').click();
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    harness.permissionRevocations.length = 0;

    const serverInput = queryRequired<HTMLInputElement>(doc, '#server-url');
    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
    const optionsForm = queryRequired<HTMLFormElement>(doc, '#options-form');

    serverInput.value = SYNTHETIC_SERVER_ORIGIN;
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(harness.permissionRevocations).toEqual([]);

    vi.spyOn(harness.adapter.permissions, 'removeOrigin').mockRejectedValueOnce(
      new Error('Revoke failed'),
    );
    serverInput.value = 'https://other.example.org';
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);

    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Session write failed'),
    );
    serverInput.value = 'https://other.example.org';
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-error')).toBe(true);
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'alias.example.org',
      defaultEmailDomain: '',
      emailDomains: ['keep.example.net'],
      serverOrigin: 'https://other.example.org',
    });

    serverInput.value = 'https://other.example.org';
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-success')).toBe(true);

    serverInput.value = 'https://third.example.org';
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-success')).toBe(true);
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      defaultEmailDomain: '',
      emailDomains: ['keep.example.net'],
      serverOrigin: 'https://third.example.org',
    });
  });

  it('supports detached documents, default bootstrap arguments, and auto-bootstrap guard', async () => {
    const sourceDoc: Document = loadHtmlDocument('options.html');
    const bodyNodes = Array.from(sourceDoc.body.childNodes).filter(
      (node) => node.nodeName.toLowerCase() !== 'script',
    );
    const detachedDoc: Document = document.implementation.createHTMLDocument('');
    detachedDoc.body.replaceChildren(
      ...bodyNodes.map((node) => detachedDoc.importNode(node, true)),
    );
    const harness = createFakeAdapter();
    await bootstrapOptions(detachedDoc, () => harness.adapter);
    expect(queryRequired<HTMLElement>(detachedDoc, '#setup-section').hidden).toBe(false);

    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: {
        i18n: { getMessage: vi.fn(() => '') },
        permissions: { contains: vi.fn(), remove: vi.fn(), request: vi.fn() },
        runtime: { openOptionsPage: vi.fn() },
        storage: {
          local: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() },
          session: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() },
        },
        tabs: { query: vi.fn() },
      },
      writable: true,
    });
    document.body.setAttribute('data-options-root', 'true');
    document.body.replaceChildren(...bodyNodes.map((node) => document.importNode(node, true)));

    await bootstrapOptions();
    expect(queryRequired<HTMLElement>(document, '#setup-section').hidden).toBe(false);

    vi.resetModules();
    await import('../src/ui/options.ts');
    await flushPromises();

    vi.stubGlobal('document', undefined);
    vi.resetModules();
    await import('../src/ui/options.ts');
  });
});
