import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFirefoxAdapter } from '../src/adapter/firefox.ts';
import { SYNTHETIC_SERVER_ORIGIN } from './helpers.ts';

function noopClose(): void {}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'browser');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createFirefoxAdapter', () => {
  it('throws when global browser object is unavailable or invalid', () => {
    Reflect.deleteProperty(globalThis, 'browser');
    expect(() => createFirefoxAdapter()).toThrow(
      'Firefox WebExtension browser API is unavailable.',
    );

    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: null,
      writable: true,
    });
    expect(() => createFirefoxAdapter()).toThrow('Firefox WebExtension browser API is invalid.');

    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: 'not-an-object',
      writable: true,
    });
    expect(() => createFirefoxAdapter()).toThrow('Firefox WebExtension browser API is invalid.');
  });

  it('delegates storage, permissions, tabs, runtime, fetch, clipboard, and i18n calls', async () => {
    const getMock = vi.fn(async () => ({
      stalwartSettings: { serverOrigin: SYNTHETIC_SERVER_ORIGIN },
    }));
    const setMock = vi.fn(async () => undefined);
    const removeMock = vi.fn(async () => undefined);
    const containsMock = vi.fn(async () => true);
    const requestMock = vi.fn(async () => true);
    const removePermMock = vi.fn(async () => true);
    const queryTabsMock = vi
      .fn<() => Promise<readonly { readonly url?: string }[]>>()
      .mockResolvedValueOnce([{ url: 'https://shop.example.org/signup' }])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([]);
    const openOptionsMock = vi.fn(async () => undefined);
    const getMessageMock = vi.fn(
      (key: string, substitutions?: string | readonly string[]) =>
        `msg:${key}:${String(substitutions ?? '')}`,
    );

    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: {
        i18n: { getMessage: getMessageMock },
        permissions: {
          contains: containsMock,
          remove: removePermMock,
          request: requestMock,
        },
        runtime: { openOptionsPage: openOptionsMock },
        storage: {
          local: {
            get: getMock,
            remove: removeMock,
            set: setMock,
          },
        },
        tabs: { query: queryTabsMock },
      },
      writable: true,
    });

    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
      writable: true,
    });

    const fetchResponse = new Response('{}', { status: 200 });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(fetchResponse);
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(noopClose);

    const adapter = createFirefoxAdapter();
    expect(await adapter.storage.get('stalwartSettings')).toEqual({
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(await adapter.storage.get('missingKey')).toBeUndefined();
    await adapter.storage.set({ stalwartSettings: {} });
    await adapter.storage.remove('stalwartSettings');
    expect(await adapter.permissions.containsOrigin(SYNTHETIC_SERVER_ORIGIN)).toBe(true);
    expect(await adapter.permissions.requestOrigin(SYNTHETIC_SERVER_ORIGIN)).toBe(true);
    expect(await adapter.permissions.removeOrigin(SYNTHETIC_SERVER_ORIGIN)).toBe(true);
    expect(await adapter.getActiveTabUrl()).toBe('https://shop.example.org/signup');
    expect(await adapter.getActiveTabUrl()).toBeUndefined();
    expect(await adapter.getActiveTabUrl()).toBeUndefined();
    await adapter.openOptionsPage();
    adapter.closePopup();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(await adapter.copyToClipboard('alias@example.com')).toBe(true);
    expect(await adapter.fetchHttp(`${SYNTHETIC_SERVER_ORIGIN}/jmap/session`, {})).toBe(
      fetchResponse,
    );
    expect(adapter.translate('popupTitle')).toBe('msg:popupTitle:');
    expect(adapter.translate('errJmapMethodFailed', 'denied')).toBe(
      'msg:errJmapMethodFailed:denied',
    );

    expect(fetchSpy).toHaveBeenCalledWith(`${SYNTHETIC_SERVER_ORIGIN}/jmap/session`, {});
    expect(containsMock).toHaveBeenCalledWith({ origins: [`${SYNTHETIC_SERVER_ORIGIN}/*`] });
    expect(requestMock).toHaveBeenCalledWith({ origins: [`${SYNTHETIC_SERVER_ORIGIN}/*`] });
    expect(removePermMock).toHaveBeenCalledWith({ origins: [`${SYNTHETIC_SERVER_ORIGIN}/*`] });
    expect(writeTextMock).toHaveBeenCalledWith('alias@example.com');
    expect(openOptionsMock).toHaveBeenCalledTimes(1);
  });

  it('handles missing navigator, clipboard, window, and rejected clipboard writes', async () => {
    Object.defineProperty(globalThis, 'browser', {
      configurable: true,
      value: {
        permissions: { contains: vi.fn(), remove: vi.fn(), request: vi.fn() },
        runtime: { openOptionsPage: vi.fn() },
        storage: { local: { get: vi.fn(), remove: vi.fn(), set: vi.fn() } },
        tabs: { query: vi.fn() },
      },
      writable: true,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error('Clipboard blocked');
        }),
      },
      writable: true,
    });

    const adapter = createFirefoxAdapter();
    expect(await adapter.copyToClipboard('alias@example.com')).toBe(false);
    expect(adapter.translate('missing')).toBe('');

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
      writable: true,
    });
    expect(await adapter.copyToClipboard('alias@example.com')).toBe(false);

    vi.stubGlobal('navigator', undefined);
    expect(await adapter.copyToClipboard('alias@example.com')).toBe(false);

    vi.stubGlobal('window', undefined);
    expect(() => adapter.closePopup()).not.toThrow();
  });
});
