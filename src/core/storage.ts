import { clearSessionData } from './session.ts';
import type {
  PermissionsPort,
  Result,
  SaveSettingsInput,
  SettingsView,
  StorageError,
  StorageErrorCode,
  StoragePort,
  StoredSettings,
  ValidatedSaveSettings,
  ValidationError,
} from './types.ts';
import {
  err,
  normalizeServerOrigin,
  ok,
  validateApiKey,
  validateEmailDomain,
} from './validation.ts';

export const SETTINGS_STORAGE_KEY: string = 'stalwartSettings';
export const MAX_EMAIL_DOMAINS: number = 50;

const ALLOWED_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'accountDomain',
  'defaultEmailDomain',
  'emailDomains',
  'serverOrigin',
]);

interface ParsedStoredSettings {
  readonly needsRewrite: boolean;
  readonly settings: StoredSettings | null;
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

function isUnexpectedSettingsKey(key: string): boolean {
  return !ALLOWED_SETTINGS_KEYS.has(key);
}

function parseOptionalAccountDomain(
  raw: Record<string, unknown>,
): Result<string | undefined, StorageError> {
  const rawAccountDomain: unknown = getOwnProperty(raw, 'accountDomain');
  if (rawAccountDomain === undefined) {
    return ok(undefined);
  }
  if (typeof rawAccountDomain !== 'string') {
    return storageErr('corrupted');
  }
  const check: Result<string | undefined, ValidationError> = validateEmailDomain(rawAccountDomain);
  if (!check.ok) {
    return storageErr('corrupted');
  }
  return ok(check.value);
}

function normalizeEmailDomainList(rawItems: readonly string[]): readonly string[] | null {
  if (rawItems.length > MAX_EMAIL_DOMAINS) {
    return null;
  }
  const seen: Set<string> = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawItems) {
    const check: Result<string | undefined, ValidationError> = validateEmailDomain(item);
    if (!check.ok || check.value === undefined) {
      return null;
    }
    if (!seen.has(check.value)) {
      seen.add(check.value);
      normalized.push(check.value);
    }
  }
  return normalized;
}

function parseOptionalEmailDomains(
  raw: Record<string, unknown>,
  fallbackDefault: string,
): Result<readonly string[], StorageError> {
  const rawDomains: unknown = getOwnProperty(raw, 'emailDomains');
  if (rawDomains === undefined) {
    return ok(fallbackDefault.length > 0 ? [fallbackDefault] : []);
  }
  if (!Array.isArray(rawDomains) || rawDomains.length > MAX_EMAIL_DOMAINS) {
    return storageErr('corrupted');
  }
  const stringItems: string[] = [];
  for (const entry of rawDomains) {
    if (typeof entry !== 'string') {
      return storageErr('corrupted');
    }
    stringItems.push(entry);
  }
  const normalized: readonly string[] | null = normalizeEmailDomainList(stringItems);
  if (normalized === null) {
    return storageErr('corrupted');
  }
  if (fallbackDefault.length > 0 && !normalized.includes(fallbackDefault)) {
    return storageErr('corrupted');
  }
  return ok(normalized);
}

function parseStoredSettingsRecord(raw: unknown): Result<ParsedStoredSettings, StorageError> {
  if (raw === undefined || raw === null) {
    return ok({ needsRewrite: false, settings: null });
  }
  if (!isPlainRecord(raw)) {
    return storageErr('corrupted');
  }
  const rawOrigin: unknown = getOwnProperty(raw, 'serverOrigin');
  const rawDomain: unknown = getOwnProperty(raw, 'defaultEmailDomain') ?? '';
  if (typeof rawOrigin !== 'string' || typeof rawDomain !== 'string') {
    return storageErr('corrupted');
  }
  const originCheck: Result<string, ValidationError> = normalizeServerOrigin(rawOrigin);
  const domainCheck: Result<string | undefined, ValidationError> = validateEmailDomain(rawDomain);
  const accountDomainCheck: Result<string | undefined, StorageError> =
    parseOptionalAccountDomain(raw);
  if (!originCheck.ok || !domainCheck.ok || !accountDomainCheck.ok) {
    return storageErr('corrupted');
  }
  const defaultDomain: string = domainCheck.value ?? '';
  const domainsCheck: Result<readonly string[], StorageError> = parseOptionalEmailDomains(
    raw,
    defaultDomain,
  );
  if (!domainsCheck.ok) {
    return domainsCheck;
  }
  const needsRewrite: boolean = Object.keys(raw).some(isUnexpectedSettingsKey);
  return ok({
    needsRewrite,
    settings: {
      ...(accountDomainCheck.value !== undefined
        ? { accountDomain: accountDomainCheck.value }
        : {}),
      defaultEmailDomain: defaultDomain,
      emailDomains: domainsCheck.value,
      serverOrigin: originCheck.value,
    },
  });
}

function serializeSettingsRecord(settings: StoredSettings): Record<string, unknown> {
  return {
    ...(settings.accountDomain !== undefined ? { accountDomain: settings.accountDomain } : {}),
    defaultEmailDomain: settings.defaultEmailDomain,
    emailDomains: [...settings.emailDomains],
    serverOrigin: settings.serverOrigin,
  };
}

export async function loadStoredSettings(
  storage: StoragePort,
): Promise<Result<StoredSettings | null, StorageError>> {
  try {
    const raw: unknown = await storage.get(SETTINGS_STORAGE_KEY);
    const parsed: Result<ParsedStoredSettings, StorageError> = parseStoredSettingsRecord(raw);
    if (!parsed.ok) {
      return parsed;
    }
    if (parsed.value.settings !== null && parsed.value.needsRewrite) {
      await storage.set({
        [SETTINGS_STORAGE_KEY]: serializeSettingsRecord(parsed.value.settings),
      });
    }
    return ok(parsed.value.settings);
  } catch {
    return storageErr('storage_failure');
  }
}

export function toSettingsView(
  settings: StoredSettings | null,
  hasSessionKey: boolean,
): SettingsView {
  if (settings === null) {
    return {
      defaultEmailDomain: '',
      emailDomains: [],
      hasSessionKey: false,
      isConfigured: false,
      serverOrigin: '',
    };
  }
  return {
    ...(settings.accountDomain !== undefined ? { accountDomain: settings.accountDomain } : {}),
    defaultEmailDomain: settings.defaultEmailDomain,
    emailDomains: settings.emailDomains,
    hasSessionKey,
    isConfigured: true,
    serverOrigin: settings.serverOrigin,
  };
}

export function validateSaveSettingsInput(
  input: SaveSettingsInput,
  existingSettings: StoredSettings | null,
): Result<ValidatedSaveSettings, ValidationError> {
  const originCheck: Result<string, ValidationError> = normalizeServerOrigin(input.serverUrl);
  if (!originCheck.ok) {
    return originCheck;
  }
  const keyCheck: Result<string, ValidationError> = validateApiKey(input.apiKey);
  if (!keyCheck.ok) {
    return keyCheck;
  }
  const preservedDefault: string = existingSettings?.defaultEmailDomain ?? '';
  const preservedDomains: readonly string[] = existingSettings?.emailDomains ?? [];
  return ok({
    apiKey: keyCheck.value,
    settings: {
      defaultEmailDomain: preservedDefault,
      emailDomains: preservedDomains,
      serverOrigin: originCheck.value,
    },
  });
}

export async function persistSettingsAndSyncPermissions(
  nextSettings: StoredSettings,
  previousOrigin: string | null,
  storage: StoragePort,
  permissions: PermissionsPort,
): Promise<Result<StoredSettings, StorageError>> {
  try {
    await storage.set({
      [SETTINGS_STORAGE_KEY]: serializeSettingsRecord(nextSettings),
    });
  } catch {
    return storageErr('storage_failure');
  }
  if (previousOrigin !== null && previousOrigin !== nextSettings.serverOrigin) {
    try {
      await permissions.removeOrigin(previousOrigin);
    } catch {
      return ok(nextSettings);
    }
  }
  return ok(nextSettings);
}

export async function updateAccountDomain(
  currentSettings: StoredSettings,
  nextAccountDomain: string | undefined,
  storage: StoragePort,
): Promise<Result<StoredSettings, StorageError>> {
  if (currentSettings.accountDomain === nextAccountDomain) {
    return ok(currentSettings);
  }
  const nextDomains: readonly string[] =
    nextAccountDomain === undefined
      ? currentSettings.emailDomains
      : currentSettings.emailDomains.filter((domain: string) => domain !== nextAccountDomain);
  const nextDefault: string =
    nextAccountDomain !== undefined && currentSettings.defaultEmailDomain === nextAccountDomain
      ? ''
      : currentSettings.defaultEmailDomain;
  const updatedSettings: StoredSettings = {
    ...(nextAccountDomain !== undefined ? { accountDomain: nextAccountDomain } : {}),
    defaultEmailDomain: nextDefault,
    emailDomains: nextDomains,
    serverOrigin: currentSettings.serverOrigin,
  };
  try {
    await storage.set({
      [SETTINGS_STORAGE_KEY]: serializeSettingsRecord(updatedSettings),
    });
    return ok(updatedSettings);
  } catch {
    return storageErr('storage_failure');
  }
}

export async function saveDomainSettings(
  currentSettings: StoredSettings,
  nextDomains: readonly string[],
  nextDefaultDomain: string,
  storage: StoragePort,
): Promise<Result<StoredSettings, StorageError>> {
  const normalizedDomains: readonly string[] | null = normalizeEmailDomainList(nextDomains);
  if (normalizedDomains === null) {
    return storageErr('corrupted');
  }
  if (
    currentSettings.accountDomain !== undefined &&
    normalizedDomains.includes(currentSettings.accountDomain)
  ) {
    return storageErr('corrupted');
  }
  const defaultCheck: Result<string | undefined, ValidationError> =
    validateEmailDomain(nextDefaultDomain);
  if (!defaultCheck.ok) {
    return storageErr('corrupted');
  }
  const resolvedDefault: string = defaultCheck.value ?? '';
  if (resolvedDefault.length > 0 && !normalizedDomains.includes(resolvedDefault)) {
    return storageErr('corrupted');
  }
  const updatedSettings: StoredSettings = {
    ...currentSettings,
    defaultEmailDomain: resolvedDefault,
    emailDomains: normalizedDomains,
  };
  try {
    await storage.set({
      [SETTINGS_STORAGE_KEY]: serializeSettingsRecord(updatedSettings),
    });
  } catch {
    return storageErr('storage_failure');
  }
  return ok(updatedSettings);
}

export async function resetAllSettings(
  storage: StoragePort,
  sessionStorage: StoragePort,
  permissions: PermissionsPort,
  currentOrigin: string | null,
): Promise<Result<void, StorageError>> {
  const loadResult: Result<StoredSettings | null, StorageError> = await loadStoredSettings(storage);
  const storedOrigin: string | null =
    loadResult.ok && loadResult.value !== null ? loadResult.value.serverOrigin : null;
  let storageFailed: boolean = false;
  try {
    await storage.remove(SETTINGS_STORAGE_KEY);
  } catch {
    storageFailed = true;
  }
  const sessionClearResult: Result<void, StorageError> = await clearSessionData(sessionStorage);
  if (!sessionClearResult.ok) {
    storageFailed = true;
  }
  const originsToRevoke: Set<string> = new Set<string>();
  if (storedOrigin !== null) {
    originsToRevoke.add(storedOrigin);
  }
  if (currentOrigin !== null && currentOrigin.length > 0) {
    originsToRevoke.add(currentOrigin);
  }
  for (const origin of originsToRevoke) {
    try {
      await permissions.removeOrigin(origin);
    } catch {}
  }
  return storageFailed ? storageErr('storage_failure') : ok(undefined);
}
