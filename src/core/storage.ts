import type {
  PermissionsPort,
  Result,
  SaveSettingsInput,
  SettingsView,
  StorageError,
  StorageErrorCode,
  StoragePort,
  StoredSettings,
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

function parseStoredSettingsRecord(raw: unknown): Result<StoredSettings | null, StorageError> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  if (!isPlainRecord(raw)) {
    return storageErr('corrupted');
  }
  const rawOrigin: unknown = getOwnProperty(raw, 'serverOrigin');
  const rawKey: unknown = getOwnProperty(raw, 'apiKey');
  const rawDomain: unknown = getOwnProperty(raw, 'defaultEmailDomain') ?? '';

  if (
    typeof rawOrigin !== 'string' ||
    typeof rawKey !== 'string' ||
    typeof rawDomain !== 'string'
  ) {
    return storageErr('corrupted');
  }
  const originCheck: Result<string, ValidationError> = normalizeServerOrigin(rawOrigin);
  const keyCheck: Result<string, ValidationError> = validateApiKey(rawKey);
  const domainCheck: Result<string | undefined, ValidationError> = validateEmailDomain(rawDomain);
  const accountDomainCheck: Result<string | undefined, StorageError> =
    parseOptionalAccountDomain(raw);
  if (!originCheck.ok || !keyCheck.ok || !domainCheck.ok || !accountDomainCheck.ok) {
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
  return ok({
    ...(accountDomainCheck.value !== undefined ? { accountDomain: accountDomainCheck.value } : {}),
    apiKey: keyCheck.value,
    defaultEmailDomain: defaultDomain,
    emailDomains: domainsCheck.value,
    serverOrigin: originCheck.value,
  });
}

export async function loadStoredSettings(
  storage: StoragePort,
): Promise<Result<StoredSettings | null, StorageError>> {
  try {
    const raw: unknown = await storage.get(SETTINGS_STORAGE_KEY);
    return parseStoredSettingsRecord(raw);
  } catch {
    return storageErr('storage_failure');
  }
}

export function toSettingsView(settings: StoredSettings | null): SettingsView {
  if (settings === null) {
    return {
      defaultEmailDomain: '',
      emailDomains: [],
      hasApiKey: false,
      serverOrigin: '',
    };
  }
  return {
    ...(settings.accountDomain !== undefined ? { accountDomain: settings.accountDomain } : {}),
    defaultEmailDomain: settings.defaultEmailDomain,
    emailDomains: settings.emailDomains,
    hasApiKey: true,
    serverOrigin: settings.serverOrigin,
  };
}

export function validateSaveSettingsInput(
  input: SaveSettingsInput,
  existingSettings: StoredSettings | null,
): Result<StoredSettings, ValidationError> {
  const originCheck: Result<string, ValidationError> = normalizeServerOrigin(input.serverUrl);
  if (!originCheck.ok) {
    return originCheck;
  }
  const trimmedNewKey: string = input.newApiKey.trim();
  let resolvedKey: string;
  if (trimmedNewKey.length > 0) {
    const keyCheck: Result<string, ValidationError> = validateApiKey(trimmedNewKey);
    if (!keyCheck.ok) {
      return keyCheck;
    }
    resolvedKey = keyCheck.value;
  } else if (existingSettings !== null) {
    resolvedKey = existingSettings.apiKey;
  } else {
    return err({ code: 'api_key_missing' });
  }
  const preservedDefault: string = existingSettings?.defaultEmailDomain ?? '';
  const preservedDomains: readonly string[] = existingSettings?.emailDomains ?? [];
  return ok({
    apiKey: resolvedKey,
    defaultEmailDomain: preservedDefault,
    emailDomains: preservedDomains,
    serverOrigin: originCheck.value,
  });
}

function serializeSettingsRecord(settings: StoredSettings): Record<string, unknown> {
  return {
    ...(settings.accountDomain !== undefined ? { accountDomain: settings.accountDomain } : {}),
    apiKey: settings.apiKey,
    defaultEmailDomain: settings.defaultEmailDomain,
    emailDomains: [...settings.emailDomains],
    serverOrigin: settings.serverOrigin,
  };
}

/**
 * Persists validated settings after host permission is granted and revokes any superseded origin.
 */
export async function persistSettingsAndSyncPermissions(
  nextSettings: StoredSettings,
  previousOrigin: string | null,
  storage: StoragePort,
  permissions: PermissionsPort,
): Promise<Result<SettingsView, StorageError>> {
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
      return ok(toSettingsView(nextSettings));
    }
  }
  return ok(toSettingsView(nextSettings));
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
  permissions: PermissionsPort,
  currentOrigin: string | null,
): Promise<Result<void, StorageError>> {
  const loadResult: Result<StoredSettings | null, StorageError> = await loadStoredSettings(storage);
  const storedOrigin: string | null =
    loadResult.ok && loadResult.value !== null ? loadResult.value.serverOrigin : null;
  try {
    await storage.remove(SETTINGS_STORAGE_KEY);
  } catch {
    return storageErr('storage_failure');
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
  return ok(undefined);
}
