import type {
  ActiveTabContext,
  FetchFn,
  PermissionsPort,
  StoragePort,
  TranslateFn,
} from '../core/types.ts';

export interface BrowserAdapter {
  readonly closePopup: () => void;
  readonly copyToClipboard: (text: string) => Promise<boolean>;
  readonly fetchHttp: FetchFn;
  readonly getActiveTabContext: () => Promise<ActiveTabContext>;
  readonly openOptionsPage: () => Promise<void>;
  readonly permissions: PermissionsPort;
  readonly sessionStorage: StoragePort;
  readonly storage: StoragePort;
  readonly translate: TranslateFn;
}

interface WebExtensionTab {
  readonly incognito?: boolean;
  readonly url?: string;
}

interface WebExtensionStorageArea {
  readonly get: (key: string) => Promise<Record<string, unknown>>;
  readonly remove: (key: string) => Promise<void>;
  readonly set: (items: Record<string, unknown>) => Promise<void>;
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
    readonly local: WebExtensionStorageArea;
    readonly session: WebExtensionStorageArea;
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

function createStoragePort(area: WebExtensionStorageArea): StoragePort {
  async function getRecord(key: string): Promise<unknown> {
    const result: Record<string, unknown> = await area.get(key);
    if (!Object.hasOwn(result, key)) {
      return undefined;
    }
    return result[key];
  }

  async function setRecord(items: Record<string, unknown>): Promise<void> {
    await area.set(items);
  }

  async function removeRecord(key: string): Promise<void> {
    await area.remove(key);
  }

  return {
    get: getRecord,
    remove: removeRecord,
    set: setRecord,
  };
}

export function createFirefoxAdapter(): BrowserAdapter {
  const browserApi: WebExtensionBrowser = resolveFirefoxBrowser();

  async function containsOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.contains({ origins: [`${origin}/*`] });
  }

  async function requestOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.request({ origins: [`${origin}/*`] });
  }

  async function removeOrigin(origin: string): Promise<boolean> {
    return browserApi.permissions.remove({ origins: [`${origin}/*`] });
  }

  async function getActiveTabContext(): Promise<ActiveTabContext> {
    const tabs: readonly WebExtensionTab[] = await browserApi.tabs.query({
      active: true,
      currentWindow: true,
    });
    const activeTab: WebExtensionTab | undefined = tabs[0];
    const incognito: boolean = activeTab?.incognito === true;
    if (typeof activeTab?.url === 'string') {
      return { incognito, url: activeTab.url };
    }
    return { incognito };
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
    getActiveTabContext,
    openOptionsPage,
    permissions: {
      containsOrigin,
      removeOrigin,
      requestOrigin,
    },
    sessionStorage: createStoragePort(browserApi.storage.session),
    storage: createStoragePort(browserApi.storage.local),
    translate,
  };
}
