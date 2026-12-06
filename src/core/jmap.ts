import type {
  CreatedMaskedEmail,
  FetchFn,
  JmapError,
  JmapErrorCode,
  JmapSession,
  Result,
  ValidatedCreateInput,
} from './types.ts';
import {
  err,
  ok,
  validateEmailDomain,
  validateGeneratedEmail,
  validateSameOriginApiUrl,
} from './validation.ts';

const REQUEST_TIMEOUT_MS: number = 10_000;
const MAX_RESPONSE_BYTES: number = 65_536;
const MAX_ERROR_DETAIL_LENGTH: number = 200;
const JMAP_CORE_URN: string = 'urn:ietf:params:jmap:core';
const STALWART_JMAP_URN: string = 'urn:stalwart:jmap';
export const CREATED_BY_CLIENT: string = 'Firefox WebExtension: Stalwart Masked Email';
const BEARER_TOKEN_PATTERN: RegExp = /Bearer\s+[\x21-\x7E]+/giu;
const API_KEY_TOKEN_PATTERN: RegExp = /API_[A-Za-z0-9_-]+/gu;

function jmapErr(code: JmapErrorCode, detail?: string, status?: number): Result<never, JmapError> {
  if (detail !== undefined && status !== undefined) {
    return err({ code, detail, status });
  }
  if (detail !== undefined) {
    return err({ code, detail });
  }
  if (status !== undefined) {
    return err({ code, status });
  }
  return err({ code });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getOwnProperty(obj: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(obj, key)) {
    return undefined;
  }
  return obj[key];
}

/**
 * Redacts explicit credentials and token patterns before any error text reaches UI or logs.
 */
export function sanitizeSecret(message: string, apiKey: string): string {
  let clean: string = message
    .replaceAll(BEARER_TOKEN_PATTERN, 'Bearer [REDACTED]')
    .replaceAll(API_KEY_TOKEN_PATTERN, '[REDACTED]');
  if (apiKey.length > 0) {
    clean = clean.replaceAll(apiKey, '[REDACTED]');
  }
  return clean;
}

function stripControlChars(value: string): string {
  let clean: string = '';
  for (let i: number = 0; i < value.length; i += 1) {
    const code: number = value.charCodeAt(i);
    clean += code <= 0x1f || code === 0x7f ? ' ' : value.charAt(i);
  }
  return clean.trim();
}

function sanitizeErrorDetail(message: string, apiKey: string): string {
  const withoutSecret: string = sanitizeSecret(message, apiKey);
  return stripControlChars(withoutSecret).slice(0, MAX_ERROR_DETAIL_LENGTH);
}

function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) {
    return false;
  }
  const semicolonIndex: number = contentType.indexOf(';');
  const rawMime: string =
    semicolonIndex === -1 ? contentType : contentType.slice(0, semicolonIndex);
  const mimePart: string = rawMime.trim().toLowerCase();
  return mimePart === 'application/json' || mimePart.endsWith('+json');
}

async function readStreamText(
  body: ReadableStream<Uint8Array>,
  apiKey: string,
): Promise<Result<string, JmapError>> {
  const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes: number = 0;
  try {
    for (;;) {
      const step: ReadableStreamReadResult<Uint8Array> = await reader.read();
      if (step.done) {
        break;
      }
      totalBytes += step.value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        return jmapErr('response_too_large');
      }
      chunks.push(step.value);
    }
  } catch (readError: unknown) {
    const rawMsg: string = readError instanceof Error ? readError.message : 'Stream read error';
    return jmapErr('network_error', sanitizeErrorDetail(rawMsg, apiKey));
  }
  const merged: Uint8Array = new Uint8Array(totalBytes);
  let offset: number = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return ok(new TextDecoder().decode(merged));
}

async function readBoundedText(
  response: Response,
  apiKey: string,
): Promise<Result<string, JmapError>> {
  const rawLength: string | null = response.headers.get('content-length');
  if (rawLength !== null) {
    const parsedLength: number = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_RESPONSE_BYTES) {
      return jmapErr('response_too_large');
    }
  }
  if (response.body !== null) {
    return readStreamText(response.body, apiKey);
  }
  const text: string = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    return jmapErr('response_too_large');
  }
  return ok(text);
}

function mapHttpError(status: number): Result<never, JmapError> {
  if (status === 401 || status === 403) {
    return jmapErr('unauthorized', undefined, status);
  }
  return jmapErr('http_error', `HTTP ${String(status)}`, status);
}

async function fetchJsonBounded(
  url: string,
  init: RequestInit,
  apiKey: string,
  fetchFn: FetchFn,
): Promise<Result<Record<string, unknown>, JmapError>> {
  const controller: AbortController = new AbortController();
  const timerId: ReturnType<typeof setTimeout> = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response: Response = await fetchFn(url, {
      ...init,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) {
      return mapHttpError(response.status);
    }
    if (!isJsonContentType(response.headers.get('content-type'))) {
      return jmapErr('invalid_payload');
    }
    const textResult: Result<string, JmapError> = await readBoundedText(response, apiKey);
    if (!textResult.ok) {
      return textResult;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(textResult.value);
    } catch {
      return jmapErr('invalid_payload');
    }
    if (!isPlainRecord(parsed)) {
      return jmapErr('invalid_payload');
    }
    return ok(parsed);
  } catch (caught: unknown) {
    if (caught instanceof DOMException && caught.name === 'AbortError') {
      return jmapErr('timeout');
    }
    if (caught instanceof Error && caught.name === 'AbortError') {
      return jmapErr('timeout');
    }
    const rawMsg: string = caught instanceof Error ? caught.message : 'Network failure';
    return jmapErr('network_error', sanitizeErrorDetail(rawMsg, apiKey));
  } finally {
    clearTimeout(timerId);
  }
}

function hasStalwartCapability(sessionObj: Record<string, unknown>): {
  readonly accountEntry: Record<string, unknown> | undefined;
  readonly supported: boolean;
} {
  const capabilities: unknown = getOwnProperty(sessionObj, 'capabilities');
  if (!isPlainRecord(capabilities) || !Object.hasOwn(capabilities, JMAP_CORE_URN)) {
    return { accountEntry: undefined, supported: false };
  }
  const primaryAccounts: unknown = getOwnProperty(sessionObj, 'primaryAccounts');
  const accounts: unknown = getOwnProperty(sessionObj, 'accounts');
  if (isPlainRecord(primaryAccounts)) {
    const primaryId: unknown = getOwnProperty(primaryAccounts, STALWART_JMAP_URN);
    if (typeof primaryId === 'string' && primaryId.length > 0 && isPlainRecord(accounts)) {
      const accountEntry: unknown = getOwnProperty(accounts, primaryId);
      if (isPlainRecord(accountEntry)) {
        const accountCaps: unknown = getOwnProperty(accountEntry, 'accountCapabilities');
        if (isPlainRecord(accountCaps) && Object.hasOwn(accountCaps, STALWART_JMAP_URN)) {
          return { accountEntry, supported: true };
        }
      }
    }
  }
  if (Object.hasOwn(capabilities, STALWART_JMAP_URN)) {
    return { accountEntry: undefined, supported: true };
  }
  return { accountEntry: undefined, supported: false };
}

function extractDomainFromEmailString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const atIndex: number = raw.lastIndexOf('@');
  if (atIndex < 1) {
    return undefined;
  }
  const candidate: string = raw.slice(atIndex + 1);
  const checked: Result<string | undefined, unknown> = validateEmailDomain(candidate);
  return checked.ok ? checked.value : undefined;
}

function resolveAccountDomain(
  sessionObj: Record<string, unknown>,
  accountEntry: Record<string, unknown> | undefined,
): string | undefined {
  if (accountEntry !== undefined) {
    const fromName: string | undefined = extractDomainFromEmailString(
      getOwnProperty(accountEntry, 'name'),
    );
    if (fromName !== undefined) {
      return fromName;
    }
  }
  return extractDomainFromEmailString(getOwnProperty(sessionObj, 'username'));
}

export async function discoverSession(
  serverOrigin: string,
  apiKey: string,
  fetchFn: FetchFn,
): Promise<Result<JmapSession, JmapError>> {
  const sessionUrl: string = `${serverOrigin}/jmap/session`;
  const payloadResult: Result<Record<string, unknown>, JmapError> = await fetchJsonBounded(
    sessionUrl,
    {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      method: 'GET',
    },
    apiKey,
    fetchFn,
  );
  if (!payloadResult.ok) {
    return payloadResult;
  }
  const sessionObj: Record<string, unknown> = payloadResult.value;
  const capCheck: {
    readonly accountEntry: Record<string, unknown> | undefined;
    readonly supported: boolean;
  } = hasStalwartCapability(sessionObj);
  if (!capCheck.supported) {
    return jmapErr('capability_missing');
  }
  const rawApiUrl: unknown = getOwnProperty(sessionObj, 'apiUrl');
  if (typeof rawApiUrl !== 'string') {
    return jmapErr('invalid_payload');
  }
  const apiUrlCheck: Result<string, unknown> = validateSameOriginApiUrl(rawApiUrl, serverOrigin);
  if (!apiUrlCheck.ok) {
    return jmapErr('same_origin_violation');
  }
  const accountDomain: string | undefined = resolveAccountDomain(sessionObj, capCheck.accountEntry);
  if (accountDomain !== undefined) {
    return ok({ accountDomain, apiUrl: apiUrlCheck.value });
  }
  return ok({ apiUrl: apiUrlCheck.value });
}

interface MaskedEmailCreatePayload {
  readonly createdBy: string;
  readonly description?: string;
  readonly emailDomain?: string;
  readonly emailPrefix?: string;
  readonly enable: true;
  readonly expiresAt?: string;
  readonly forDomain?: string;
}

function buildCreateEntry(input: ValidatedCreateInput): MaskedEmailCreatePayload {
  return {
    createdBy: CREATED_BY_CLIENT,
    enable: true,
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.forDomain !== undefined ? { forDomain: input.forDomain } : {}),
    ...(input.emailPrefix !== undefined ? { emailPrefix: input.emailPrefix } : {}),
    ...(input.emailDomain !== undefined ? { emailDomain: input.emailDomain } : {}),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  };
}

function formatMethodFailure(errorObj: Record<string, unknown>, apiKey: string): string {
  const errType: unknown = getOwnProperty(errorObj, 'type');
  const errDesc: unknown = getOwnProperty(errorObj, 'description');
  const typeText: string =
    typeof errType === 'string' && errType.length > 0 ? errType : 'unknownError';
  if (typeof errDesc === 'string' && errDesc.trim().length > 0) {
    return sanitizeErrorDetail(`${typeText}: ${errDesc.trim()}`, apiKey);
  }
  return sanitizeErrorDetail(typeText, apiKey);
}

function parseMaskedEmailSetArgs(
  methodArgs: Record<string, unknown>,
  apiKey: string,
): Result<CreatedMaskedEmail, JmapError> {
  const notCreated: unknown = getOwnProperty(methodArgs, 'notCreated');
  if (isPlainRecord(notCreated)) {
    const m1Err: unknown = getOwnProperty(notCreated, 'm1');
    if (isPlainRecord(m1Err)) {
      return jmapErr('method_failed', formatMethodFailure(m1Err, apiKey));
    }
  }
  const created: unknown = getOwnProperty(methodArgs, 'created');
  if (!isPlainRecord(created)) {
    return jmapErr('invalid_payload');
  }
  const m1: unknown = getOwnProperty(created, 'm1');
  if (!isPlainRecord(m1)) {
    return jmapErr('invalid_payload');
  }
  const emailResult: Result<string, unknown> = validateGeneratedEmail(getOwnProperty(m1, 'email'));
  if (!emailResult.ok) {
    return jmapErr('invalid_payload');
  }
  const rawExpiresAt: unknown = getOwnProperty(m1, 'expiresAt');
  if (typeof rawExpiresAt === 'string') {
    const trimmedExpiresAt: string = rawExpiresAt.trim();
    if (trimmedExpiresAt.length > 0 && !Number.isNaN(Date.parse(trimmedExpiresAt))) {
      return ok({ email: emailResult.value, expiresAt: trimmedExpiresAt });
    }
  }
  return ok({ email: emailResult.value });
}

function parseMethodResponse(
  responseObj: Record<string, unknown>,
  apiKey: string,
): Result<CreatedMaskedEmail, JmapError> {
  const methodResponses: unknown = getOwnProperty(responseObj, 'methodResponses');
  if (!Array.isArray(methodResponses)) {
    return jmapErr('invalid_payload');
  }
  for (const item of methodResponses) {
    if (!Array.isArray(item) || item.length < 3 || item[2] !== 'c1' || !isPlainRecord(item[1])) {
      continue;
    }
    if (item[0] === 'error') {
      return jmapErr('method_failed', formatMethodFailure(item[1], apiKey));
    }
    if (item[0] === 'x:MaskedEmail/set') {
      return parseMaskedEmailSetArgs(item[1], apiKey);
    }
  }
  return jmapErr('invalid_payload');
}

export async function createMaskedEmail(
  apiUrl: string,
  apiKey: string,
  input: ValidatedCreateInput,
  fetchFn: FetchFn,
): Promise<Result<CreatedMaskedEmail, JmapError>> {
  const bodyPayload: Record<string, unknown> = {
    methodCalls: [
      [
        'x:MaskedEmail/set',
        {
          create: {
            m1: buildCreateEntry(input),
          },
        },
        'c1',
      ],
    ],
    using: [JMAP_CORE_URN, STALWART_JMAP_URN],
  };
  const payloadResult: Result<Record<string, unknown>, JmapError> = await fetchJsonBounded(
    apiUrl,
    {
      body: JSON.stringify(bodyPayload),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
    },
    apiKey,
    fetchFn,
  );
  if (!payloadResult.ok) {
    return payloadResult;
  }
  return parseMethodResponse(payloadResult.value, apiKey);
}
