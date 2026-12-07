export type Result<T, E> =
  | {
      readonly ok: true;
      readonly value: T;
    }
  | {
      readonly ok: false;
      readonly error: E;
    };

export type ValidationErrorCode =
  | 'api_key_invalid'
  | 'api_key_missing'
  | 'api_url_cross_origin'
  | 'description_invalid'
  | 'email_domain_invalid'
  | 'email_prefix_invalid'
  | 'expiration_invalid'
  | 'for_domain_invalid'
  | 'generated_email_invalid'
  | 'server_url_invalid';

export interface ValidationError {
  readonly code: ValidationErrorCode;
}

export type JmapErrorCode =
  | 'capability_missing'
  | 'http_error'
  | 'invalid_payload'
  | 'method_failed'
  | 'network_error'
  | 'response_too_large'
  | 'same_origin_violation'
  | 'timeout'
  | 'unauthorized';

export interface JmapError {
  readonly code: JmapErrorCode;
  readonly detail?: string;
  readonly status?: number;
}

export type StorageErrorCode = 'corrupted' | 'permission_denied' | 'storage_failure';

export interface StorageError {
  readonly code: StorageErrorCode;
}

export interface StoredSettings {
  readonly accountDomain?: string;
  readonly defaultEmailDomain: string;
  readonly emailDomains: readonly string[];
  readonly serverOrigin: string;
}

export interface SettingsView {
  readonly accountDomain?: string;
  readonly defaultEmailDomain: string;
  readonly emailDomains: readonly string[];
  readonly hasSessionKey: boolean;
  readonly isConfigured: boolean;
  readonly serverOrigin: string;
}

export interface SaveSettingsInput {
  readonly apiKey: string;
  readonly serverUrl: string;
}

export interface ValidatedSaveSettings {
  readonly apiKey: string;
  readonly settings: StoredSettings;
}

export interface SessionMaskedEmail {
  readonly createdAt: string;
  readonly description?: string;
  readonly email: string;
  readonly expiresAt?: string;
  readonly forDomain?: string;
  readonly incognito: boolean;
}

export interface ActiveTabContext {
  readonly incognito: boolean;
  readonly url?: string;
}

export interface TabDefaults {
  readonly description: string;
  readonly emailPrefix: string;
  readonly forDomain: string;
}

export interface ExpirationDuration {
  readonly days: number;
  readonly hours: number;
  readonly minutes: number;
}

export interface ValidatedCreateInput {
  readonly description?: string;
  readonly emailDomain?: string;
  readonly emailPrefix?: string;
  readonly expiresAt?: string;
  readonly forDomain?: string;
}

export interface JmapSession {
  readonly accountDomain?: string;
  readonly apiUrl: string;
}

export interface CreatedMaskedEmail {
  readonly email: string;
  readonly expiresAt?: string;
}

export interface StoragePort {
  get(key: string): Promise<unknown>;
  remove(key: string): Promise<void>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface PermissionsPort {
  containsOrigin(origin: string): Promise<boolean>;
  removeOrigin(origin: string): Promise<boolean>;
  requestOrigin(origin: string): Promise<boolean>;
}

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export type TranslateFn = (key: string, substitutions?: string | readonly string[]) => string;
