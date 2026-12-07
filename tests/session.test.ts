import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearSessionData,
  clearSessionEmailsForContext,
  filterSessionEmailsForTab,
  loadSessionApiKey,
  loadSessionEmails,
  MAX_SESSION_EMAILS,
  recordSessionEmail,
  SESSION_AUTH_STORAGE_KEY,
  SESSION_EMAILS_STORAGE_KEY,
  saveSessionApiKey,
} from '../src/core/session.ts';
import type { SessionMaskedEmail } from '../src/core/types.ts';
import { createFakeAdapter, SYNTHETIC_API_KEY, SYNTHETIC_MASKED_EMAIL } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('session auth storage', () => {
  it('saves, loads, and clears ephemeral session API keys', async () => {
    const harness = createFakeAdapter();
    expect(await loadSessionApiKey(harness.adapter.sessionStorage)).toEqual({
      ok: true,
      value: null,
    });

    expect(
      await saveSessionApiKey(`  ${SYNTHETIC_API_KEY}  `, harness.adapter.sessionStorage),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.sessionStorageState.get(SESSION_AUTH_STORAGE_KEY)).toEqual({
      apiKey: SYNTHETIC_API_KEY,
    });
    expect(await loadSessionApiKey(harness.adapter.sessionStorage)).toEqual({
      ok: true,
      value: SYNTHETIC_API_KEY,
    });

    expect(await clearSessionData(harness.adapter.sessionStorage)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(harness.sessionStorageState.size).toBe(0);
  });

  it.each(['string-value', {}, { apiKey: 123 }, { apiKey: '   ' }, { apiKey: 'bad key' }])(
    'rejects corrupted session auth record %j',
    async (badRecord) => {
      const harness = createFakeAdapter({
        initialSessionStorage: {
          [SESSION_AUTH_STORAGE_KEY]: badRecord,
        },
      });
      expect(await loadSessionApiKey(harness.adapter.sessionStorage)).toEqual({
        error: { code: 'corrupted' },
        ok: false,
      });
    },
  );

  it('rejects invalid API keys on save and surfaces storage failures', async () => {
    const harness = createFakeAdapter();
    expect(await saveSessionApiKey('   ', harness.adapter.sessionStorage)).toEqual({
      error: { code: 'corrupted' },
      ok: false,
    });

    const failingStorage = {
      async get(): Promise<unknown> {
        throw new Error('Session read failed');
      },
      async remove(): Promise<void> {
        throw new Error('Session remove failed');
      },
      async set(): Promise<void> {
        throw new Error('Session write failed');
      },
    };
    expect(await loadSessionApiKey(failingStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(await saveSessionApiKey(SYNTHETIC_API_KEY, failingStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(await clearSessionData(failingStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });

    const partialAuthFailHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: { entries: [] },
      },
    });
    const origPartialRemove = partialAuthFailHarness.adapter.sessionStorage.remove;
    vi.spyOn(partialAuthFailHarness.adapter.sessionStorage, 'remove').mockImplementation(
      async (key: string) => {
        if (key === SESSION_AUTH_STORAGE_KEY) {
          throw new Error('Auth remove failed');
        }
        await origPartialRemove(key);
      },
    );
    expect(await clearSessionData(partialAuthFailHarness.adapter.sessionStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(partialAuthFailHarness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);

    const partialEmailsFailHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_AUTH_STORAGE_KEY]: { apiKey: SYNTHETIC_API_KEY },
        [SESSION_EMAILS_STORAGE_KEY]: { entries: [] },
      },
    });
    const origEmailsRemove = partialEmailsFailHarness.adapter.sessionStorage.remove;
    vi.spyOn(partialEmailsFailHarness.adapter.sessionStorage, 'remove').mockImplementation(
      async (key: string) => {
        if (key === SESSION_EMAILS_STORAGE_KEY) {
          throw new Error('Emails remove failed');
        }
        await origEmailsRemove(key);
      },
    );
    expect(await clearSessionData(partialEmailsFailHarness.adapter.sessionStorage)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(partialEmailsFailHarness.sessionStorageState.has(SESSION_AUTH_STORAGE_KEY)).toBe(false);
  });
});

describe('session masked email history and filtering', () => {
  it('loads, prunes expired or malformed entries, and caps history at MAX_SESSION_EMAILS', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const activeEntry: SessionMaskedEmail = {
      createdAt: '1970-01-01T00:00:05Z',
      description: 'Shop Example',
      email: SYNTHETIC_MASKED_EMAIL,
      expiresAt: '1970-01-01T00:01:00Z',
      forDomain: 'https://www.shop.example.org',
      incognito: false,
    };
    const expiredEntry: SessionMaskedEmail = {
      createdAt: '1970-01-01T00:00:00Z',
      email: 'expired.code@example.com',
      expiresAt: '1970-01-01T00:00:10Z',
      incognito: false,
    };
    const overflowEntries: SessionMaskedEmail[] = Array.from(
      { length: MAX_SESSION_EMAILS + 2 },
      (_, index) => ({
        createdAt: '1970-01-01T00:00:01Z',
        email: `alias${String(index)}.code@example.com`,
        incognito: false,
      }),
    );

    const harness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [
            activeEntry,
            expiredEntry,
            'bad-entry',
            { createdAt: 123, email: 'a@example.com', incognito: false },
            { createdAt: 'not-a-date', email: 'a@example.com', incognito: false },
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'a@example.com',
              forDomain: 123,
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'a@example.com',
              forDomain: 'ftp://shop.example.org',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              description: 123,
              email: 'a@example.com',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              description: 'bad\u0007desc',
              email: 'a@example.com',
              incognito: false,
            },
            {
              createdAt: '1970-01-01T00:00:01Z',
              email: 'a@example.com',
              expiresAt: 'bad',
              incognito: false,
            },
            ...overflowEntries,
          ],
        },
      },
    });

    const loaded = await loadSessionEmails(harness.adapter.sessionStorage, Date.now());
    expect(loaded.ok).toBe(true);
    const loadedEntries = loaded.ok ? loaded.value : [];
    expect(loadedEntries).toHaveLength(MAX_SESSION_EMAILS);
    expect(loadedEntries[0]).toEqual(activeEntry);
    expect(loadedEntries.some((item) => item.email === expiredEntry.email)).toBe(false);

    const storedAfterPrune = harness.sessionStorageState.get(SESSION_EMAILS_STORAGE_KEY) as {
      entries: unknown[];
    };
    expect(storedAfterPrune.entries).toHaveLength(MAX_SESSION_EMAILS);

    const expiredOnlyHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_EMAILS_STORAGE_KEY]: {
          entries: [expiredEntry],
        },
      },
    });
    expect(await loadSessionEmails(expiredOnlyHarness.adapter.sessionStorage, Date.now())).toEqual({
      ok: true,
      value: [],
    });
    expect(expiredOnlyHarness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);

    const nonRecordHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_EMAILS_STORAGE_KEY]: 'not-an-object',
      },
    });
    expect(await loadSessionEmails(nonRecordHarness.adapter.sessionStorage, Date.now())).toEqual({
      ok: true,
      value: [],
    });

    const nonArrayHarness = createFakeAdapter({
      initialSessionStorage: {
        [SESSION_EMAILS_STORAGE_KEY]: { entries: 'not-an-array' },
      },
    });
    vi.spyOn(nonArrayHarness.adapter.sessionStorage, 'remove').mockRejectedValueOnce(
      new Error('Prune remove failed'),
    );
    expect(await loadSessionEmails(nonArrayHarness.adapter.sessionStorage, Date.now())).toEqual({
      ok: true,
      value: [],
    });
  });

  it('records newest-first deduplicated entries, enforces ring buffer limit, and clears per incognito context', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const harness = createFakeAdapter();
    const first: SessionMaskedEmail = {
      createdAt: '1970-01-01T00:00:00Z',
      email: 'first.code@example.com',
      forDomain: 'https://www.example.com',
      incognito: false,
    };
    const privateEntry: SessionMaskedEmail = {
      createdAt: '1970-01-01T00:00:01Z',
      email: 'private.code@example.com',
      forDomain: 'https://private.example.org',
      incognito: true,
    };

    await recordSessionEmail(first, harness.adapter.sessionStorage, Date.now());
    await recordSessionEmail(privateEntry, harness.adapter.sessionStorage, Date.now());
    const reAddedFirst: SessionMaskedEmail = {
      ...first,
      createdAt: '1970-01-01T00:00:02Z',
    };
    const recorded = await recordSessionEmail(
      reAddedFirst,
      harness.adapter.sessionStorage,
      Date.now(),
    );
    expect(recorded).toEqual({
      ok: true,
      value: [reAddedFirst, privateEntry],
    });

    expect(
      filterSessionEmailsForTab(recorded.ok ? recorded.value : [], {
        incognito: false,
        url: 'https://auth.example.com/login',
      }),
    ).toEqual([reAddedFirst]);

    expect(
      filterSessionEmailsForTab(recorded.ok ? recorded.value : [], {
        incognito: false,
        url: 'about:newtab',
      }),
    ).toEqual([reAddedFirst]);

    expect(
      filterSessionEmailsForTab(recorded.ok ? recorded.value : [], {
        incognito: true,
        url: 'about:privatebrowsing',
      }),
    ).toEqual([privateEntry]);

    await recordSessionEmail(
      {
        createdAt: '1970-01-01T00:00:00Z',
        email: 'already.expired@example.com',
        expiresAt: '1970-01-01T00:00:00Z',
        incognito: false,
      },
      harness.adapter.sessionStorage,
      1000,
    );
    expect(harness.sessionStorageState.get(SESSION_EMAILS_STORAGE_KEY)).toEqual({
      entries: [reAddedFirst, privateEntry],
    });

    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Write failed'),
    );
    expect(
      await recordSessionEmail(reAddedFirst, harness.adapter.sessionStorage, Date.now()),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });

    vi.spyOn(harness.adapter.sessionStorage, 'set').mockRejectedValueOnce(
      new Error('Clear write failed'),
    );
    expect(
      await clearSessionEmailsForContext(harness.adapter.sessionStorage, false, Date.now()),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });

    const clearedNormal = await clearSessionEmailsForContext(
      harness.adapter.sessionStorage,
      false,
      Date.now(),
    );
    expect(clearedNormal).toEqual({
      ok: true,
      value: [privateEntry],
    });

    const clearedPrivate = await clearSessionEmailsForContext(
      harness.adapter.sessionStorage,
      true,
      Date.now(),
    );
    expect(clearedPrivate).toEqual({
      ok: true,
      value: [],
    });
    expect(harness.sessionStorageState.has(SESSION_EMAILS_STORAGE_KEY)).toBe(false);
  });

  it('rejects invalid entries and surfaces storage failures cleanly', async () => {
    const harness = createFakeAdapter();
    expect(
      await recordSessionEmail(
        {
          createdAt: '1970-01-01T00:00:00Z',
          email: 'bad email',
          incognito: false,
        },
        harness.adapter.sessionStorage,
        0,
      ),
    ).toEqual({
      error: { code: 'corrupted' },
      ok: false,
    });

    const failingStorage = {
      async get(): Promise<unknown> {
        throw new Error('Read failed');
      },
      async remove(): Promise<void> {
        throw new Error('Remove failed');
      },
      async set(): Promise<void> {
        throw new Error('Write failed');
      },
    };
    expect(await loadSessionEmails(failingStorage, 0)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(
      await recordSessionEmail(
        {
          createdAt: '1970-01-01T00:00:00Z',
          email: SYNTHETIC_MASKED_EMAIL,
          incognito: false,
        },
        failingStorage,
        0,
      ),
    ).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
    expect(await clearSessionEmailsForContext(failingStorage, false, 0)).toEqual({
      error: { code: 'storage_failure' },
      ok: false,
    });
  });
});
