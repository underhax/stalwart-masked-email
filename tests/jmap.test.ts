import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CREATED_BY_CLIENT,
  createMaskedEmail,
  discoverSession,
  sanitizeSecret,
} from '../src/core/jmap.ts';
import type { FetchFn, ValidatedCreateInput } from '../src/core/types.ts';
import {
  createJsonResponse,
  createStalwartSessionPayload,
  SYNTHETIC_API_KEY,
  SYNTHETIC_API_URL,
  SYNTHETIC_MASKED_EMAIL,
  SYNTHETIC_SERVER_ORIGIN,
} from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('sanitizeSecret', () => {
  it('redacts explicit API key and Bearer tokens', () => {
    const raw: string = `Auth failed for Bearer ${SYNTHETIC_API_KEY} and ${SYNTHETIC_API_KEY}`;
    const cleaned: string = sanitizeSecret(raw, SYNTHETIC_API_KEY);
    expect(cleaned).not.toContain(SYNTHETIC_API_KEY);
    expect(cleaned).toContain('[REDACTED]');
  });

  it('handles empty apiKey in sanitizeSecret and DEL control chars in sanitized errors', async () => {
    expect(sanitizeSecret('Bearer secret_tok', '')).toBe('Bearer [REDACTED]');

    const delFetch = vi.fn<FetchFn>(async () => {
      throw new Error('bad\x7fvalue');
    });
    expect(await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, delFetch)).toEqual({
      error: { code: 'network_error', detail: 'bad value' },
      ok: false,
    });
  });
});

describe('discoverSession', () => {
  it('discovers /jmap/session with strict fetch flags and extracts Stalwart capability', async () => {
    const fetchSpy = vi.fn<FetchFn>(async (input, init) => {
      expect(input).toBe(`${SYNTHETIC_SERVER_ORIGIN}/jmap/session`);
      expect(init.method).toBe('GET');
      expect(init.redirect).toBe('error');
      expect(init.credentials).toBe('omit');
      expect(init.cache).toBe('no-store');
      expect(init.referrerPolicy).toBe('no-referrer');
      expect(init.headers).toEqual({
        Accept: 'application/json',
        Authorization: `Bearer ${SYNTHETIC_API_KEY}`,
      });
      return createJsonResponse(createStalwartSessionPayload());
    });

    const result = await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, fetchSpy);
    expect(result).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.com',
        apiUrl: SYNTHETIC_API_URL,
      },
    });
  });

  it('supports fallback when urn:stalwart:jmap appears in top-level capabilities', async () => {
    const fetchSpy = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
          'urn:stalwart:jmap': {},
        },
        username: 'user@example.org',
      }),
    );

    const result = await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, fetchSpy);
    expect(result).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.org',
        apiUrl: SYNTHETIC_API_URL,
      },
    });
  });

  it('rejects session missing urn:stalwart:jmap capability', async () => {
    const fetchSpy = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        accounts: {},
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {},
      }),
    );

    const result = await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, fetchSpy);
    expect(result).toEqual({
      error: { code: 'capability_missing' },
      ok: false,
    });
  });

  it.each(['https://evil.example.org/jmap/', 'http://mail.example.com/jmap/'])(
    'rejects non-same-origin or non-HTTPS apiUrl %s',
    async (badApiUrl) => {
      const fetchSpy = vi.fn<FetchFn>(async () =>
        createJsonResponse(createStalwartSessionPayload({ apiUrl: badApiUrl })),
      );
      const result = await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, fetchSpy);
      expect(result).toEqual({
        error: { code: 'same_origin_violation' },
        ok: false,
      });
    },
  );

  it('rejects non-JSON content-type and oversized payloads', async () => {
    const htmlFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse('<html></html>', 200, 'text/html'),
    );
    expect(await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, htmlFetch)).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });

    const largeFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({ data: 'x'.repeat(70_000) }, 200, 'application/json'),
    );
    expect(await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, largeFetch)).toEqual({
      error: { code: 'response_too_large' },
      ok: false,
    });
  });

  it('accepts +json content-type, valid content-length, and multi-chunk streams; rejects missing content-type and oversized content-length', async () => {
    const missingHeaderRes = new Response('{}', { status: 200 });
    missingHeaderRes.headers.delete('content-type');
    const missingTypeFetch = vi.fn<FetchFn>(async () => missingHeaderRes);
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, missingTypeFetch),
    ).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });

    const plusJsonFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse(
        createStalwartSessionPayload(),
        200,
        'application/problem+json; charset=utf-8',
      ),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, plusJsonFetch),
    ).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.com',
        apiUrl: SYNTHETIC_API_URL,
      },
    });

    const oversizedHeaderFetch = vi.fn<FetchFn>(
      async () =>
        new Response('{}', {
          headers: {
            'content-length': '70000',
            'content-type': 'application/json',
          },
          status: 200,
        }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, oversizedHeaderFetch),
    ).toEqual({
      error: { code: 'response_too_large' },
      ok: false,
    });

    const encoder = new TextEncoder();
    const jsonBytes = encoder.encode(JSON.stringify(createStalwartSessionPayload()));
    const splitAt = Math.floor(jsonBytes.byteLength / 2);
    const stream = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.enqueue(jsonBytes.slice(0, splitAt));
        controller.enqueue(jsonBytes.slice(splitAt));
        controller.close();
      },
    });
    const chunkedFetch = vi.fn<FetchFn>(
      async () =>
        new Response(stream, {
          headers: {
            'content-length': 'not-a-number',
            'content-type': 'application/json',
          },
          status: 200,
        }),
    );
    expect(await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, chunkedFetch)).toEqual(
      {
        ok: true,
        value: {
          accountDomain: 'example.com',
          apiUrl: SYNTHETIC_API_URL,
        },
      },
    );

    const smallContentLengthFetch = vi.fn<FetchFn>(async () => {
      const payload = JSON.stringify(createStalwartSessionPayload());
      return new Response(payload, {
        headers: {
          'content-length': String(new TextEncoder().encode(payload).byteLength),
          'content-type': 'application/json',
        },
        status: 200,
      });
    });
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, smallContentLengthFetch),
    ).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.com',
        apiUrl: SYNTHETIC_API_URL,
      },
    });
  });

  it('handles stream errors and null-body Response text bounds', async () => {
    const errorStream = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.error(new Error(`Stream fail ${SYNTHETIC_API_KEY}`));
      },
    });
    const streamErrorFetch = vi.fn<FetchFn>(
      async () =>
        new Response(errorStream, {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, streamErrorFetch),
    ).toEqual({
      error: { code: 'network_error', detail: 'Stream fail [REDACTED]' },
      ok: false,
    });

    const nonErrorStream = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.error('raw-stream-failure');
      },
    });
    const nonErrorStreamFetch = vi.fn<FetchFn>(
      async () =>
        new Response(nonErrorStream, {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, nonErrorStreamFetch),
    ).toEqual({
      error: { code: 'network_error', detail: 'Stream read error' },
      ok: false,
    });

    const okNullBodyRes = new Response(null, {
      headers: { 'content-type': 'application/json' },
      status: 200,
    });
    vi.spyOn(okNullBodyRes, 'text').mockResolvedValueOnce(
      JSON.stringify(createStalwartSessionPayload()),
    );
    const okNullBodyFetch = vi.fn<FetchFn>(async () => okNullBodyRes);
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, okNullBodyFetch),
    ).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.com',
        apiUrl: SYNTHETIC_API_URL,
      },
    });

    const bigNullBodyRes = new Response(null, {
      headers: { 'content-type': 'application/json' },
      status: 200,
    });
    vi.spyOn(bigNullBodyRes, 'text').mockResolvedValueOnce('x'.repeat(70_000));
    const bigNullBodyFetch = vi.fn<FetchFn>(async () => bigNullBodyRes);
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, bigNullBodyFetch),
    ).toEqual({
      error: { code: 'response_too_large' },
      ok: false,
    });
  });

  it('handles timeout callback abort, non-object JSON roots, and session edge cases', async () => {
    vi.useFakeTimers();
    const timeoutFetch = vi.fn<FetchFn>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const pendingSession = discoverSession(
      SYNTHETIC_SERVER_ORIGIN,
      SYNTHETIC_API_KEY,
      timeoutFetch,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pendingSession).toEqual({
      error: { code: 'timeout' },
      ok: false,
    });
    vi.useRealTimers();

    const arrayRootFetch = vi.fn<FetchFn>(async () => createJsonResponse([]));
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, arrayRootFetch),
    ).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });

    const missingCoreCapFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {},
      }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, missingCoreCapFetch),
    ).toEqual({
      error: { code: 'capability_missing' },
      ok: false,
    });

    const badAccountCapsFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        accounts: {
          a1: {
            accountCapabilities: {},
          },
        },
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {
          'urn:stalwart:jmap': 'a1',
        },
      }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, badAccountCapsFetch),
    ).toEqual({
      error: { code: 'capability_missing' },
      ok: false,
    });

    const nonRecordAccountEntryFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        accounts: {
          a1: 'not-an-object',
        },
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {
          'urn:stalwart:jmap': 'a1',
        },
      }),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, nonRecordAccountEntryFetch),
    ).toEqual({
      error: { code: 'capability_missing' },
      ok: false,
    });

    const nonStringApiUrlFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse(createStalwartSessionPayload({ apiUrl: 123 })),
    );
    expect(
      await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, nonStringApiUrlFetch),
    ).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });

    const fallbackFromAccountNameFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        accounts: {
          a1: {
            accountCapabilities: {
              'urn:stalwart:jmap': {},
            },
            name: 'Display Name',
          },
        },
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {
          'urn:stalwart:jmap': 'a1',
        },
        username: 'user@example.org',
      }),
    );
    expect(
      await discoverSession(
        SYNTHETIC_SERVER_ORIGIN,
        SYNTHETIC_API_KEY,
        fallbackFromAccountNameFetch,
      ),
    ).toEqual({
      ok: true,
      value: {
        accountDomain: 'example.org',
        apiUrl: SYNTHETIC_API_URL,
      },
    });
  });

  it.each([
    {
      label: 'non-string username and missing account name',
      payload: {
        accounts: {
          a1: {
            accountCapabilities: {
              'urn:stalwart:jmap': {},
            },
          },
        },
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {
          'urn:stalwart:jmap': 'a1',
        },
        username: 42,
      },
    },
    {
      label: 'leading @ and invalid domain in username',
      payload: {
        accounts: {
          a1: {
            accountCapabilities: {
              'urn:stalwart:jmap': {},
            },
            name: '@example.com',
          },
        },
        apiUrl: SYNTHETIC_API_URL,
        capabilities: {
          'urn:ietf:params:jmap:core': {},
        },
        primaryAccounts: {
          'urn:stalwart:jmap': 'a1',
        },
        username: 'user@bad_domain',
      },
    },
  ])('discovers session without accountDomain when $label', async ({ payload }) => {
    const fetchSpy = vi.fn<FetchFn>(async () => createJsonResponse(payload));
    expect(await discoverSession(SYNTHETIC_SERVER_ORIGIN, SYNTHETIC_API_KEY, fetchSpy)).toEqual({
      ok: true,
      value: {
        apiUrl: SYNTHETIC_API_URL,
      },
    });
  });
});

describe('createMaskedEmail', () => {
  it('sends x:MaskedEmail/set omitting empty optional fields and parses created.m1.email', async () => {
    const input: ValidatedCreateInput = {
      description: 'shop.example.org',
      emailPrefix: 'shopexampleorg',
      forDomain: 'https://shop.example.org',
    };
    const fetchSpy = vi.fn<FetchFn>(async (url, init) => {
      expect(url).toBe(SYNTHETIC_API_URL);
      expect(init.method).toBe('POST');
      expect(init.redirect).toBe('error');
      const parsedBody = JSON.parse(String(init.body));
      expect(parsedBody).toEqual({
        methodCalls: [
          [
            'x:MaskedEmail/set',
            {
              create: {
                m1: {
                  createdBy: CREATED_BY_CLIENT,
                  description: 'shop.example.org',
                  emailPrefix: 'shopexampleorg',
                  enable: true,
                  forDomain: 'https://shop.example.org',
                },
              },
            },
            'c1',
          ],
        ],
        using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
      });
      return createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: {
                m1: {
                  email: SYNTHETIC_MASKED_EMAIL,
                },
              },
            },
            'c1',
          ],
        ],
      });
    });

    const result = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, input, fetchSpy);
    expect(result).toEqual({
      ok: true,
      value: {
        email: SYNTHETIC_MASKED_EMAIL,
      },
    });
  });

  it('preserves valid server-returned expiresAt and ignores malformed expiresAt', async () => {
    const withValidExpiryFetch = vi.fn<FetchFn>(async () =>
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

    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, withValidExpiryFetch),
    ).toEqual({
      ok: true,
      value: {
        email: SYNTHETIC_MASKED_EMAIL,
        expiresAt: '1970-01-01T01:00:00Z',
      },
    });

    const withInvalidExpiryFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: {
                m1: {
                  email: SYNTHETIC_MASKED_EMAIL,
                  expiresAt: 'invalid-date',
                },
              },
            },
            'c1',
          ],
        ],
      }),
    );

    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, withInvalidExpiryFetch),
    ).toEqual({
      ok: true,
      value: {
        email: SYNTHETIC_MASKED_EMAIL,
      },
    });
  });

  it('rejects clipboard-injection email returned by compromised server', async () => {
    const fetchSpy = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: {
                m1: {
                  email: 'alias@example.com\nmalicious-command',
                },
              },
            },
            'c1',
          ],
        ],
      }),
    );

    const result = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, fetchSpy);
    expect(result).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });
  });

  it.each([
    { expectedCode: 'unauthorized', status: 401 },
    { expectedCode: 'unauthorized', status: 403 },
    { expectedCode: 'http_error', status: 429 },
    { expectedCode: 'http_error', status: 500 },
  ])('maps HTTP $status into $expectedCode', async ({ expectedCode, status }) => {
    const fetchSpy = vi.fn<FetchFn>(async () => createJsonResponse({ error: 'denied' }, status));
    const result = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, fetchSpy);
    expect(result).toEqual({
      error: {
        code: expectedCode,
        ...(expectedCode === 'http_error' ? { detail: `HTTP ${status}` } : {}),
        status,
      },
      ok: false,
    });
  });

  it('handles JMAP notCreated.m1 and method-level error without leaking API key', async () => {
    const notCreatedFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              notCreated: {
                m1: {
                  description: `Denied for ${SYNTHETIC_API_KEY}`,
                  type: 'forbidden',
                },
              },
            },
            'c1',
          ],
        ],
      }),
    );
    const res1 = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, notCreatedFetch);
    expect(res1).toEqual({
      error: { code: 'method_failed', detail: 'forbidden: Denied for [REDACTED]' },
      ok: false,
    });

    const methodErrFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        methodResponses: [
          ['error', { description: 'Unsupported capability', type: 'unknownMethod' }, 'c1'],
        ],
      }),
    );
    const res2 = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, methodErrFetch);
    expect(res2).toEqual({
      error: { code: 'method_failed', detail: 'unknownMethod: Unsupported capability' },
      ok: false,
    });

    const noisyDetail = `Line1\nLine2\t${SYNTHETIC_API_KEY} ${'x'.repeat(300)}`;
    const noisyErrFetch = vi.fn<FetchFn>(async () =>
      createJsonResponse({
        methodResponses: [['error', { description: noisyDetail, type: 'serverFail' }, 'c1']],
      }),
    );
    const res3 = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, noisyErrFetch);
    expect(res3.ok).toBe(false);
    const errDetail = res3.ok ? '' : (res3.error.detail ?? '');
    expect(errDetail.length).toBeLessThanOrEqual(200);
    expect(errDetail).not.toContain('\n');
    expect(errDetail).not.toContain('\t');
    expect(errDetail).not.toContain(SYNTHETIC_API_KEY);
  });

  it('handles malformed JSON, network failures with secret redaction, and AbortError timeouts', async () => {
    const malformedFetch = vi.fn<FetchFn>(async () => createJsonResponse('{broken-json', 200));
    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, malformedFetch),
    ).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });

    const netFetch = vi.fn<FetchFn>(async () => {
      throw new Error(`Connection failed with token ${SYNTHETIC_API_KEY}`);
    });
    const netResult = await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, netFetch);
    expect(netResult).toEqual({
      error: { code: 'network_error', detail: 'Connection failed with token [REDACTED]' },
      ok: false,
    });

    const abortFetch = vi.fn<FetchFn>(async () => {
      throw new DOMException('Aborted', 'AbortError');
    });
    expect(await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, abortFetch)).toEqual({
      error: { code: 'timeout' },
      ok: false,
    });

    const plainAbortErr = new Error('Timed out');
    plainAbortErr.name = 'AbortError';
    const plainAbortFetch = vi.fn<FetchFn>(async () => {
      throw plainAbortErr;
    });
    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, plainAbortFetch),
    ).toEqual({
      error: { code: 'timeout' },
      ok: false,
    });

    const domNetworkErrFetch = vi.fn<FetchFn>(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError');
    });
    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, domNetworkErrFetch),
    ).toEqual({
      error: { code: 'network_error', detail: 'Not allowed' },
      ok: false,
    });

    const nonErrorThrowFetch = vi.fn<FetchFn>(async () => {
      throw 'socket reset';
    });
    expect(
      await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, nonErrorThrowFetch),
    ).toEqual({
      error: { code: 'network_error', detail: 'Network failure' },
      ok: false,
    });
  });

  it('sends emailDomain and expiresAt when specified and ignores blank expiresAt', async () => {
    const fetchSpy = vi.fn<FetchFn>(async (_url, init) => {
      const parsedBody = JSON.parse(String(init.body));
      expect(parsedBody).toEqual({
        methodCalls: [
          [
            'x:MaskedEmail/set',
            {
              create: {
                m1: {
                  createdBy: CREATED_BY_CLIENT,
                  emailDomain: 'alias.example.org',
                  enable: true,
                  expiresAt: '1970-01-01T01:00:00Z',
                },
              },
            },
            'c1',
          ],
        ],
        using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
      });
      return createJsonResponse({
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: {
                m1: {
                  email: SYNTHETIC_MASKED_EMAIL,
                  expiresAt: '   ',
                },
              },
            },
            'c1',
          ],
        ],
      });
    });

    expect(
      await createMaskedEmail(
        SYNTHETIC_API_URL,
        SYNTHETIC_API_KEY,
        {
          emailDomain: 'alias.example.org',
          expiresAt: '1970-01-01T01:00:00Z',
        },
        fetchSpy,
      ),
    ).toEqual({
      ok: true,
      value: {
        email: SYNTHETIC_MASKED_EMAIL,
      },
    });
  });

  it.each([
    {
      expectedDetail: 'unknownError',
      payload: {
        methodResponses: [['error', {}, 'c1']],
      },
    },
    {
      expectedDetail: 'forbidden',
      payload: {
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              notCreated: {
                m1: {
                  description: '   ',
                  type: 'forbidden',
                },
              },
            },
            'c1',
          ],
        ],
      },
    },
  ])(
    'formats method error details cleanly without description: $expectedDetail',
    async ({ expectedDetail, payload }) => {
      const fetchSpy = vi.fn<FetchFn>(async () => createJsonResponse(payload));
      expect(await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, fetchSpy)).toEqual({
        error: { code: 'method_failed', detail: expectedDetail },
        ok: false,
      });
    },
  );

  it.each([
    {
      label: 'non-object notCreated.m1 and missing created',
      payload: {
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              notCreated: { m1: 'not-an-object' },
            },
            'c1',
          ],
        ],
      },
    },
    {
      label: 'missing created.m1 object',
      payload: {
        methodResponses: [
          [
            'x:MaskedEmail/set',
            {
              created: { m1: 'not-an-object' },
            },
            'c1',
          ],
        ],
      },
    },
    {
      label: 'non-array methodResponses',
      payload: {
        methodResponses: {},
      },
    },
    {
      label: 'no matching c1 x:MaskedEmail/set response after skipping invalid entries',
      payload: {
        methodResponses: [
          'not-tuple',
          ['only', 'two'],
          ['x:MaskedEmail/set', {}, 'c2'],
          ['x:MaskedEmail/set', 'not-obj', 'c1'],
          ['Email/get', {}, 'c1'],
        ],
      },
    },
  ])('returns invalid_payload on malformed JMAP response: $label', async ({ payload }) => {
    const fetchSpy = vi.fn<FetchFn>(async () => createJsonResponse(payload));
    expect(await createMaskedEmail(SYNTHETIC_API_URL, SYNTHETIC_API_KEY, {}, fetchSpy)).toEqual({
      error: { code: 'invalid_payload' },
      ok: false,
    });
  });
});
