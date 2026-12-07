import type {
  ActiveTabContext,
  Result,
  SessionMaskedEmail,
  StorageError,
  StorageErrorCode,
  StoragePort,
  ValidationError,
} from './types.ts';
import {
  err,
  extractTabDefaults,
  matchesTabDomain,
  ok,
  validateApiKey,
  validateDescription,
  validateForDomain,
  validateGeneratedEmail,
} from './validation.ts';

export const SESSION_AUTH_STORAGE_KEY: string = 'stalwartSessionAuth';
export const SESSION_EMAILS_STORAGE_KEY: string = 'stalwartSessionEmails';
export const MAX_SESSION_EMAILS: number = 50;

interface OptionalFieldResult {
  readonly ok: boolean;
  readonly value?: string;
}

function storageErr(code: StorageErrorCode): Result<never, StorageError> {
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

function parseTimestampString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed: string = raw.trim();
  if (trimmed.length === 0 || Number.isNaN(Date.parse(trimmed))) {
    return undefined;
  }
  return trimmed;
}

function parseOptionalForDomain(raw: Record<string, unknown>): OptionalFieldResult {
  const rawValue: unknown = getOwnProperty(raw, 'forDomain');
  if (rawValue === undefined) {
    return { ok: true };
  }
  if (typeof rawValue !== 'string') {
    return { ok: false };
  }
  const check: Result<string | undefined, ValidationError> = validateForDomain(rawValue);
  if (!check.ok || check.value === undefined) {
    return { ok: false };
  }
  return { ok: true, value: check.value };
}

function parseOptionalDescription(raw: Record<string, unknown>): OptionalFieldResult {
  const rawValue: unknown = getOwnProperty(raw, 'description');
  if (rawValue === undefined) {
    return { ok: true };
  }
  if (typeof rawValue !== 'string') {
    return { ok: false };
  }
  const check: Result<string | undefined, ValidationError> = validateDescription(rawValue);
  if (!check.ok || check.value === undefined) {
    return { ok: false };
  }
  return { ok: true, value: check.value };
}

function parseOptionalExpiresAt(raw: Record<string, unknown>): OptionalFieldResult {
  const rawValue: unknown = getOwnProperty(raw, 'expiresAt');
  if (rawValue === undefined) {
    return { ok: true };
  }
  const parsed: string | undefined = parseTimestampString(rawValue);
  if (parsed === undefined) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

function parseSessionEmailEntry(raw: unknown): SessionMaskedEmail | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const emailCheck: Result<string, ValidationError> = validateGeneratedEmail(
    getOwnProperty(raw, 'email'),
  );
  const createdAt: string | undefined = parseTimestampString(getOwnProperty(raw, 'createdAt'));
  const incognito: unknown = getOwnProperty(raw, 'incognito');
  if (!emailCheck.ok || createdAt === undefined || typeof incognito !== 'boolean') {
    return null;
  }
  const forDomain: OptionalFieldResult = parseOptionalForDomain(raw);
  const description: OptionalFieldResult = parseOptionalDescription(raw);
  const expiresAt: OptionalFieldResult = parseOptionalExpiresAt(raw);
  if (!forDomain.ok || !description.ok || !expiresAt.ok) {
    return null;
  }
  return {
    createdAt,
    ...(description.value !== undefined ? { description: description.value } : {}),
    email: emailCheck.value,
    ...(expiresAt.value !== undefined ? { expiresAt: expiresAt.value } : {}),
    ...(forDomain.value !== undefined ? { forDomain: forDomain.value } : {}),
    incognito,
  };
}

function isExpiredEntry(entry: SessionMaskedEmail, nowMs: number): boolean {
  return entry.expiresAt !== undefined && Date.parse(entry.expiresAt) <= nowMs;
}

function serializeSessionEmail(entry: SessionMaskedEmail): Record<string, unknown> {
  return {
    createdAt: entry.createdAt,
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    email: entry.email,
    ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
    ...(entry.forDomain !== undefined ? { forDomain: entry.forDomain } : {}),
    incognito: entry.incognito,
  };
}

async function persistSessionEntries(
  entries: readonly SessionMaskedEmail[],
  sessionStorage: StoragePort,
): Promise<void> {
  if (entries.length === 0) {
    await sessionStorage.remove(SESSION_EMAILS_STORAGE_KEY);
    return;
  }
  await sessionStorage.set({
    [SESSION_EMAILS_STORAGE_KEY]: {
      entries: entries.map(serializeSessionEmail),
    },
  });
}

function parseAndPruneSessionEmails(
  raw: unknown,
  nowMs: number,
): {
  readonly entries: readonly SessionMaskedEmail[];
  readonly needsRewrite: boolean;
} {
  if (raw === undefined || raw === null) {
    return { entries: [], needsRewrite: false };
  }
  if (!isPlainRecord(raw)) {
    return { entries: [], needsRewrite: true };
  }
  const rawEntries: unknown = getOwnProperty(raw, 'entries');
  if (!Array.isArray(rawEntries)) {
    return { entries: [], needsRewrite: true };
  }
  const active: SessionMaskedEmail[] = [];
  let needsRewrite: boolean = false;
  for (const item of rawEntries) {
    const parsed: SessionMaskedEmail | null = parseSessionEmailEntry(item);
    if (parsed === null || isExpiredEntry(parsed, nowMs)) {
      needsRewrite = true;
      continue;
    }
    if (active.length >= MAX_SESSION_EMAILS) {
      needsRewrite = true;
      continue;
    }
    active.push(parsed);
  }
  return { entries: active, needsRewrite };
}

export async function loadSessionApiKey(
  sessionStorage: StoragePort,
): Promise<Result<string | null, StorageError>> {
  let raw: unknown;
  try {
    raw = await sessionStorage.get(SESSION_AUTH_STORAGE_KEY);
  } catch {
    return storageErr('storage_failure');
  }
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  if (!isPlainRecord(raw)) {
    return storageErr('corrupted');
  }
  const rawKey: unknown = getOwnProperty(raw, 'apiKey');
  if (typeof rawKey !== 'string') {
    return storageErr('corrupted');
  }
  const keyCheck: Result<string, ValidationError> = validateApiKey(rawKey);
  if (!keyCheck.ok) {
    return storageErr('corrupted');
  }
  return ok(keyCheck.value);
}

export async function saveSessionApiKey(
  apiKey: string,
  sessionStorage: StoragePort,
): Promise<Result<void, StorageError>> {
  const keyCheck: Result<string, ValidationError> = validateApiKey(apiKey);
  if (!keyCheck.ok) {
    return storageErr('corrupted');
  }
  try {
    await sessionStorage.set({
      [SESSION_AUTH_STORAGE_KEY]: { apiKey: keyCheck.value },
    });
    return ok(undefined);
  } catch {
    return storageErr('storage_failure');
  }
}

export async function clearSessionData(
  sessionStorage: StoragePort,
): Promise<Result<void, StorageError>> {
  let failed: boolean = false;
  try {
    await sessionStorage.remove(SESSION_AUTH_STORAGE_KEY);
  } catch {
    failed = true;
  }
  try {
    await sessionStorage.remove(SESSION_EMAILS_STORAGE_KEY);
  } catch {
    failed = true;
  }
  return failed ? storageErr('storage_failure') : ok(undefined);
}

export async function loadSessionEmails(
  sessionStorage: StoragePort,
  nowMs: number,
): Promise<Result<readonly SessionMaskedEmail[], StorageError>> {
  let raw: unknown;
  try {
    raw = await sessionStorage.get(SESSION_EMAILS_STORAGE_KEY);
  } catch {
    return storageErr('storage_failure');
  }
  const parsed: {
    readonly entries: readonly SessionMaskedEmail[];
    readonly needsRewrite: boolean;
  } = parseAndPruneSessionEmails(raw, nowMs);
  if (parsed.needsRewrite) {
    try {
      await persistSessionEntries(parsed.entries, sessionStorage);
    } catch {}
  }
  return ok(parsed.entries);
}

export async function recordSessionEmail(
  entry: SessionMaskedEmail,
  sessionStorage: StoragePort,
  nowMs: number,
): Promise<Result<readonly SessionMaskedEmail[], StorageError>> {
  const validEntry: SessionMaskedEmail | null = parseSessionEmailEntry(entry);
  if (validEntry === null) {
    return storageErr('corrupted');
  }
  const existingResult: Result<readonly SessionMaskedEmail[], StorageError> =
    await loadSessionEmails(sessionStorage, nowMs);
  if (!existingResult.ok) {
    return existingResult;
  }
  const deduplicated: readonly SessionMaskedEmail[] = existingResult.value.filter(
    (item: SessionMaskedEmail) => item.email !== validEntry.email,
  );
  const nextEntries: readonly SessionMaskedEmail[] = isExpiredEntry(validEntry, nowMs)
    ? deduplicated.slice(0, MAX_SESSION_EMAILS)
    : [validEntry, ...deduplicated].slice(0, MAX_SESSION_EMAILS);
  try {
    await persistSessionEntries(nextEntries, sessionStorage);
    return ok(nextEntries);
  } catch {
    return storageErr('storage_failure');
  }
}

export async function clearSessionEmailsForContext(
  sessionStorage: StoragePort,
  incognito: boolean,
  nowMs: number,
): Promise<Result<readonly SessionMaskedEmail[], StorageError>> {
  const existingResult: Result<readonly SessionMaskedEmail[], StorageError> =
    await loadSessionEmails(sessionStorage, nowMs);
  if (!existingResult.ok) {
    return existingResult;
  }
  const remaining: readonly SessionMaskedEmail[] = existingResult.value.filter(
    (item: SessionMaskedEmail) => item.incognito !== incognito,
  );
  try {
    await persistSessionEntries(remaining, sessionStorage);
    return ok(remaining);
  } catch {
    return storageErr('storage_failure');
  }
}

export function filterSessionEmailsForTab(
  entries: readonly SessionMaskedEmail[],
  tabContext: ActiveTabContext,
): readonly SessionMaskedEmail[] {
  const privacyScoped: readonly SessionMaskedEmail[] = entries.filter(
    (entry: SessionMaskedEmail) => entry.incognito === tabContext.incognito,
  );
  const isEmptyTab: boolean = extractTabDefaults(tabContext.url).forDomain.length === 0;
  if (isEmptyTab) {
    return privacyScoped;
  }
  return privacyScoped.filter((entry: SessionMaskedEmail) =>
    matchesTabDomain(tabContext.url, entry.forDomain),
  );
}
