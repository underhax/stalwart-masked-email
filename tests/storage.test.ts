import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadStoredSettings,
  MAX_EMAIL_DOMAINS,
  persistSettingsAndSyncPermissions,
  resetAllSettings,
  SETTINGS_STORAGE_KEY,
  saveDomainSettings,
  toSettingsView,
  validateSaveSettingsInput,
} from '../src/core/storage.ts';
import { createFakeAdapter, SYNTHETIC_API_KEY, SYNTHETIC_SERVER_ORIGIN } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('storage parsing and settings lifecycle', () => {
  it('loads valid settings, returns null when empty, and migrates legacy defaultEmailDomain', async () => {
    const emptyHarness = createFakeAdapter();
    expect(await loadStoredSettings(emptyHarness.adapter.storage)).toEqual({
      ok: true,
      value: null,
    });

    const validHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          accountDomain: 'example.com',
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: 'example.com',
          emailDomains: ['example.com', 'alias.example.org'],
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    const expectedSettings = {
      accountDomain: 'example.com',
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 'example.com',
      emailDomains: ['example.com', 'alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    };
    expect(await loadStoredSettings(validHarness.adapter.storage)).toEqual({
      ok: true,
      value: expectedSettings,
    });
    expect(toSettingsView(expectedSettings)).toEqual({
      accountDomain: 'example.com',
      defaultEmailDomain: 'example.com',
      emailDomains: ['example.com', 'alias.example.org'],
      hasApiKey: true,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    });

    expect(toSettingsView(null)).toEqual({
      defaultEmailDomain: '',
      emailDomains: [],
      hasApiKey: false,
      serverOrigin: '',
    });

    const legacyEmptyDefaultHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: '',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    expect(await loadStoredSettings(legacyEmptyDefaultHarness.adapter.storage)).toEqual({
      ok: true,
      value: {
        apiKey: SYNTHETIC_API_KEY,
        defaultEmailDomain: '',
        emailDomains: [],
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
    });

    const legacyHarness = createFakeAdapter({
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: {
          apiKey: SYNTHETIC_API_KEY,
          defaultEmailDomain: 'legacy.example.org',
          serverOrigin: SYNTHETIC_SERVER_ORIGIN,
        },
      },
    });
    expect(await loadStoredSettings(legacyHarness.adapter.storage)).toEqual({
      ok: true,
      value: {
        apiKey: SYNTHETIC_API_KEY,
        defaultEmailDomain: 'legacy.example.org',
        emailDomains: ['legacy.example.org'],
        serverOrigin: SYNTHETIC_SERVER_ORIGIN,
      },
    });
  });

  it.each([
    'string-record',
    { apiKey: SYNTHETIC_API_KEY, serverOrigin: 'http://mail.example.com' },
    { apiKey: '   ', serverOrigin: SYNTHETIC_SERVER_ORIGIN },
    {
      accountDomain: 123,
      apiKey: SYNTHETIC_API_KEY,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      accountDomain: 'bad_domain',
      apiKey: SYNTHETIC_API_KEY,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 123,
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: 'not-an-array',
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: Array.from(
        { length: MAX_EMAIL_DOMAINS + 1 },
        (_, index) => `d${String(index)}.example.com`,
      ),
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: [123],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: [''],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 'invalid',
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: '',
      emailDomains: ['bad domain'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    },
    {
      apiKey: SYNTHETIC_API_KEY,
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

  it('validates setup input, preserves key when blank, and saves domain list changes', async () => {
    const existing = {
      accountDomain: 'example.com',
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: SYNTHETIC_SERVER_ORIGIN,
    };
    const validated = validateSaveSettingsInput(
      {
        newApiKey: '',
        serverUrl: 'https://mail.example.org/',
      },
      existing,
    );
    const nextSettings = {
      apiKey: SYNTHETIC_API_KEY,
      defaultEmailDomain: 'alias.example.org',
      emailDomains: ['alias.example.org'],
      serverOrigin: 'https://mail.example.org',
    };
    expect(validated).toEqual({
      ok: true,
      value: nextSettings,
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
      value: {
        defaultEmailDomain: 'alias.example.org',
        emailDomains: ['alias.example.org'],
        hasApiKey: true,
        serverOrigin: 'https://mail.example.org',
      },
    });
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);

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
          newApiKey: SYNTHETIC_API_KEY,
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
          newApiKey: 'bad key',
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
          newApiKey: '   ',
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
      apiKey: SYNTHETIC_API_KEY,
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
      value: {
        defaultEmailDomain: '',
        emailDomains: [],
        hasApiKey: true,
        serverOrigin: 'https://mail.example.org',
      },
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
      value: {
        defaultEmailDomain: '',
        emailDomains: [],
        hasApiKey: true,
        serverOrigin: 'https://mail.example.org',
      },
    });
  });

  it('resets all settings with origin permission revocation', async () => {
    const harness = createFakeAdapter({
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

    expect(
      await resetAllSettings(harness.adapter.storage, harness.adapter.permissions, null),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.storageState.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(harness.permissionRevocations).toEqual([SYNTHETIC_SERVER_ORIGIN]);

    vi.spyOn(harness.adapter.permissions, 'removeOrigin').mockRejectedValueOnce(
      new Error('Permission revoke failed'),
    );
    expect(
      await resetAllSettings(
        harness.adapter.storage,
        harness.adapter.permissions,
        'https://current.example.org',
      ),
    ).toEqual({
      ok: true,
      value: undefined,
    });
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
          apiKey: SYNTHETIC_API_KEY,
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
      await saveDomainSettings(
        {
          apiKey: SYNTHETIC_API_KEY,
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
    expect(await resetAllSettings(failingStorage, harness.adapter.permissions, null)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
  });
});
