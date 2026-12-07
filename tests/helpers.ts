import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BrowserAdapter } from '../src/adapter/firefox.ts';
import type { ActiveTabContext, FetchFn, StoragePort } from '../src/core/types.ts';

export const SYNTHETIC_API_KEY: string = 'API_test_key_0123456789abcdef';
export const SYNTHETIC_SERVER_ORIGIN: string = 'https://mail.example.com';
export const SYNTHETIC_API_URL: string = 'https://mail.example.com/jmap/';
export const SYNTHETIC_MASKED_EMAIL: string = 'shopexampleorg.randcode123456@example.com';

export interface FakeAdapterOptions {
  readonly activeTabIncognito?: boolean;
  readonly activeTabUrl?: string | undefined;
  readonly clipboardResult?: boolean;
  readonly fetchHttp?: FetchFn;
  readonly initialSessionStorage?: Record<string, unknown>;
  readonly initialStorage?: Record<string, unknown>;
  readonly permissionGranted?: boolean;
  readonly permissionsGrantedSet?: Set<string>;
}

export interface FakeAdapterHarness {
  readonly adapter: BrowserAdapter;
  readonly clipboardCalls: string[];
  readonly permissionRequests: string[];
  readonly permissionRevocations: string[];
  readonly sessionStorageState: Map<string, unknown>;
  readonly storageState: Map<string, unknown>;
  getClosePopupCount: () => number;
  getOpenOptionsCount: () => number;
}

function defaultNoopFetch(): Promise<Response> {
  return Promise.reject(new Error('Unexpected fetch call in test'));
}

function createMapStoragePort(state: Map<string, unknown>): StoragePort {
  async function getStorage(key: string): Promise<unknown> {
    return state.get(key);
  }

  async function setStorage(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) {
      state.set(k, v);
    }
  }

  async function removeStorage(key: string): Promise<void> {
    state.delete(key);
  }

  return {
    get: getStorage,
    remove: removeStorage,
    set: setStorage,
  };
}

export function createFakeAdapter(options: FakeAdapterOptions = {}): FakeAdapterHarness {
  const storageState: Map<string, unknown> = new Map<string, unknown>(
    Object.entries(options.initialStorage ?? {}),
  );
  const sessionStorageState: Map<string, unknown> = new Map<string, unknown>(
    Object.entries(options.initialSessionStorage ?? {}),
  );
  const grantedOrigins: Set<string> = new Set<string>(options.permissionsGrantedSet ?? []);
  const permissionRequests: string[] = [];
  const permissionRevocations: string[] = [];
  const clipboardCalls: string[] = [];
  let closePopupCalls: number = 0;
  let openOptionsCalls: number = 0;

  async function containsOrigin(origin: string): Promise<boolean> {
    return grantedOrigins.has(origin);
  }

  async function requestOrigin(origin: string): Promise<boolean> {
    permissionRequests.push(origin);
    const allowed: boolean = options.permissionGranted ?? true;
    if (allowed) {
      grantedOrigins.add(origin);
    }
    return allowed;
  }

  async function removeOrigin(origin: string): Promise<boolean> {
    permissionRevocations.push(origin);
    return grantedOrigins.delete(origin);
  }

  async function getActiveTabContext(): Promise<ActiveTabContext> {
    const incognito: boolean = options.activeTabIncognito === true;
    if (typeof options.activeTabUrl === 'string') {
      return { incognito, url: options.activeTabUrl };
    }
    return { incognito };
  }

  async function openOptionsPage(): Promise<void> {
    openOptionsCalls += 1;
  }

  function closePopup(): void {
    closePopupCalls += 1;
  }

  async function copyToClipboard(text: string): Promise<boolean> {
    clipboardCalls.push(text);
    return options.clipboardResult ?? true;
  }

  function translate(key: string, substitutions?: string | readonly string[]): string {
    if (key === 'errJmapMethodFailed' && typeof substitutions === 'string') {
      return `Server rejected masked email creation: ${substitutions}`;
    }
    return '';
  }

  return {
    adapter: {
      closePopup,
      copyToClipboard,
      fetchHttp: options.fetchHttp ?? defaultNoopFetch,
      getActiveTabContext,
      openOptionsPage,
      permissions: {
        containsOrigin,
        removeOrigin,
        requestOrigin,
      },
      sessionStorage: createMapStoragePort(sessionStorageState),
      storage: createMapStoragePort(storageState),
      translate,
    },
    clipboardCalls,
    getClosePopupCount: () => closePopupCalls,
    getOpenOptionsCount: () => openOptionsCalls,
    permissionRequests,
    permissionRevocations,
    sessionStorageState,
    storageState,
  };
}

export function createJsonResponse(
  body: unknown,
  status: number = 200,
  contentType: string = 'application/json',
): Response {
  const payloadText: string = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(payloadText, {
    headers: {
      'content-type': contentType,
    },
    status,
  });
}

export function createStalwartSessionPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    accounts: {
      d: {
        accountCapabilities: {
          'urn:stalwart:jmap': {},
        },
        isPersonal: true,
        isReadOnly: false,
        name: 'user@example.com',
      },
    },
    apiUrl: SYNTHETIC_API_URL,
    capabilities: {
      'urn:ietf:params:jmap:core': {},
    },
    primaryAccounts: {
      'urn:stalwart:jmap': 'd',
    },
    username: 'user@example.com',
    ...overrides,
  };
}

export function loadHtmlDocument(relativePath: string): Document {
  const fullPath: string = resolve(process.cwd(), relativePath);
  const markup: string = readFileSync(fullPath, 'utf8').replaceAll(/<link\b[^>]*>/gu, '');
  return new DOMParser().parseFromString(markup, 'text/html');
}
