const BEARER_HEADER_PATTERN: RegExp = /Bearer\s+[\x21-\x7E]+/giu;
const API_KEY_PATTERN: RegExp = /API_[A-Za-z0-9_-]+/gu;

export function redactSecrets(input: string, explicitSecret?: string): string {
  let sanitized: string = input
    .replaceAll(BEARER_HEADER_PATTERN, 'Bearer [REDACTED]')
    .replaceAll(API_KEY_PATTERN, '[REDACTED_API_KEY]');
  if (explicitSecret !== undefined && explicitSecret.length > 0) {
    sanitized = sanitized.replaceAll(explicitSecret, '[REDACTED_SECRET]');
  }
  return sanitized;
}

/**
 * Emits sanitized operational warnings exclusively through this module so secrets never reach logs.
 */
export function logSanitizedWarning(
  context: string,
  detail: string,
  explicitSecret?: string,
): void {
  const safeContext: string = redactSecrets(context, explicitSecret);
  const safeDetail: string = redactSecrets(detail, explicitSecret);
  console.warn(`[${safeContext}] ${safeDetail}`);
}
