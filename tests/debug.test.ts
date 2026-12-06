import { afterEach, describe, expect, it, vi } from 'vitest';
import { logSanitizedWarning, redactSecrets } from '../src/debug.ts';
import { SYNTHETIC_API_KEY } from './helpers.ts';

function noopWarn(): void {}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('debug secret redaction', () => {
  it('redacts Bearer tokens, API_ keys, and explicit secrets before console.warn', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(noopWarn);
    const message: string = `Bearer ${SYNTHETIC_API_KEY} failed with custom-secret-xyz`;

    expect(redactSecrets(message, 'custom-secret-xyz')).toBe(
      'Bearer [REDACTED] failed with [REDACTED_SECRET]',
    );

    logSanitizedWarning('jmap', message, 'custom-secret-xyz');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged: string = String(warnSpy.mock.calls[0]?.[0]);
    expect(logged).not.toContain(SYNTHETIC_API_KEY);
    expect(logged).not.toContain('custom-secret-xyz');
  });

  it('redacts API keys when explicitSecret is omitted or empty', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(noopWarn);
    const message: string = `Rejected token ${SYNTHETIC_API_KEY}`;

    expect(redactSecrets(message)).toBe('Rejected token [REDACTED_API_KEY]');
    expect(redactSecrets(message, '')).toBe('Rejected token [REDACTED_API_KEY]');

    logSanitizedWarning(`ctx ${SYNTHETIC_API_KEY}`, message);
    expect(warnSpy).toHaveBeenCalledWith(
      '[ctx [REDACTED_API_KEY]] Rejected token [REDACTED_API_KEY]',
    );
  });
});
