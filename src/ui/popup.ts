import { type BrowserAdapter, createFirefoxAdapter } from '../adapter/firefox.ts';
import { createMaskedEmail, discoverSession } from '../core/jmap.ts';
import { loadStoredSettings } from '../core/storage.ts';
import type {
  CreatedMaskedEmail,
  ExpirationDuration,
  JmapError,
  JmapSession,
  Result,
  StorageError,
  StoredSettings,
  TabDefaults,
  ValidatedCreateInput,
  ValidationError,
} from '../core/types.ts';
import {
  clampDurationInputValue,
  extractTabDefaults,
  formatAddressPreview,
  formatLocalExpirationWithOffset,
  MAX_EXPIRATION_DAYS,
  MAX_EXPIRATION_HOURS,
  MAX_EXPIRATION_MINUTES,
  ok,
  parseExpirationDuration,
  validateDescription,
  validateEmailDomain,
  validateEmailPrefix,
  validateExpirationInputs,
  validateForDomain,
} from '../core/validation.ts';
import {
  applyI18n,
  formatJmapError,
  formatStorageError,
  formatValidationError,
  localizeMessage,
  queryRequired,
  setBannerState,
} from './dom.ts';

const BLOCKED_DURATION_KEYS: ReadonlySet<string> = new Set(['-', '+', 'e', 'E', '.', ',']);

interface PopupElements {
  readonly addressPreview: HTMLElement;
  readonly clearPrefixButton: HTMLButtonElement;
  readonly copyAgainButton: HTMLButtonElement;
  readonly copyStatus: HTMLElement;
  readonly createAnotherButton: HTMLButtonElement;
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
  readonly generatedEmail: HTMLElement;
  readonly openSettingsCta: HTMLButtonElement;
  readonly openSettingsHeader: HTMLButtonElement;
  readonly prefixFeedback: HTMLElement;
  readonly presetButtons: readonly HTMLButtonElement[];
  readonly resultExpiration: HTMLElement;
  readonly resultPanel: HTMLElement;
  readonly statusBanner: HTMLElement;
  readonly unconfiguredPanel: HTMLElement;
}

function collectPopupElements(doc: Document): PopupElements {
  return {
    addressPreview: queryRequired<HTMLElement>(doc, '#address-preview'),
    clearPrefixButton: queryRequired<HTMLButtonElement>(doc, '#clear-prefix-button'),
    copyAgainButton: queryRequired<HTMLButtonElement>(doc, '#copy-again-button'),
    copyStatus: queryRequired<HTMLElement>(doc, '#copy-status'),
    createAnotherButton: queryRequired<HTMLButtonElement>(doc, '#create-another-button'),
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
    generatedEmail: queryRequired<HTMLElement>(doc, '#generated-email'),
    openSettingsCta: queryRequired<HTMLButtonElement>(doc, '#open-settings-cta'),
    openSettingsHeader: queryRequired<HTMLButtonElement>(doc, '#open-settings-header'),
    prefixFeedback: queryRequired<HTMLElement>(doc, '#prefix-feedback'),
    presetButtons: Array.from(doc.querySelectorAll<HTMLButtonElement>('[data-exp-preset]')),
    resultExpiration: queryRequired<HTMLElement>(doc, '#result-expiration'),
    resultPanel: queryRequired<HTMLElement>(doc, '#result-panel'),
    statusBanner: queryRequired<HTMLElement>(doc, '#popup-status'),
    unconfiguredPanel: queryRequired<HTMLElement>(doc, '#unconfigured-panel'),
  };
}

function readDurationFromInputs(elements: PopupElements): ExpirationDuration | null {
  return parseExpirationDuration(
    elements.expDaysInput.value,
    elements.expHoursInput.value,
    elements.expMinutesInput.value,
  );
}

function syncPresetHighlight(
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

function bindDurationField(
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

function validatePopupForm(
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

function populateEmailDomainSelect(
  doc: Document,
  elements: PopupElements,
  settings: StoredSettings,
  adapter: BrowserAdapter,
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
          adapter.translate,
          'domainAccountDefaultWithHost',
          `Account default (${settings.accountDomain})`,
          settings.accountDomain,
        )
      : localizeMessage(adapter.translate, 'domainAccountDefault', 'Account default');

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

function updatePrefixFeedbackAndPreview(
  elements: PopupElements,
  adapter: BrowserAdapter,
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
    elements.prefixFeedback.textContent = formatValidationError(check.error, adapter.translate);
    return;
  }
  elements.prefixFeedback.classList.remove('field-hint-error');
  elements.prefixFeedback.textContent = localizeMessage(
    adapter.translate,
    'prefixHintEmpty',
    'Blank prefix lets Stalwart generate a random 16-character prefix.',
  );
}

function updateCopyStatus(elements: PopupElements, copied: boolean, adapter: BrowserAdapter): void {
  elements.copyStatus.classList.toggle('copy-status-error', !copied);
  elements.copyStatus.textContent = copied
    ? localizeMessage(adapter.translate, 'copySuccess', 'Copied to clipboard')
    : localizeMessage(adapter.translate, 'copyFailed', 'Copy failed — use button below');
}

function setSubmittingState(
  elements: PopupElements,
  submitting: boolean,
  adapter: BrowserAdapter,
): void {
  elements.createButton.disabled = submitting;
  elements.createButton.textContent = submitting
    ? localizeMessage(adapter.translate, 'btnCreating', 'Creating...')
    : localizeMessage(adapter.translate, 'btnCreate', 'Create & Copy');
}

export async function bootstrapPopup(
  doc: Document = document,
  adapterFactory: () => BrowserAdapter = createFirefoxAdapter,
): Promise<void> {
  const adapter: BrowserAdapter = adapterFactory();
  applyI18n(doc, adapter.translate);
  const elements: PopupElements = collectPopupElements(doc);
  let lastCreatedEmail: string = '';
  let isSubmitting: boolean = false;

  function showUnconfigured(): void {
    elements.unconfiguredPanel.hidden = false;
    elements.formPanel.hidden = true;
    elements.resultPanel.hidden = true;
  }

  function showForm(): void {
    elements.unconfiguredPanel.hidden = true;
    elements.formPanel.hidden = false;
    elements.resultPanel.hidden = true;
  }

  function showResult(email: string, expiresAt: string | undefined): void {
    elements.generatedEmail.textContent = email;
    const formatted: string | null =
      expiresAt !== undefined ? formatLocalExpirationWithOffset(expiresAt) : null;
    if (formatted !== null) {
      elements.resultExpiration.textContent = localizeMessage(
        adapter.translate,
        'resultExpires',
        `Expires: ${formatted}`,
        formatted,
      );
      elements.resultExpiration.hidden = false;
    } else {
      elements.resultExpiration.textContent = '';
      elements.resultExpiration.hidden = true;
    }
    elements.unconfiguredPanel.hidden = true;
    elements.formPanel.hidden = true;
    elements.resultPanel.hidden = false;
  }

  async function openSettingsAndClose(): Promise<void> {
    try {
      await adapter.openOptionsPage();
      adapter.closePopup();
    } catch {
      showUnconfigured();
    }
  }

  function onOpenSettingsClick(): void {
    void openSettingsAndClose();
  }

  elements.openSettingsHeader.addEventListener('click', onOpenSettingsClick);
  elements.openSettingsCta.addEventListener('click', onOpenSettingsClick);

  const loadResult: Result<StoredSettings | null, StorageError> = await loadStoredSettings(
    adapter.storage,
  );
  if (!loadResult.ok) {
    showUnconfigured();
    setBannerState(
      elements.statusBanner,
      'error',
      formatStorageError(loadResult.error, adapter.translate),
    );
    return;
  }
  if (loadResult.value === null) {
    await openSettingsAndClose();
    return;
  }
  const activeSettings: StoredSettings = loadResult.value;

  let activeTabUrl: string | undefined;
  try {
    activeTabUrl = await adapter.getActiveTabUrl();
  } catch {
    activeTabUrl = undefined;
  }

  const defaults: TabDefaults = extractTabDefaults(activeTabUrl);
  elements.emailPrefixInput.value = defaults.emailPrefix;
  elements.descriptionInput.value = defaults.description;
  elements.forDomainInput.value = defaults.forDomain;
  populateEmailDomainSelect(doc, elements, activeSettings, adapter);
  updatePrefixFeedbackAndPreview(elements, adapter, activeSettings.accountDomain);
  syncPresetHighlight(elements.presetButtons, readDurationFromInputs(elements));
  showForm();

  function onPrefixOrDomainInput(): void {
    updatePrefixFeedbackAndPreview(elements, adapter, activeSettings.accountDomain);
  }

  function onClearPrefixClick(): void {
    elements.emailPrefixInput.value = '';
    updatePrefixFeedbackAndPreview(elements, adapter, activeSettings.accountDomain);
    elements.emailPrefixInput.focus();
  }

  function onDurationChanged(): void {
    syncPresetHighlight(elements.presetButtons, readDurationFromInputs(elements));
  }

  function bindPresetButton(button: HTMLButtonElement): void {
    function onPresetClick(): void {
      elements.expDaysInput.value = button.getAttribute('data-exp-days') ?? '0';
      elements.expHoursInput.value = button.getAttribute('data-exp-hours') ?? '0';
      elements.expMinutesInput.value = button.getAttribute('data-exp-minutes') ?? '0';
      onDurationChanged();
    }
    button.addEventListener('click', onPresetClick);
  }

  for (const button of elements.presetButtons) {
    bindPresetButton(button);
  }

  async function submitCreate(): Promise<void> {
    if (isSubmitting) {
      return;
    }
    const validatedInput: Result<ValidatedCreateInput, ValidationError> = validatePopupForm(
      elements,
      Date.now(),
    );
    if (!validatedInput.ok) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatValidationError(validatedInput.error, adapter.translate),
      );
      return;
    }

    isSubmitting = true;
    setSubmittingState(elements, true, adapter);
    setBannerState(elements.statusBanner, 'none', '');

    try {
      const hasPermission: boolean = await adapter.permissions.containsOrigin(
        activeSettings.serverOrigin,
      );
      if (!hasPermission) {
        setBannerState(
          elements.statusBanner,
          'error',
          localizeMessage(
            adapter.translate,
            'errPermissionMissing',
            'Host permission is missing for the configured server. Save settings again.',
          ),
        );
        return;
      }
      const sessionResult: Result<JmapSession, JmapError> = await discoverSession(
        activeSettings.serverOrigin,
        activeSettings.apiKey,
        adapter.fetchHttp,
      );
      if (!sessionResult.ok) {
        setBannerState(
          elements.statusBanner,
          'error',
          formatJmapError(sessionResult.error, adapter.translate),
        );
        return;
      }

      const createResult: Result<CreatedMaskedEmail, JmapError> = await createMaskedEmail(
        sessionResult.value.apiUrl,
        activeSettings.apiKey,
        validatedInput.value,
        adapter.fetchHttp,
      );
      if (!createResult.ok) {
        setBannerState(
          elements.statusBanner,
          'error',
          formatJmapError(createResult.error, adapter.translate),
        );
        return;
      }

      lastCreatedEmail = createResult.value.email;
      const effectiveExpiresAt: string | undefined =
        createResult.value.expiresAt ?? validatedInput.value.expiresAt;
      const copied: boolean = await adapter.copyToClipboard(lastCreatedEmail);
      updateCopyStatus(elements, copied, adapter);
      showResult(lastCreatedEmail, effectiveExpiresAt);
    } finally {
      isSubmitting = false;
      setSubmittingState(elements, false, adapter);
    }
  }

  function onFormSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void submitCreate();
  }

  async function handleCopyAgain(): Promise<void> {
    if (lastCreatedEmail.length === 0) {
      return;
    }
    const copied: boolean = await adapter.copyToClipboard(lastCreatedEmail);
    updateCopyStatus(elements, copied, adapter);
  }

  function onCopyAgainClick(): void {
    void handleCopyAgain();
  }

  function onCreateAnotherClick(): void {
    setBannerState(elements.statusBanner, 'none', '');
    showForm();
    elements.emailPrefixInput.focus();
  }

  elements.emailPrefixInput.addEventListener('input', onPrefixOrDomainInput);
  elements.emailDomainSelect.addEventListener('change', onPrefixOrDomainInput);
  elements.clearPrefixButton.addEventListener('click', onClearPrefixClick);
  bindDurationField(elements.expDaysInput, MAX_EXPIRATION_DAYS, onDurationChanged);
  bindDurationField(elements.expHoursInput, MAX_EXPIRATION_HOURS, onDurationChanged);
  bindDurationField(elements.expMinutesInput, MAX_EXPIRATION_MINUTES, onDurationChanged);
  elements.createForm.addEventListener('submit', onFormSubmit);
  elements.copyAgainButton.addEventListener('click', onCopyAgainClick);
  elements.createAnotherButton.addEventListener('click', onCreateAnotherClick);
}

if (typeof document !== 'undefined' && document.querySelector('[data-popup-root]') !== null) {
  void bootstrapPopup(document, createFirefoxAdapter);
}
