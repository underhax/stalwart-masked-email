import type {
  ExpirationDuration,
  Result,
  StoredSettings,
  TranslateFn,
  ValidatedCreateInput,
  ValidationError,
} from '../core/types.ts';
import {
  clampDurationInputValue,
  formatAddressPreview,
  ok,
  parseExpirationDuration,
  validateDescription,
  validateEmailDomain,
  validateEmailPrefix,
  validateExpirationInputs,
  validateForDomain,
} from '../core/validation.ts';
import { formatValidationError, localizeMessage, queryRequired } from './dom.ts';

const BLOCKED_DURATION_KEYS: ReadonlySet<string> = new Set(['-', '+', 'e', 'E', '.', ',']);

export interface PopupElements {
  readonly addressPreview: HTMLElement;
  readonly clearHistoryButton: HTMLButtonElement;
  readonly clearPrefixButton: HTMLButtonElement;
  readonly createButton: HTMLButtonElement;
  readonly createForm: HTMLFormElement;
  readonly descriptionInput: HTMLInputElement;
  readonly emailDomainField: HTMLElement;
  readonly emailDomainSelect: HTMLSelectElement;
  readonly emailPrefixInput: HTMLInputElement;
  readonly expDaysInput: HTMLInputElement;
  readonly expHoursInput: HTMLInputElement;
  readonly expMinutesInput: HTMLInputElement;
  readonly forDomainInput: HTMLInputElement;
  readonly formPanel: HTMLElement;
  readonly openSettingsCta: HTMLButtonElement;
  readonly openSettingsHeader: HTMLButtonElement;
  readonly prefixFeedback: HTMLElement;
  readonly presetButtons: readonly HTMLButtonElement[];
  readonly sessionCopyStatus: HTMLElement;
  readonly sessionCreateButton: HTMLButtonElement;
  readonly sessionEmailList: HTMLElement;
  readonly sessionEmptyNotice: HTMLElement;
  readonly sessionPanel: HTMLElement;
  readonly sessionPanelTitle: HTMLElement;
  readonly statusBanner: HTMLElement;
  readonly unconfiguredPanel: HTMLElement;
}

export function collectPopupElements(doc: Document): PopupElements {
  return {
    addressPreview: queryRequired<HTMLElement>(doc, '#address-preview'),
    clearHistoryButton: queryRequired<HTMLButtonElement>(doc, '#clear-history-button'),
    clearPrefixButton: queryRequired<HTMLButtonElement>(doc, '#clear-prefix-button'),
    createButton: queryRequired<HTMLButtonElement>(doc, '#create-button'),
    createForm: queryRequired<HTMLFormElement>(doc, '#create-form'),
    descriptionInput: queryRequired<HTMLInputElement>(doc, '#description'),
    emailDomainField: queryRequired<HTMLElement>(doc, '#email-domain-field'),
    emailDomainSelect: queryRequired<HTMLSelectElement>(doc, '#email-domain'),
    emailPrefixInput: queryRequired<HTMLInputElement>(doc, '#email-prefix'),
    expDaysInput: queryRequired<HTMLInputElement>(doc, '#exp-days'),
    expHoursInput: queryRequired<HTMLInputElement>(doc, '#exp-hours'),
    expMinutesInput: queryRequired<HTMLInputElement>(doc, '#exp-minutes'),
    forDomainInput: queryRequired<HTMLInputElement>(doc, '#for-domain'),
    formPanel: queryRequired<HTMLElement>(doc, '#form-panel'),
    openSettingsCta: queryRequired<HTMLButtonElement>(doc, '#open-settings-cta'),
    openSettingsHeader: queryRequired<HTMLButtonElement>(doc, '#open-settings-header'),
    prefixFeedback: queryRequired<HTMLElement>(doc, '#prefix-feedback'),
    presetButtons: Array.from(doc.querySelectorAll<HTMLButtonElement>('[data-exp-preset]')),
    sessionCopyStatus: queryRequired<HTMLElement>(doc, '#session-copy-status'),
    sessionCreateButton: queryRequired<HTMLButtonElement>(doc, '#session-create-button'),
    sessionEmailList: queryRequired<HTMLElement>(doc, '#session-email-list'),
    sessionEmptyNotice: queryRequired<HTMLElement>(doc, '#session-empty-notice'),
    sessionPanel: queryRequired<HTMLElement>(doc, '#session-panel'),
    sessionPanelTitle: queryRequired<HTMLElement>(doc, '#session-panel-title'),
    statusBanner: queryRequired<HTMLElement>(doc, '#popup-status'),
    unconfiguredPanel: queryRequired<HTMLElement>(doc, '#unconfigured-panel'),
  };
}

export function readDurationFromInputs(elements: PopupElements): ExpirationDuration | null {
  return parseExpirationDuration(
    elements.expDaysInput.value,
    elements.expHoursInput.value,
    elements.expMinutesInput.value,
  );
}

export function syncPresetHighlight(
  presetButtons: readonly HTMLButtonElement[],
  duration: ExpirationDuration | null,
): void {
  for (const button of presetButtons) {
    const pDays: number = Number(button.getAttribute('data-exp-days') ?? '-1');
    const pHours: number = Number(button.getAttribute('data-exp-hours') ?? '-1');
    const pMinutes: number = Number(button.getAttribute('data-exp-minutes') ?? '-1');
    const matches: boolean =
      duration !== null &&
      duration.days === pDays &&
      duration.hours === pHours &&
      duration.minutes === pMinutes;
    button.classList.toggle('preset-btn-active', matches);
  }
}

export function bindDurationField(
  input: HTMLInputElement,
  max: number,
  onDurationChanged: () => void,
): void {
  function onKeyDown(event: KeyboardEvent): void {
    if (BLOCKED_DURATION_KEYS.has(event.key)) {
      event.preventDefault();
    }
  }
  function onFocus(): void {
    input.select();
  }
  function onInput(): void {
    input.value = clampDurationInputValue(input.value, max);
    onDurationChanged();
  }
  function onBlur(): void {
    const clamped: string = clampDurationInputValue(input.value, max);
    input.value = clamped.length > 0 ? clamped : '0';
    onDurationChanged();
  }
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('focus', onFocus);
  input.addEventListener('input', onInput);
  input.addEventListener('blur', onBlur);
}

export function validatePopupForm(
  elements: PopupElements,
  nowMs: number,
): Result<ValidatedCreateInput, ValidationError> {
  const prefixCheck: Result<string | undefined, ValidationError> = validateEmailPrefix(
    elements.emailPrefixInput.value,
  );
  if (!prefixCheck.ok) {
    return prefixCheck;
  }
  const descCheck: Result<string | undefined, ValidationError> = validateDescription(
    elements.descriptionInput.value,
  );
  if (!descCheck.ok) {
    return descCheck;
  }
  const forDomainCheck: Result<string | undefined, ValidationError> = validateForDomain(
    elements.forDomainInput.value,
  );
  if (!forDomainCheck.ok) {
    return forDomainCheck;
  }
  const emailDomainCheck: Result<string | undefined, ValidationError> = validateEmailDomain(
    elements.emailDomainSelect.value,
  );
  if (!emailDomainCheck.ok) {
    return emailDomainCheck;
  }
  const expiresCheck: Result<string | undefined, ValidationError> = validateExpirationInputs(
    elements.expDaysInput.value,
    elements.expHoursInput.value,
    elements.expMinutesInput.value,
    nowMs,
  );
  if (!expiresCheck.ok) {
    return expiresCheck;
  }

  return ok({
    ...(descCheck.value !== undefined ? { description: descCheck.value } : {}),
    ...(emailDomainCheck.value !== undefined ? { emailDomain: emailDomainCheck.value } : {}),
    ...(prefixCheck.value !== undefined ? { emailPrefix: prefixCheck.value } : {}),
    ...(expiresCheck.value !== undefined ? { expiresAt: expiresCheck.value } : {}),
    ...(forDomainCheck.value !== undefined ? { forDomain: forDomainCheck.value } : {}),
  });
}

export function populateEmailDomainSelect(
  doc: Document,
  elements: PopupElements,
  settings: StoredSettings,
  translate: TranslateFn,
): void {
  if (settings.emailDomains.length === 0) {
    elements.emailDomainSelect.replaceChildren();
    elements.emailDomainField.hidden = true;
    return;
  }
  const defaultOption: HTMLOptionElement = doc.createElement('option');
  defaultOption.value = '';
  defaultOption.textContent =
    settings.accountDomain !== undefined
      ? localizeMessage(
          translate,
          'domainAccountDefaultWithHost',
          `Account default (${settings.accountDomain})`,
          settings.accountDomain,
        )
      : localizeMessage(translate, 'domainAccountDefault', 'Account default');

  const options: HTMLOptionElement[] = [defaultOption];
  for (const domain of settings.emailDomains) {
    const option: HTMLOptionElement = doc.createElement('option');
    option.value = domain;
    option.textContent = domain;
    options.push(option);
  }
  elements.emailDomainSelect.replaceChildren(...options);
  elements.emailDomainSelect.value = settings.defaultEmailDomain;
  elements.emailDomainField.hidden = false;
}

export function updatePrefixFeedbackAndPreview(
  elements: PopupElements,
  translate: TranslateFn,
  accountDomainFallback: string | undefined,
): void {
  const prefixValue: string = elements.emailPrefixInput.value;
  const selectedDomain: string = elements.emailDomainSelect.value.trim();
  const effectiveDomain: string =
    selectedDomain.length > 0 ? selectedDomain : (accountDomainFallback ?? '');
  elements.addressPreview.textContent = formatAddressPreview(prefixValue, effectiveDomain);
  elements.clearPrefixButton.disabled = prefixValue.length === 0;

  const check: Result<string | undefined, ValidationError> = validateEmailPrefix(prefixValue);
  if (!check.ok) {
    elements.prefixFeedback.classList.add('field-hint-error');
    elements.prefixFeedback.textContent = formatValidationError(check.error, translate);
    return;
  }
  elements.prefixFeedback.classList.remove('field-hint-error');
  elements.prefixFeedback.textContent = localizeMessage(
    translate,
    'prefixHintEmpty',
    'Blank prefix lets Stalwart generate a random 16-character prefix.',
  );
}
