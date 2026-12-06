import type { JmapError, StorageError, TranslateFn, ValidationError } from '../core/types.ts';

export type BannerKind = 'error' | 'info' | 'none' | 'success';

const VALIDATION_KEY_MAP: Record<ValidationError['code'], string> = {
  api_key_invalid: 'errApiKeyInvalid',
  api_key_missing: 'errApiKeyMissing',
  api_url_cross_origin: 'errJmapSameOrigin',
  description_invalid: 'errDescriptionInvalid',
  email_domain_invalid: 'errEmailDomainInvalid',
  email_prefix_invalid: 'errEmailPrefixInvalid',
  expiration_invalid: 'errExpirationInvalid',
  for_domain_invalid: 'errForDomainInvalid',
  generated_email_invalid: 'errJmapInvalidPayload',
  server_url_invalid: 'errServerUrlInvalid',
};

const VALIDATION_FALLBACK_MAP: Record<ValidationError['code'], string> = {
  api_key_invalid: 'API key must contain 1–512 printable ASCII characters without spaces.',
  api_key_missing: 'Enter an API key or save an existing configured key.',
  api_url_cross_origin: 'Server returned a cross-origin or non-HTTPS apiUrl.',
  description_invalid: 'Description must be 256 characters or fewer without control characters.',
  email_domain_invalid: 'Email domain must be a valid lowercase domain name (e.g. example.com).',
  email_prefix_invalid: 'Prefix must be 1–64 chars (a–z, 0–9, _) and cannot start with _.',
  expiration_invalid:
    'Expiration values must be valid integers (Days 0–3650, Hours 0–23, Min 0–59).',
  for_domain_invalid: 'For Domain must be a valid http:// or https:// URL without credentials.',
  generated_email_invalid: 'Server returned an unexpected JMAP response format.',
  server_url_invalid:
    'Server URL must be an HTTPS origin without path, query, fragment, or credentials.',
};

export function localizeMessage(
  translate: TranslateFn,
  key: string,
  fallback: string,
  substitutions?: string | readonly string[],
): string {
  const translated: string = translate(key, substitutions);
  return translated.length > 0 ? translated : fallback;
}

export function formatValidationError(error: ValidationError, translate: TranslateFn): string {
  const messageKey: string = VALIDATION_KEY_MAP[error.code];
  const fallback: string = VALIDATION_FALLBACK_MAP[error.code];
  return localizeMessage(translate, messageKey, fallback);
}

export function formatJmapError(error: JmapError, translate: TranslateFn): string {
  switch (error.code) {
    case 'unauthorized':
      return localizeMessage(
        translate,
        'errJmapUnauthorized',
        'Authentication failed. Check your Stalwart API key and permissions.',
      );
    case 'capability_missing':
      return localizeMessage(
        translate,
        'errJmapCapabilityMissing',
        'Server JMAP session does not expose urn:stalwart:jmap capability.',
      );
    case 'same_origin_violation':
      return localizeMessage(
        translate,
        'errJmapSameOrigin',
        'Server returned a cross-origin or non-HTTPS apiUrl.',
      );
    case 'response_too_large':
      return localizeMessage(
        translate,
        'errJmapResponseTooLarge',
        'Server response exceeded the 64 KB safety limit.',
      );
    case 'timeout':
      return localizeMessage(
        translate,
        'errJmapTimeout',
        'Request to Stalwart server timed out after 10 seconds.',
      );
    case 'network_error':
      return localizeMessage(
        translate,
        'errJmapNetwork',
        'Network error while contacting Stalwart server.',
      );
    case 'invalid_payload':
      return localizeMessage(
        translate,
        'errJmapInvalidPayload',
        'Server returned an unexpected JMAP response format.',
      );
    case 'http_error':
    case 'method_failed': {
      const detail: string = error.detail ?? 'Unknown server error';
      return localizeMessage(
        translate,
        'errJmapMethodFailed',
        `Server rejected request: ${detail}`,
        detail,
      );
    }
  }
}

export function formatStorageError(error: StorageError, translate: TranslateFn): string {
  switch (error.code) {
    case 'corrupted':
      return localizeMessage(
        translate,
        'errStorageCorrupted',
        'Stored settings are invalid or corrupted. Re-save settings in Options.',
      );
    case 'permission_denied':
      return localizeMessage(
        translate,
        'errPermissionDenied',
        'Host permission was denied. Settings were not saved.',
      );
    case 'storage_failure':
      return localizeMessage(translate, 'errStorageFailure', 'Unable to access extension storage.');
  }
}

export function queryRequired<T extends Element>(root: ParentNode, selector: string): T {
  const element: Element | null = root.querySelector(selector);
  if (element === null) {
    throw new Error(`Missing required DOM element: ${selector}`);
  }
  return element as T;
}

function applyLocalizedAttribute(
  root: ParentNode,
  attribute: string,
  translate: TranslateFn,
  applyValue: (element: HTMLElement, translated: string) => void,
): void {
  const nodes: NodeListOf<HTMLElement> = root.querySelectorAll<HTMLElement>(`[${attribute}]`);
  for (const el of nodes) {
    const key: string | null = el.getAttribute(attribute);
    if (key === null || key.length === 0) {
      continue;
    }
    const translated: string = translate(key);
    if (translated.length > 0) {
      applyValue(el, translated);
    }
  }
}

function setTextContent(element: HTMLElement, value: string): void {
  element.textContent = value;
}

function setPlaceholder(element: HTMLElement, value: string): void {
  if (element instanceof HTMLInputElement) {
    element.placeholder = value;
  }
}

function setAriaLabel(element: HTMLElement, value: string): void {
  element.setAttribute('aria-label', value);
}

export function applyI18n(root: ParentNode, translate: TranslateFn): void {
  applyLocalizedAttribute(root, 'data-i18n', translate, setTextContent);
  applyLocalizedAttribute(root, 'data-i18n-placeholder', translate, setPlaceholder);
  applyLocalizedAttribute(root, 'data-i18n-aria-label', translate, setAriaLabel);
}

export function setBannerState(banner: HTMLElement, kind: BannerKind, message: string): void {
  banner.classList.remove('status-banner-error', 'status-banner-success', 'status-banner-info');
  if (kind === 'none') {
    banner.hidden = true;
    banner.textContent = '';
    return;
  }
  banner.classList.add(`status-banner-${kind}`);
  banner.textContent = message;
  banner.hidden = false;
}
