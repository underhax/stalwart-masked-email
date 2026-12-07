import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampDurationInputValue,
  extractTabDefaults,
  formatAddressPreview,
  formatDisplayOrigin,
  formatLocalExpirationWithOffset,
  matchesTabDomain,
  normalizeServerOrigin,
  parseDurationField,
  parseExpirationDuration,
  validateApiKey,
  validateDescription,
  validateEmailDomain,
  validateEmailPrefix,
  validateExpirationInputs,
  validateForDomain,
  validateGeneratedEmail,
  validateSameOriginApiUrl,
} from '../src/core/validation.ts';
import { SYNTHETIC_API_KEY, SYNTHETIC_SERVER_ORIGIN } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('normalizeServerOrigin', () => {
  it.each([
    { expected: 'https://mail.example.com', input: 'https://mail.example.com' },
    { expected: 'https://mail.example.com', input: '  https://MAIL.EXAMPLE.COM/  ' },
    { expected: 'https://mail.example.com:8443', input: 'https://mail.example.com:8443/' },
  ])('normalizes valid origin $input', ({ expected, input }) => {
    const result = normalizeServerOrigin(input);
    expect(result).toEqual({ ok: true, value: expected });
  });

  it.each([
    '',
    '   ',
    'not a url',
    'http://mail.example.com',
    'https://user:pass@mail.example.com',
    'https://mail.example.com/jmap',
    'https://mail.example.com/?a=1',
    'https://mail.example.com/#frag',
    'https://mail.example.com.',
  ])('rejects invalid server URL %s', (input) => {
    const result = normalizeServerOrigin(input);
    expect(result).toEqual({ error: { code: 'server_url_invalid' }, ok: false });
  });
});

describe('validateApiKey', () => {
  it('accepts trimmed printable ASCII keys', () => {
    expect(validateApiKey(`  ${SYNTHETIC_API_KEY}  `)).toEqual({
      ok: true,
      value: SYNTHETIC_API_KEY,
    });
  });

  it('rejects empty key as missing', () => {
    expect(validateApiKey('   ')).toEqual({
      error: { code: 'api_key_missing' },
      ok: false,
    });
  });

  it.each(['API_bad key', 'API_line\nbreak', 'API_tab\tchar', 'A'.repeat(513)])(
    'rejects malformed API key %s',
    (raw) => {
      expect(validateApiKey(raw)).toEqual({
        error: { code: 'api_key_invalid' },
        ok: false,
      });
    },
  );
});

describe('validateSameOriginApiUrl', () => {
  it('accepts matching origin over https', () => {
    expect(
      validateSameOriginApiUrl('https://mail.example.com/jmap/', SYNTHETIC_SERVER_ORIGIN),
    ).toEqual({
      ok: true,
      value: 'https://mail.example.com/jmap/',
    });
  });

  it.each([
    'http://mail.example.com/jmap/',
    'https://other.example.org/jmap/',
    'https://mail.example.com:8443/jmap/',
    'https://user:pass@mail.example.com/jmap/',
    'invalid-url',
  ])('rejects cross-origin or insecure apiUrl %s', (rawApiUrl) => {
    expect(validateSameOriginApiUrl(rawApiUrl, SYNTHETIC_SERVER_ORIGIN)).toEqual({
      error: { code: 'api_url_cross_origin' },
      ok: false,
    });
  });
});

describe('extractTabDefaults', () => {
  it.each([
    {
      description: 'shop.example.org',
      emailPrefix: 'shopexampleorg',
      forDomain: 'https://www.shop.example.org',
      url: 'https://www.shop.example.org/signup?ref=1',
    },
    {
      description: 'app.my-service.example.net',
      emailPrefix: 'appmy_serviceexamplenet',
      forDomain: 'https://app.my-service.example.net',
      url: 'https://APP.MY-SERVICE.EXAMPLE.NET/login',
    },
    {
      description: `${'a'.repeat(55)}.example.com`,
      emailPrefix: `${'a'.repeat(55)}examplecom`.slice(0, 64),
      forDomain: `https://${'a'.repeat(55)}.example.com`,
      url: `https://${'a'.repeat(55)}.example.com/path`,
    },
    {
      description: '192.0.2.1',
      emailPrefix: '192021',
      forDomain: 'http://192.0.2.1:8080',
      url: 'http://192.0.2.1:8080/portal',
    },
  ])('extracts defaults from $url', ({ description, emailPrefix, forDomain, url }) => {
    expect(extractTabDefaults(url)).toEqual({
      description,
      emailPrefix,
      forDomain,
    });
  });

  it('strips leading underscores from derived prefix', () => {
    expect(extractTabDefaults('https://-bad.example.com')).toEqual({
      description: '-bad.example.com',
      emailPrefix: 'badexamplecom',
      forDomain: 'https://-bad.example.com',
    });
  });

  it.each([
    undefined,
    'about:blank',
    'moz-extension://uuid/popup.html',
    'file:///tmp/test.html',
    'data:text/plain,hi',
    ':::invalid',
  ])('returns empty defaults for unsupported URL %s', (url) => {
    expect(extractTabDefaults(url)).toEqual({
      description: '',
      emailPrefix: '',
      forDomain: '',
    });
  });
});

describe('validateEmailPrefix', () => {
  it.each([
    { expected: undefined, input: '' },
    { expected: undefined, input: '   ' },
    { expected: 'a', input: 'a' },
    { expected: 'a'.repeat(64), input: 'a'.repeat(64) },
    { expected: 'shop_example_01', input: 'shop_example_01' },
  ])('accepts valid emailPrefix "$input"', ({ expected, input }) => {
    expect(validateEmailPrefix(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    '_leading',
    'a'.repeat(65),
    'UpperCase',
    'has.dot',
    'has-hyphen',
    'with space',
    'юникод',
  ])('rejects invalid emailPrefix %s', (input) => {
    expect(validateEmailPrefix(input)).toEqual({
      error: { code: 'email_prefix_invalid' },
      ok: false,
    });
  });
});

describe('validateEmailDomain', () => {
  it.each([
    { expected: undefined, input: '' },
    { expected: 'example.com', input: ' EXAMPLE.COM ' },
    { expected: 'sub.mail.example.org', input: 'sub.mail.example.org' },
  ])('accepts valid domain "$input"', ({ expected, input }) => {
    expect(validateEmailDomain(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    'localhost',
    'https://example.com',
    'example.com/path',
    'example.com:443',
    '-bad.example.com',
    'bad-.example.com',
    'example.123',
    '192.0.2.1',
    `${'a'.repeat(64)}.example.com`,
  ])('rejects invalid domain %s', (input) => {
    expect(validateEmailDomain(input)).toEqual({
      error: { code: 'email_domain_invalid' },
      ok: false,
    });
  });
});

describe('validateForDomain and validateDescription', () => {
  it('strips path, query, and hash from forDomain to origin', () => {
    expect(validateForDomain('https://shop.example.org/reset?token=secret#step')).toEqual({
      ok: true,
      value: 'https://shop.example.org',
    });
    expect(validateForDomain('')).toEqual({ ok: true, value: undefined });
  });

  it.each(['ftp://example.com', 'https://user:pass@example.com', 'not-a-url'])(
    'rejects invalid forDomain %s',
    (input) => {
      expect(validateForDomain(input)).toEqual({
        error: { code: 'for_domain_invalid' },
        ok: false,
      });
    },
  );

  it('validates description boundaries and rejects control chars', () => {
    expect(validateDescription('  shop.example.org  ')).toEqual({
      ok: true,
      value: 'shop.example.org',
    });
    expect(validateDescription('   ')).toEqual({ ok: true, value: undefined });
    expect(validateDescription('a'.repeat(257))).toEqual({
      error: { code: 'description_invalid' },
      ok: false,
    });
    expect(validateDescription('bad\nline')).toEqual({
      error: { code: 'description_invalid' },
      ok: false,
    });
  });
});

describe('clampDurationInputValue, parseDurationField, parseExpirationDuration, validateExpirationInputs, and formatLocalExpirationWithOffset', () => {
  it.each([
    { expected: '', max: 23, raw: '' },
    { expected: '0', max: 23, raw: '00' },
    { expected: '5', max: 23, raw: '05' },
    { expected: '23', max: 23, raw: '99' },
    { expected: '59', max: 59, raw: '75' },
    { expected: '3650', max: 3650, raw: '9999' },
    { expected: '12', max: 59, raw: '-1e2' },
    { expected: '', max: 23, raw: 'abc' },
  ])('clamps duration input "$raw" (max=$max)', ({ expected, max, raw }) => {
    expect(clampDurationInputValue(raw, max)).toBe(expected);
  });

  it.each([
    { expected: 0, max: 3650, raw: '' },
    { expected: 0, max: 3650, raw: '  ' },
    { expected: 15, max: 59, raw: '15' },
    { expected: 3650, max: 3650, raw: '3650' },
    { expected: null, max: 59, raw: '60' },
    { expected: null, max: 23, raw: '-1' },
    { expected: null, max: 23, raw: '1.5' },
    { expected: null, max: 23, raw: 'abc' },
  ])('parses duration field "$raw" (max=$max)', ({ expected, max, raw }) => {
    expect(parseDurationField(raw, max)).toBe(expected);
  });

  it('parses duration fields as a combined object and rejects any invalid field', () => {
    expect(parseExpirationDuration('1', '2', '30')).toEqual({
      days: 1,
      hours: 2,
      minutes: 30,
    });
    expect(parseExpirationDuration('3651', '0', '0')).toBeNull();
    expect(parseExpirationDuration('0', '24', '0')).toBeNull();
    expect(parseExpirationDuration('0', '0', '60')).toBeNull();
  });

  it.each<{
    daysRaw: string;
    expected: string | undefined;
    hoursRaw: string;
    minutesRaw: string;
  }>([
    { daysRaw: '0', expected: undefined, hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '', expected: undefined, hoursRaw: ' ', minutesRaw: '0' },
    { daysRaw: '0', expected: '1970-01-01T00:15:00Z', hoursRaw: '0', minutesRaw: '15' },
    { daysRaw: '0', expected: '1970-01-01T01:00:00Z', hoursRaw: '1', minutesRaw: '0' },
    { daysRaw: '1', expected: '1970-01-02T00:00:00Z', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '7', expected: '1970-01-08T00:00:00Z', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '30', expected: '1970-01-31T00:00:00Z', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '1', expected: '1970-01-02T12:30:00Z', hoursRaw: '12', minutesRaw: '30' },
  ])(
    'computes UTC ISO-8601 for $daysRaw/$hoursRaw/$minutesRaw',
    ({ daysRaw, expected, hoursRaw, minutesRaw }) => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      expect(validateExpirationInputs(daysRaw, hoursRaw, minutesRaw, Date.now())).toEqual({
        ok: true,
        value: expected,
      });
    },
  );

  it.each<{ daysRaw: string; hoursRaw: string; minutesRaw: string }>([
    { daysRaw: '-1', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '3651', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '0', hoursRaw: '24', minutesRaw: '0' },
    { daysRaw: '0', hoursRaw: '0', minutesRaw: '60' },
    { daysRaw: '1.5', hoursRaw: '0', minutesRaw: '0' },
    { daysRaw: '0', hoursRaw: 'abc', minutesRaw: '0' },
    { daysRaw: '0', hoursRaw: '0', minutesRaw: '99' },
  ])('rejects out-of-range duration inputs %j', ({ daysRaw, hoursRaw, minutesRaw }) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    expect(validateExpirationInputs(daysRaw, hoursRaw, minutesRaw, Date.now())).toEqual({
      error: { code: 'expiration_invalid' },
      ok: false,
    });
  });

  it('formats local expiration with explicit UTC offset and rejects invalid timestamps', () => {
    expect(formatLocalExpirationWithOffset('')).toBeNull();
    expect(formatLocalExpirationWithOffset('not-a-date')).toBeNull();
    expect(formatLocalExpirationWithOffset('1970-01-01T01:15:00Z')).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \(UTC(?:[+-]\d{1,2}(?::\d{2})?)?\)$/u,
    );

    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValueOnce(0);
    expect(formatLocalExpirationWithOffset('1970-01-01T01:15:00Z')).toMatch(/\(UTC\)$/u);

    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValueOnce(-120);
    expect(formatLocalExpirationWithOffset('1970-01-01T01:15:00Z')).toMatch(/\(UTC\+2\)$/u);

    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValueOnce(240);
    expect(formatLocalExpirationWithOffset('1970-01-01T01:15:00Z')).toMatch(/\(UTC-4\)$/u);

    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValueOnce(-330);
    expect(formatLocalExpirationWithOffset('1970-01-01T01:15:00Z')).toMatch(/\(UTC\+5:30\)$/u);
  });
});

describe('validateGeneratedEmail and formatAddressPreview', () => {
  it('accepts valid email and rejects clipboard injection payloads', () => {
    expect(validateGeneratedEmail('shopexampleorg.abc123@example.com')).toEqual({
      ok: true,
      value: 'shopexampleorg.abc123@example.com',
    });
  });

  it.each([
    null,
    42,
    'bad',
    'user@example.com\nrm -rf /',
    'bad space@example.com',
    '`id`@example.com',
    '$HOME@example.com',
    'a|b@example.com',
    'a@invalid',
  ])('rejects unsafe generated email %s', (candidate) => {
    expect(validateGeneratedEmail(candidate)).toEqual({
      error: { code: 'generated_email_invalid' },
      ok: false,
    });
  });

  it('formats live preview for custom and empty prefix/domain', () => {
    expect(formatAddressPreview('shop', 'example.org')).toBe('shop.<code16>@example.org');
    expect(formatAddressPreview('', '')).toBe('<random16>.<code16>@account-default');
  });
});

describe('matchesTabDomain and formatDisplayOrigin', () => {
  it.each([
    {
      expected: true,
      storedForDomain: 'https://www.example.com',
      tabUrl: 'https://www.example.com/account',
    },
    {
      expected: true,
      storedForDomain: 'https://www.example.com',
      tabUrl: 'https://example.com/signup',
    },
    {
      expected: true,
      storedForDomain: 'http://example.com',
      tabUrl: 'http://www.example.com/login',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'http://www.example.com/login',
    },
    {
      expected: false,
      storedForDomain: 'http://example.com',
      tabUrl: 'https://example.com/login',
    },
    {
      expected: true,
      storedForDomain: 'https://www.example.com',
      tabUrl: 'https://auth.example.com/oauth',
    },
    {
      expected: true,
      storedForDomain: 'https://shop.example.org',
      tabUrl: 'https://id.eu.shop.example.org/register',
    },
    {
      expected: true,
      storedForDomain: 'https://auth.example.com',
      tabUrl: 'https://example.com/dashboard',
    },
    {
      expected: true,
      storedForDomain: 'http://192.0.2.1:8080',
      tabUrl: 'http://192.0.2.1:9090/login',
    },
    {
      expected: true,
      storedForDomain: 'https://[::1]:8443',
      tabUrl: 'https://[::1]/app',
    },
    {
      expected: false,
      storedForDomain: 'https://tenant-a.hosting.example',
      tabUrl: 'https://tenant-b.hosting.example/login',
    },
    {
      expected: false,
      storedForDomain: 'https://signup.example.com',
      tabUrl: 'https://app.example.com/home',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'https://badexample.com/login',
    },
    {
      expected: false,
      storedForDomain: 'https://www.com',
      tabUrl: 'https://example.com',
    },
    {
      expected: true,
      storedForDomain: 'https://example.com',
      tabUrl: 'https://example.com./signup',
    },
    {
      expected: false,
      storedForDomain: 'http://192.0.2.1',
      tabUrl: 'http://192.0.2.2',
    },
    {
      expected: false,
      storedForDomain: 'http://192.0.2.1',
      tabUrl: 'http://example.com',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'https://[::1]',
    },
    {
      expected: false,
      storedForDomain: 'http://localhost',
      tabUrl: 'http://example.com',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'https://localhost',
    },
    {
      expected: false,
      storedForDomain: 'http://192.0.2.1',
      tabUrl: 'http://1.192.0.2.1',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'about:newtab',
    },
    {
      expected: false,
      storedForDomain: undefined,
      tabUrl: 'https://example.com',
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: undefined,
    },
    {
      expected: false,
      storedForDomain: 'https://example.com',
      tabUrl: 'https://.',
    },
  ])(
    'evaluates matchesTabDomain($tabUrl, $storedForDomain) => $expected',
    ({ expected, storedForDomain, tabUrl }) => {
      expect(matchesTabDomain(tabUrl, storedForDomain)).toBe(expected);
    },
  );

  it('formats display origin without scheme or leading www.', () => {
    expect(formatDisplayOrigin('https://www.shop.example.org:8443')).toBe('shop.example.org');
    expect(formatDisplayOrigin('http://example.com')).toBe('example.com');
    expect(formatDisplayOrigin('about:blank')).toBe('');
    expect(formatDisplayOrigin(undefined)).toBe('');
  });
});
