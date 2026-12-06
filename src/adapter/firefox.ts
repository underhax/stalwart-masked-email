import type { FetchFn, PermissionsPort, StoragePort, TranslateFn } from '../core/types.ts';

export interface BrowserAdapter {
  readonly closePopup: () => void;
  readonly copyToClipboard: (text: string) => Promise<boolean>;
  readonly fetchHttp: FetchFn;
  readonly getActiveTabUrl: () => Promise<string | undefined>;
  readonly openOptionsPage: () => Promise<void>;
  readonly permissions: PermissionsPort;
  readonly storage: StoragePort;
  readonly translate: TranslateFn;
}

interface WebExtensionTab {
  readonly url?: string;
}

interface WebExtensionBrowser {
  readonly i18n?: {
    readonly getMessage: (
      messageName: string,
      substitutions?: string | readonly string[],
    ) => string;
  };
  readonly permissions: {
    readonly contains: (permissions: { readonly origins: readonly string[] }) => Promise<boolean>;
    readonly remove: (permissions: { readonly origins: readonly string[] }) => Promise<boolean>;
    readonly request: (permissions: { readonly origins: readonly string[] }) => Promise<boolean>;
  };
  readonly runtime: {
    readonly openOptionsPage: () => Promise<void>;
  };
  readonly storage: {
    readonly local: {
      readonly get: (key: string) => Promise<Record<string, unknown>>;
      readonly remove: (key: string) => Promise<void>;
      readonly set: (items: Record<string, unknown>) => Promise<void>;
    };
  };
  readonly tabs: {
    readonly query: (queryInfo: {
      readonly active: boolean;
      readonly currentWindow: boolean;
    }) => Promise<readonly WebExtensionTab[]>;
  };
}

interface GlobalWithBrowser {
  readonly browser?: unknown;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasOwnBrowser(value: object): value is GlobalWithBrowser {
  return Object.hasOwn(value, 'browser');
}

function resolveFirefoxBrowser(): WebExtensionBrowser {
  const globalObject: object = globalThis;
  if (!hasOwnBrowser(globalObject)) {
    throw new Error('Firefox WebExtension browser API is unavailable.');
  }
  const browserObj: unknown = globalObject.browser;
  if (!isObjectRecord(browserObj)) {
    throw new Error('Firefox WebExtension browser API is invalid.');
  }
  return browserObj as unknown as WebExtensionBrowser;
}

function defaultFetch(input: string, init: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init);
}

function closePopupWindow(): void {
  if (typeof window !== 'undefined') {
    window.close();
  }
}

/**
 * Wraps Firefox WebExtension and Web APIs behind typed ports so core logic stays platform-agnostic.
 */
export function createFirefoxAdapter(): BrowserAdapter {
  const browserApi: WebExtensionBrowser = resolveFirefoxBrowser();

  async function getStorageRecord(key: string): Promise<unknown> {
    const result: Record<string, unknown> = await browserApi.storage.local.get(key);
    if (!Object.hasOwn(result, key)) {
      return undefined;
    }
    return result[key];
  }

  async function setStorageRecord(items: Record<string, unknown>): Promise<void> {
    await browserApi.storage.local.set(items);
  }

  async function removeStorageRecord(key: string): Promise<void> {
    await browserApi.storage.local.remove(key);
  }

  async function containsOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.contains({ origins: [`${origin}/*`] });
  }

  async function requestOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.request({ origins: [`${origin}/*`] });
  }

  async function removeOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.remove({ origins: [`${origin}/*`] });
  }

  async function getActiveTabUrl(): Promise<string | undefined> {
    const tabs: readonly WebExtensionTab[] = await browserApi.tabs.query({
      active: true,
      currentWindow: true,
    });
    const activeTab: WebExtensionTab | undefined = tabs[0];
    return typeof activeTab?.url === 'string' ? activeTab.url : undefined;
  }

  async function openOptionsPage(): Promise<void> {
    await browserApi.runtime.openOptionsPage();
  }

  async function copyToClipboard(text: string): Promise<boolean> {
    if (typeof navigator === 'undefined' || navigator.clipboard === undefined) {
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function translate(key: string, substitutions?: string | readonly string[]): string {
    if (browserApi.i18n === undefined) {
      return '';
    }
    if (substitutions === undefined) {
      return browserApi.i18n.getMessage(key);
    }
    return browserApi.i18n.getMessage(key, substitutions);
  }

  return {
    closePopup: closePopupWindow,
    copyToClipboard,
    fetchHttp: defaultFetch,
    getActiveTabUrl,
    openOptionsPage,
    permissions: {
      containsOrigin,
      removeOrigin,
      requestOrigin,
    },
    storage: {
      get: getStorageRecord,
      remove: removeStorageRecord,
      set: setStorageRecord,
    },
    translate,
  };
}
