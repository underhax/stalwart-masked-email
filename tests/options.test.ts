import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('verifies connection before saving and switches from setup view to configured summary view', async () => {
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
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(apiKeyInput.value).toBe('');
    expect(setupSection.hidden).toBe(true);
    expect(configuredSection.hidden).toBe(false);
    expect(configuredServer.textContent).toBe(SYNTHETIC_SERVER_ORIGIN);
    expect(doc.body.textContent).not.toContain(SYNTHETIC_API_KEY);
    expect(status.classList.contains('status-banner-success')).toBe(true);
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
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          apiKey: SYNTHETIC_API_KEY,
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
      apiKey: SYNTHETIC_API_KEY,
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
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    queryRequired<HTMLButtonElement>(doc, '.domain-remove-btn').click();
    await flushPromises();
    expect(harness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      accountDomain: 'example.com',
      apiKey: SYNTHETIC_API_KEY,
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
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          apiKey: SYNTHETIC_API_KEY,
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
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
    expect(setupSection.hidden).toBe(false);
    expect(configuredSection.hidden).toBe(true);
    expect(queryRequired<HTMLInputElement>(doc, '#server-url').value).toBe('');
  });

  it('clears API key input on pagehide and revokes permission if storage persistence fails', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const fetchMock = vi.fn<FetchFn>(async () =>
      createJsonResponse(createStalwartSessionPayload()),
    );
    const harness = createFakeAdapter({ fetchHttp: fetchMock });
    vi.spyOn(harness.adapter.storage, 'set').mockRejectedValueOnce(new Error('Disk full'));

    await bootstrapOptions(doc, () => harness.adapter);

    const apiKeyInput = queryRequired<HTMLInputElement>(doc, '#api-key');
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

    doc.defaultView?.dispatchEvent(new Event('pagehide'));
    expect(apiKeyInput.value).toBe('');
  });

  it('shows load error on corrupted storage, enforces validation, and ignores unconfigured controls', async () => {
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
    queryRequired<HTMLButtonElement>(doc, '#test-button').dispatchEvent(new Event('click'));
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
  });

  it('handles missing accountDomain, non-default domain removal, limits, storage errors, and detached row events', async () => {
    const doc: Document = loadHtmlDocument('options.html');
    const harness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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
      apiKey: SYNTHETIC_API_KEY,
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
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    const testButton = queryRequired<HTMLButtonElement>(doc, '#test-button');
    testButton.click();
    await flushPromises();

    testButton.dispatchEvent(new Event('click'));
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

  it('handles test connection failures, reset failure, and same/cross-origin re-save edge cases', async () => {
    const noPermDoc: Document = loadHtmlDocument('options.html');
    const noPermHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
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
          createStalwartSessionPayload({ apiUrl: 'https://other.example.org/jmap/' }),
        ),
      );
    const harness = createFakeAdapter({
      fetchHttp: fetchMock,
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          emailDomains: [],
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

    serverInput.value = 'https://other.example.org';
    apiKeyInput.value = SYNTHETIC_API_KEY;
    optionsForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(status.classList.contains('status-banner-success')).toBe(true);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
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
        storage: { local: { get: vi.fn(async () => ({})), remove: vi.fn(), set: vi.fn() } },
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
