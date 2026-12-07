import type {
  ExpirationDuration,
  Result,
  TabDefaults,
  ValidationError,
  ValidationErrorCode,
} from './types.ts';

const API_KEY_PATTERN: RegExp = /^[\x21-\x7E]{1,512}$/u;
const EMAIL_PREFIX_PATTERN: RegExp = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const DOMAIN_LABEL_PATTERN: RegExp = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const NUMERIC_TLD_PATTERN: RegExp = /^\d+$/u;
const NON_PREFIX_CHARS_PATTERN: RegExp = /[^a-z0-9_]/gu;
const LEADING_UNDERSCORES_PATTERN: RegExp = /^_+/u;
const LEADING_WWW_PATTERN: RegExp = /^www\./u;
const IPV4_HOST_PATTERN: RegExp = /^\d{1,3}(?:\.\d{1,3}){3}$/u;
const DIGITS_ONLY_PATTERN: RegExp = /^\d+$/u;
const NON_DIGITS_PATTERN: RegExp = /\D+/gu;
const GENERATED_EMAIL_PATTERN: RegExp =
  /^(?<local>[a-zA-Z0-9._+-]{1,64})@(?<domain>[^\s@]{1,253})$/u;

const MINUTE_MS: number = 60 * 1000;
const HOUR_MS: number = 60 * MINUTE_MS;
const DAY_MS: number = 24 * HOUR_MS;
export const MAX_EXPIRATION_DAYS: number = 3650;
export const MAX_EXPIRATION_HOURS: number = 23;
export const MAX_EXPIRATION_MINUTES: number = 59;
const MAX_EMAIL_LENGTH: number = 254;
const MAX_DOMAIN_LENGTH: number = 253;
const MAX_DESCRIPTION_LENGTH: number = 256;
const MAX_PREFIX_LENGTH: number = 64;

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { error, ok: false };
}

function validationErr(code: ValidationErrorCode): Result<never, ValidationError> {
  return err({ code });
}

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function normalizeServerOrigin(raw: string): Result<string, ValidationError> {
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) {
    return validationErr('server_url_invalid');
  }
  const parsed: URL | null = parseUrlSafe(trimmed);
  if (parsed === null) {
    return validationErr('server_url_invalid');
  }
  if (parsed.protocol !== 'https:') {
    return validationErr('server_url_invalid');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return validationErr('server_url_invalid');
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0 || parsed.pathname !== '/') {
    return validationErr('server_url_invalid');
  }
  if (parsed.hostname.length === 0 || parsed.hostname.endsWith('.')) {
    return validationErr('server_url_invalid');
  }
  return ok(parsed.origin);
}

export function validateApiKey(raw: string): Result<string, ValidationError> {
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) {
    return validationErr('api_key_missing');
  }
  if (!API_KEY_PATTERN.test(trimmed)) {
    return validationErr('api_key_invalid');
  }
  return ok(trimmed);
}

export function validateSameOriginApiUrl(
  rawApiUrl: string,
  serverOrigin: string,
): Result<string, ValidationError> {
  const trimmed: string = rawApiUrl.trim();
  const parsed: URL | null = parseUrlSafe(trimmed);
  if (parsed === null) {
    return validationErr('api_url_cross_origin');
  }
  if (parsed.protocol !== 'https:') {
    return validationErr('api_url_cross_origin');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return validationErr('api_url_cross_origin');
  }
  if (parsed.origin !== serverOrigin) {
    return validationErr('api_url_cross_origin');
  }
  return ok(parsed.href);
}

function buildPrefixFromHostname(hostname: string): string {
  const cleanedHost: string = hostname.toLowerCase().replace(LEADING_WWW_PATTERN, '');
  const collapsed: string = cleanedHost
    .replaceAll('.', '')
    .replaceAll('-', '_')
    .replace(NON_PREFIX_CHARS_PATTERN, '')
    .replace(LEADING_UNDERSCORES_PATTERN, '');
  return collapsed.slice(0, MAX_PREFIX_LENGTH);
}

export function extractTabDefaults(rawTabUrl: string | undefined): TabDefaults {
  if (rawTabUrl === undefined) {
    return { description: '', emailPrefix: '', forDomain: '' };
  }
  const parsed: URL | null = parseUrlSafe(rawTabUrl.trim());
  if (parsed === null) {
    return { description: '', emailPrefix: '', forDomain: '' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { description: '', emailPrefix: '', forDomain: '' };
  }
  const cleanHost: string = parsed.hostname
    .toLowerCase()
    .replace(LEADING_WWW_PATTERN, '')
    .slice(0, MAX_DESCRIPTION_LENGTH);
  return {
    description: cleanHost,
    emailPrefix: buildPrefixFromHostname(parsed.hostname),
    forDomain: parsed.origin,
  };
}

export function validateEmailPrefix(raw: string): Result<string | undefined, ValidationError> {
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) {
    return ok(undefined);
  }
  if (!EMAIL_PREFIX_PATTERN.test(trimmed)) {
    return validationErr('email_prefix_invalid');
  }
  return ok(trimmed);
}

export function validateEmailDomain(raw: string): Result<string | undefined, ValidationError> {
  const normalized: string = raw.trim().toLowerCase();
  if (normalized.length === 0) {
    return ok(undefined);
  }
  if (
    normalized.length > MAX_DOMAIN_LENGTH ||
    normalized.includes('://') ||
    normalized.includes('/') ||
    normalized.includes(':') ||
    IPV4_HOST_PATTERN.test(normalized)
  ) {
    return validationErr('email_domain_invalid');
  }
  const labels: readonly string[] = normalized.split('.');
  if (labels.length < 2) {
    return validationErr('email_domain_invalid');
  }
  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) {
      return validationErr('email_domain_invalid');
    }
  }
  const tld: string | undefined = labels.at(-1);
  if (tld === undefined || NUMERIC_TLD_PATTERN.test(tld)) {
    return validationErr('email_domain_invalid');
  }
  return ok(normalized);
}

export function validateForDomain(raw: string): Result<string | undefined, ValidationError> {
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) {
    return ok(undefined);
  }
  const parsed: URL | null = parseUrlSafe(trimmed);
  if (parsed === null) {
    return validationErr('for_domain_invalid');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return validationErr('for_domain_invalid');
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return validationErr('for_domain_invalid');
  }
  return ok(parsed.origin);
}

function hasControlChar(value: string): boolean {
  for (let i: number = 0; i < value.length; i += 1) {
    const code: number = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function validateDescription(raw: string): Result<string | undefined, ValidationError> {
  const trimmed: string = raw.trim();
  if (trimmed.length === 0) {
    return ok(undefined);
  }
  if (trimmed.length > MAX_DESCRIPTION_LENGTH || hasControlChar(trimmed)) {
    return validationErr('description_invalid');
  }
  return ok(trimmed);
}

function formatUtcIsoSeconds(timestampMs: number): string {
  const date: Date = new Date(timestampMs);
  return `${date.toISOString().slice(0, 19)}Z`;
}

export function parseDurationField(raw: string, max: number): number | null {
  const trimmed: string = raw.trim();
  if (trimmed.length > 0 && !DIGITS_ONLY_PATTERN.test(trimmed)) {
    return null;
  }
  const value: number = trimmed.length === 0 ? 0 : Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    return null;
  }
  return value;
}

export function parseExpirationDuration(
  daysRaw: string,
  hoursRaw: string,
  minutesRaw: string,
): ExpirationDuration | null {
  const days: number | null = parseDurationField(daysRaw, MAX_EXPIRATION_DAYS);
  const hours: number | null = parseDurationField(hoursRaw, MAX_EXPIRATION_HOURS);
  const minutes: number | null = parseDurationField(minutesRaw, MAX_EXPIRATION_MINUTES);
  if (days === null || hours === null || minutes === null) {
    return null;
  }
  return { days, hours, minutes };
}

export function validateExpirationInputs(
  daysRaw: string,
  hoursRaw: string,
  minutesRaw: string,
  nowMs: number,
): Result<string | undefined, ValidationError> {
  const duration: ExpirationDuration | null = parseExpirationDuration(
    daysRaw,
    hoursRaw,
    minutesRaw,
  );
  if (duration === null) {
    return validationErr('expiration_invalid');
  }
  const offsetMs: number =
    duration.days * DAY_MS + duration.hours * HOUR_MS + duration.minutes * MINUTE_MS;
  if (offsetMs === 0) {
    return ok(undefined);
  }
  return ok(formatUtcIsoSeconds(nowMs + offsetMs));
}

export function clampDurationInputValue(raw: string, max: number): string {
  const digitsOnly: string = raw.replace(NON_DIGITS_PATTERN, '');
  if (digitsOnly.length === 0) {
    return '';
  }
  const parsed: number = Number(digitsOnly);
  if (!Number.isSafeInteger(parsed) || parsed > max) {
    return String(max);
  }
  return String(parsed);
}

function formatUtcOffsetLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) {
    return 'UTC';
  }
  const sign: string = offsetMinutes > 0 ? '+' : '-';
  const absMinutes: number = Math.abs(offsetMinutes);
  const hours: number = Math.floor(absMinutes / 60);
  const mins: number = absMinutes % 60;
  if (mins === 0) {
    return `UTC${sign}${String(hours)}`;
  }
  return `UTC${sign}${String(hours)}:${String(mins).padStart(2, '0')}`;
}

export function formatLocalExpirationWithOffset(isoUtc: string): string | null {
  const trimmed: string = isoUtc.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsedMs: number = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    return null;
  }
  const target: Date = new Date(parsedMs);
  const year: string = String(target.getFullYear()).padStart(4, '0');
  const month: string = String(target.getMonth() + 1).padStart(2, '0');
  const day: string = String(target.getDate()).padStart(2, '0');
  const hour: string = String(target.getHours()).padStart(2, '0');
  const minute: string = String(target.getMinutes()).padStart(2, '0');
  const zoneLabel: string = formatUtcOffsetLabel(-target.getTimezoneOffset());
  return `${year}-${month}-${day} ${hour}:${minute} (${zoneLabel})`;
}

function readOwnGroup(groups: Record<string, string> | undefined, key: string): string | undefined {
  if (groups === undefined || !Object.hasOwn(groups, key)) {
    return undefined;
  }
  return groups[key];
}

export function validateGeneratedEmail(raw: unknown): Result<string, ValidationError> {
  if (typeof raw !== 'string') {
    return validationErr('generated_email_invalid');
  }
  if (raw.length < 3 || raw.length > MAX_EMAIL_LENGTH || hasControlChar(raw)) {
    return validationErr('generated_email_invalid');
  }
  const match: RegExpExecArray | null = GENERATED_EMAIL_PATTERN.exec(raw);
  const domainPart: string | undefined = readOwnGroup(match?.groups, 'domain');
  if (domainPart === undefined) {
    return validationErr('generated_email_invalid');
  }
  const domainCheck: Result<string | undefined, ValidationError> = validateEmailDomain(domainPart);
  if (!domainCheck.ok || domainCheck.value === undefined) {
    return validationErr('generated_email_invalid');
  }
  return ok(raw);
}

export function formatAddressPreview(prefix: string, domain: string): string {
  const cleanPrefix: string = prefix.trim();
  const cleanDomain: string = domain.trim().toLowerCase();
  const domainLabel: string = cleanDomain.length > 0 ? cleanDomain : 'account-default';
  if (cleanPrefix.length === 0) {
    return `<random16>.<code16>@${domainLabel}`;
  }
  return `${cleanPrefix}.<code16>@${domainLabel}`;
}

function isIpLiteral(host: string): boolean {
  return IPV4_HOST_PATTERN.test(host) || host.startsWith('[') || host.includes(':');
}

interface NormalizedMatchHost {
  readonly host: string;
  readonly isIp: boolean;
  readonly protocol: string;
}

function extractNormalizedMatchHost(rawUrl: string | undefined): NormalizedMatchHost | null {
  if (rawUrl === undefined) {
    return null;
  }
  const parsed: URL | null = parseUrlSafe(rawUrl.trim());
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return null;
  }
  let host: string = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  if (host.length === 0) {
    return null;
  }
  const isIp: boolean = isIpLiteral(host);
  if (!isIp && host.startsWith('www.')) {
    const stripped: string = host.slice(4);
    if (stripped.includes('.')) {
      host = stripped;
    }
  }
  return { host, isIp, protocol: parsed.protocol };
}

export function matchesTabDomain(
  tabUrl: string | undefined,
  storedForDomain: string | undefined,
): boolean {
  const tabHost: NormalizedMatchHost | null = extractNormalizedMatchHost(tabUrl);
  const entryHost: NormalizedMatchHost | null = extractNormalizedMatchHost(storedForDomain);
  if (tabHost === null || entryHost === null || tabHost.protocol !== entryHost.protocol) {
    return false;
  }
  if (tabHost.host === entryHost.host) {
    return true;
  }
  if (tabHost.isIp || entryHost.isIp) {
    return false;
  }
  if (!tabHost.host.includes('.') || !entryHost.host.includes('.')) {
    return false;
  }
  return tabHost.host.endsWith(`.${entryHost.host}`) || entryHost.host.endsWith(`.${tabHost.host}`);
}

export function formatDisplayOrigin(rawOrigin: string | undefined): string {
  if (rawOrigin === undefined) {
    return '';
  }
  const parsed: URL | null = parseUrlSafe(rawOrigin.trim());
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return '';
  }
  return parsed.hostname.toLowerCase().replace(LEADING_WWW_PATTERN, '');
}
