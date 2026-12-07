import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_AUTH_STORAGE_KEY, SESSION_EMAILS_STORAGE_KEY } from '../src/core/session.ts';
import {
  loadStoredSettings,
  MAX_EMAIL_DOMAINS,
  persistSettingsAndSyncPermissions,
  resetAllSettings,
  SETTINGS_STORAGE_KEY,
  saveDomainSettings,
  toSettingsView,
  updateAccountDomain,
  validateSaveSettingsInput,
} from '../src/core/storage.ts';
import { createFakeAdapter, SYNTHETIC_API_KEY, SYNTHETIC_SERVER_ORIGIN } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('storage parsing and settings lifecycle', () => {
  it('loads valid non-secret settings, returns null when empty, and scrubs legacy apiKey from disk', async () => {
    const emptyHarness = createFakeAdapter();
    expect(await loadStoredSettings(emptyHarness.adapter.storage)).toEqual({
      ok: true,
      value: null,
    });

    const validHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          defaultEmailDomain: 'example.com',
          emailDomains: ['example.com', 'alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    const expectedSettings = {
      accountDomain: 'example.com',
      defaultEmailDomain: 'example.com',
      emailDomains: ['example.com', 'alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    };
    expect(await loadStoredSettings(validHarness.adapter.storage)).toEqual({
      ok: true,
      value: expectedSettings,
    });
    expect(toSettingsView(expectedSettings, true)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: 'example.com',
      emailDomains: ['example.com', 'alias.example.org'],
      hasSessionKey: true,
      isConfigured: true,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(toSettingsView(expectedSettings, false)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: 'example.com',
      emailDomains: ['example.com', 'alias.example.org'],
      hasSessionKey: false,
      isConfigured: true,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });
    expect(toSettingsView(null, true)).toEqual({
      defaultEmailDomain: '',
      emailDomains: [],
      hasSessionKey: false,
      isConfigured: false,
      serverOrigin: '',
    });

    const legacyScrubHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: 'legacy.example.org',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    expect(await loadStoredSettings(legacyScrubHarness.adapter.storage)).toEqual({
      ok: true,
      value: {
        defaultEmailDomain: 'legacy.example.org',
        emailDomains: ['legacy.example.org'],
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
    });
    expect(legacyScrubHarness.storageState.get(SETTINGS_STORAGE_KEY)).toEqual({
      defaultEmailDomain: 'legacy.example.org',
      emailDomains: ['legacy.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    const emptyDefaultOmittedDomainsHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    expect(await loadStoredSettings(emptyDefaultOmittedDomainsHarness.adapter.storage)).toEqual({
      ok: true,
      value: {
        defaultEmailDomain: '',
        emailDomains: [],
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
    });
  });

  it.each([
    'string-record',
    { serverOrigin: 'http://mail.example.com' },
    { serverOrigin: 123 },
    {
      accountDomain: 123,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      accountDomain: 'bad_domain',
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: 123,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: '',
      emailDomains: 'not-an-array',
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: '',
      emailDomains: Array.from(
        { length: MAX_EMAIL_DOMAINS + 1 },
        (_, index) => `d${String(index)}.example.com`,
      ),
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: '',
      emailDomains: [123],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: '',
      emailDomains: [''],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: 'invalid',
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: '',
      emailDomains: ['bad domain'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      defaultEmailDomain: 'missing.example.org',
      emailDomains: ['other.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
  ])('fails closed on corrupted record %j', async (badRecord) => {
    const harness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: badRecord,
      },
    });
    expect(await loadStoredSettings(harness.adapter.storage)).toEqual({
      error: { code: 'corrupted' },
      ok: false,
    });
  });

  it('validates setup input, updates accountDomain, and saves domain list changes', async () => {
    const existing = {
      accountDomain: 'example.com',
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    };
    const validated = validateSaveSettingsInput(
      {
        apiKey: SYNTHETIC_API_KEY,
        serverUrl: 'https://mail.example.org/',
      },
      existing,
    );
    const nextSettings = {
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: 'https://mail.example.org',
    };
    expect(validated).toEqual({
      ok: true,
      value: {
        apiKey: SYNTHETIC_API_KEY,
        settings: nextSettings,
      },
    });

    const harness = createFakeAdapter({
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN, 'https://mail.example.org']),
    });
    const saved = await persistSettingsAndSyncPermissions(
      nextSettings,
      SYNTHETIC_SERVER_ORIGIN,
      harness.adapter.storage,
      harness.adapter.permissions,
    );
    expect(saved).toEqual({
      ok: true,
      value: nextSettings,
    });
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);

    const updatedAccount = await updateAccountDomain(
      nextSettings,
      'alias.example.org',
      harness.adapter.storage,
    );
    expect(updatedAccount).toEqual({
      ok: true,
      value: {
        accountDomain: 'alias.example.org',
        defaultEmailDomain: '',
        emailDomains: [],
        serverOrigin: 'https://mail.example.org',
      },
    });

    const sameAccount = await updateAccountDomain(
      updatedAccount.ok ? updatedAccount.value : nextSettings,
      'alias.example.org',
      harness.adapter.storage,
    );
    expect(sameAccount).toEqual(updatedAccount);

    const clearedAccount = await updateAccountDomain(
      updatedAccount.ok ? updatedAccount.value : nextSettings,
      undefined,
      harness.adapter.storage,
    );
    expect(clearedAccount).toEqual({
      ok: true,
      value: {
        defaultEmailDomain: '',
        emailDomains: [],
        serverOrigin: 'https://mail.example.org',
      },
    });

    const updatedDomains = await saveDomainSettings(
      nextSettings,
      ['alias.example.org', 'second.example.net', 'alias.example.org'],
      'second.example.net',
      harness.adapter.storage,
    );
    expect(updatedDomains).toEqual({
      ok: true,
      value: {
        ...nextSettings,
        defaultEmailDomain: 'second.example.net',
        emailDomains: ['alias.example.org', 'second.example.net'],
      },
    });

    const invalidDefault = await saveDomainSettings(
      nextSettings,
      ['alias.example.org'],
      'not-in-list.example.org',
      harness.adapter.storage,
    );
    expect(invalidDefault).toEqual({ error: { code: 'corrupted' }, ok: false });

    const duplicateAccountDomain = await saveDomainSettings(
      {
        ...nextSettings,
        accountDomain: 'example.com',
      },
      ['example.com'],
      '',
      harness.adapter.storage,
    );
    expect(duplicateAccountDomain).toEqual({ error: { code: 'corrupted' }, ok: false });

    const tooManyDomains = await saveDomainSettings(
      nextSettings,
      Array.from({ length: MAX_EMAIL_DOMAINS + 1 }, (_, index) => `d${String(index)}.example.com`),
      '',
      harness.adapter.storage,
    );
    expect(tooManyDomains).toEqual({ error: { code: 'corrupted' }, ok: false });

    const emptyDomainItem = await saveDomainSettings(
      nextSettings,
      [''],
      '',
      harness.adapter.storage,
    );
    expect(emptyDomainItem).toEqual({ error: { code: 'corrupted' }, ok: false });

    const malformedDefaultDomain = await saveDomainSettings(
      nextSettings,
      ['alias.example.org'],
      'bad_domain',
      harness.adapter.storage,
    );
    expect(malformedDefaultDomain).toEqual({ error: { code: 'corrupted' }, ok: false });
  });

  it('rejects invalid save inputs and ignores origin permission removal errors', async () => {
    expect(
      validateSaveSettingsInput(
        {
          apiKey: SYNTHETIC_API_KEY,
          serverUrl: 'http://mail.example.com',
        },
        null,
      ),
    ).toEqual({
      error: { code: 'server_url_invalid' },
      ok: false,
    });

    expect(
      validateSaveSettingsInput(
        {
          apiKey: 'bad key',
          serverUrl: SYNTHETIC_SERVER_ORIGIN,
        },
        null,
      ),
    ).toEqual({
      error: { code: 'api_key_invalid' },
      ok: false,
    });

    expect(
      validateSaveSettingsInput(
        {
          apiKey: '   ',
          serverUrl: SYNTHETIC_SERVER_ORIGIN,
        },
        null,
      ),
    ).toEqual({
      error: { code: 'api_key_missing' },
      ok: false,
    });

    const harness = createFakeAdapter();
    const settings = {
      defaultEmailDomain: '',
      emailDomains: [],
      serverOrigin: 'https://mail.example.org',
    };
    expect(
      await persistSettingsAndSyncPermissions(
        settings,
        'https://mail.example.org',
        harness.adapter.storage,
        harness.adapter.permissions,
      ),
    ).toEqual({
      ok: true,
      value: settings,
    });
    expect(harness.permissionRevocations).toEqual([]);

    vi.spyOn(harness.adapter.permissions, 'removeOrigin').mockRejectedValueOnce(
      new Error('Permission revoke failed'),
    );
    expect(
      await persistSettingsAndSyncPermissions(
        settings,
        SYNTHETIC_SERVER_ORIGIN,
        harness.adapter.storage,
        harness.adapter.permissions,
      ),
    ).toEqual({
      ok: true,
      value: settings,
    });
  });

  it('resets local settings, session data, and revokes host permissions', async () => {
    const harness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: { entries: [] },
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          defaultEmailDomain: '',
          emailDomains: ['alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
      permissionsGrantedSet: new Set([SYNTHETIC_SERVER_ORIGIN]),
    });

    expect(
      await resetAllSettings(
        harness.adapter.storage,
        harness.adapter.sessionStorage,
        harness.adapter.permissions,
        null,
      ),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(harness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
    expect(harness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);

    vi.spyOn(harness.adapter.permissions, 'removeOrigin').mockRejectedValueOnce(
      new Error('Permission revoke failed'),
    );
    expect(
      await resetAllSettings(
        harness.adapter.storage,
        harness.adapter.sessionStorage,
        harness.adapter.permissions,
        'https://current.example.org',
      ),
    ).toEqual({
      ok: true,
      value: undefined,
    });

    const partialLocalFailHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: { entries: [] },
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
    vi.spyOn(partialLocalFailHarness.adapter.storage, 'remove').mockRejectedValueOnce(
      new Error('Local remove failed'),
    );
    expect(
      await resetAllSettings(
        partialLocalFailHarness.adapter.storage,
        partialLocalFailHarness.adapter.sessionStorage,
        partialLocalFailHarness.adapter.permissions,
        SYNTHETIC_SERVER_ORIGIN,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(partialLocalFailHarness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
    expect(partialLocalFailHarness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);
    expect(partialLocalFailHarness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);
  });

  it('omits raw storage exception details when storage operations fail', async () => {
    const failingStorage = {
      async get(): Promise<unknown> {
        throw new Error(`IndexedDB failure leaking ${SYNTHETIC_API_KEY}`);
      },
      async remove(): Promise<void> {
        throw new Error('Remove failure');
      },
      async set(): Promise<void> {
        throw new Error('Quota exceeded');
      },
    };
    const harness = createFakeAdapter();

    expect(await loadStoredSettings(failingStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await persistSettingsAndSyncPermissions(
        {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
        null,
        failingStorage,
        harness.adapter.permissions,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await updateAccountDomain(
        {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
        'example.com',
        failingStorage,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await saveDomainSettings(
        {
          defaultEmailDomain: '',
          emailDomains: [],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
        ['alias.example.org'],
        'alias.example.org',
        failingStorage,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await resetAllSettings(
        failingStorage,
        harness.adapter.sessionStorage,
        harness.adapter.permissions,
        null,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await resetAllSettings(
        harness.adapter.storage,
        failingStorage,
        harness.adapter.permissions,
        null,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
  });
});
