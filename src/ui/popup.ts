import { type BrowserAdapter, createFirefoxAdapter } from '../adapter/firefox.ts';
import { createMaskedEmail, discoverSession } from '../core/jmap.ts';
import {
  clearSessionEmailsForContext,
  filterSessionEmailsForTab,
  loadSessionApiKey,
  loadSessionEmails,
  recordSessionEmail,
} from '../core/session.ts';
import { loadStoredSettings } from '../core/storage.ts';
import type {
  ActiveTabContext,
  CreatedMaskedEmail,
  JmapError,
  JmapSession,
  Result,
  SessionMaskedEmail,
  StorageError,
  StoredSettings,
  TabDefaults,
  ValidatedCreateInput,
  ValidationError,
} from '../core/types.ts';
import {
  extractTabDefaults,
  MAX_EXPIRATION_DAYS,
  MAX_EXPIRATION_HOURS,
  MAX_EXPIRATION_MINUTES,
} from '../core/validation.ts';
import {
  applyI18n,
  formatJmapError,
  formatStorageError,
  formatValidationError,
  localizeMessage,
  setBannerState,
} from './dom.ts';
import {
  bindDurationField,
  collectPopupElements,
  type PopupElements,
  populateEmailDomainSelect,
  readDurationFromInputs,
  syncPresetHighlight,
  updatePrefixFeedbackAndPreview,
  validatePopupForm,
} from './popup-form.ts';
import { renderSessionEmailList } from './popup-list.ts';

function updateCopyStatus(
  elements: PopupElements,
  copied: boolean | null,
  adapter: BrowserAdapter,
): void {
  if (copied === null) {
    elements.sessionCopyStatus.hidden = true;
    elements.sessionCopyStatus.textContent = '';
    elements.sessionCopyStatus.classList.remove('copy-status-error');
    return;
  }
  elements.sessionCopyStatus.hidden = false;
  elements.sessionCopyStatus.classList.toggle('copy-status-error', !copied);
  elements.sessionCopyStatus.textContent = copied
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

function buildCreatedSessionEntry(
  created: CreatedMaskedEmail,
  validated: ValidatedCreateInput,
  incognito: boolean,
  nowMs: number,
): SessionMaskedEmail {
  const effectiveExpiresAt: string | undefined = created.expiresAt ?? validated.expiresAt;
  return {
    createdAt: new Date(nowMs).toISOString(),
    ...(validated.description !== undefined ? { description: validated.description } : {}),
    email: created.email,
    ...(effectiveExpiresAt !== undefined ? { expiresAt: effectiveExpiresAt } : {}),
    ...(validated.forDomain !== undefined ? { forDomain: validated.forDomain } : {}),
    incognito,
  };
}

function ensureCreatedEntryVisible(
  entries: readonly SessionMaskedEmail[],
  createdEntry: SessionMaskedEmail,
): readonly SessionMaskedEmail[] {
  if (entries.some((item: SessionMaskedEmail) => item.email === createdEntry.email)) {
    return entries;
  }
  return [createdEntry, ...entries];
}

export async function bootstrapPopup(
  doc: Document = document,
  adapterFactory: () => BrowserAdapter = createFirefoxAdapter,
): Promise<void> {
  const adapter: BrowserAdapter = adapterFactory();
  applyI18n(doc, adapter.translate);
  const elements: PopupElements = collectPopupElements(doc);
  let allSessionEntries: readonly SessionMaskedEmail[] = [];
  let isSubmitting: boolean = false;

  function showUnconfigured(): void {
    elements.unconfiguredPanel.hidden = false;
    elements.formPanel.hidden = true;
    elements.sessionPanel.hidden = true;
  }

  function showForm(): void {
    elements.unconfiguredPanel.hidden = true;
    elements.formPanel.hidden = false;
    elements.sessionPanel.hidden = true;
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

  const sessionKeyResult: Result<string | null, StorageError> = await loadSessionApiKey(
    adapter.sessionStorage,
  );
  if (!sessionKeyResult.ok) {
    showUnconfigured();
    setBannerState(
      elements.statusBanner,
      'error',
      formatStorageError(sessionKeyResult.error, adapter.translate),
    );
    return;
  }
  if (sessionKeyResult.value === null) {
    await openSettingsAndClose();
    return;
  }
  const sessionApiKey: string = sessionKeyResult.value;

  let activeTab: ActiveTabContext;
  try {
    activeTab = await adapter.getActiveTabContext();
  } catch {
    activeTab = { incognito: false };
  }

  const defaults: TabDefaults = extractTabDefaults(activeTab.url);
  const isEmptyTab: boolean = defaults.forDomain.length === 0;

  const loadedEmails: Result<readonly SessionMaskedEmail[], StorageError> = await loadSessionEmails(
    adapter.sessionStorage,
    Date.now(),
  );
  if (loadedEmails.ok) {
    allSessionEntries = loadedEmails.value;
  } else {
    setBannerState(
      elements.statusBanner,
      'error',
      formatStorageError(loadedEmails.error, adapter.translate),
    );
  }

  async function copyAddress(email: string): Promise<void> {
    const copied: boolean = await adapter.copyToClipboard(email);
    updateCopyStatus(elements, copied, adapter);
  }

  function handleCopyAddress(email: string): void {
    void copyAddress(email);
  }

  function showSessionPanel(
    entries: readonly SessionMaskedEmail[],
    justCreated: boolean,
    copied: boolean | null,
  ): void {
    const hasEntries: boolean = entries.length > 0;
    const titleKey: string = justCreated
      ? 'resultTitle'
      : isEmptyTab
        ? 'sessionAllTitle'
        : 'sessionSiteTitle';
    const titleFallback: string = justCreated
      ? 'Masked Email Created'
      : isEmptyTab
        ? 'Session Masked Emails'
        : 'Masked Emails for This Site';

    elements.sessionPanelTitle.textContent = localizeMessage(
      adapter.translate,
      titleKey,
      titleFallback,
    );
    elements.clearHistoryButton.hidden = !isEmptyTab || !hasEntries;
    elements.sessionEmptyNotice.hidden = hasEntries;
    elements.sessionEmailList.hidden = !hasEntries;

    if (hasEntries) {
      renderSessionEmailList(doc, elements.sessionEmailList, entries, {
        highlightFirst: justCreated,
        onCopy: handleCopyAddress,
        showDomainMeta: isEmptyTab,
        translate: adapter.translate,
      });
    } else {
      elements.sessionEmailList.replaceChildren();
    }

    elements.sessionCreateButton.textContent = hasEntries
      ? localizeMessage(adapter.translate, 'btnCreateAnother', 'Create Another')
      : localizeMessage(adapter.translate, 'btnCreateNew', 'Create Masked Email');
    updateCopyStatus(elements, copied, adapter);

    elements.unconfiguredPanel.hidden = true;
    elements.formPanel.hidden = true;
    elements.sessionPanel.hidden = false;
  }

  function currentVisibleEntries(): readonly SessionMaskedEmail[] {
    return filterSessionEmailsForTab(allSessionEntries, activeTab);
  }

  elements.emailPrefixInput.value = defaults.emailPrefix;
  elements.descriptionInput.value = defaults.description;
  elements.forDomainInput.value = defaults.forDomain;
  populateEmailDomainSelect(doc, elements, activeSettings, adapter.translate);
  updatePrefixFeedbackAndPreview(elements, adapter.translate, activeSettings.accountDomain);
  syncPresetHighlight(elements.presetButtons, readDurationFromInputs(elements));

  const initialVisible: readonly SessionMaskedEmail[] = currentVisibleEntries();
  if (isEmptyTab || initialVisible.length > 0) {
    showSessionPanel(initialVisible, false, null);
  } else {
    showForm();
  }

  function onPrefixOrDomainInput(): void {
    updatePrefixFeedbackAndPreview(elements, adapter.translate, activeSettings.accountDomain);
  }

  function onClearPrefixClick(): void {
    elements.emailPrefixInput.value = '';
    updatePrefixFeedbackAndPreview(elements, adapter.translate, activeSettings.accountDomain);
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
    const nowMs: number = Date.now();
    const validatedInput: Result<ValidatedCreateInput, ValidationError> = validatePopupForm(
      elements,
      nowMs,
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
        sessionApiKey,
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
        sessionApiKey,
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

      const recordNowMs: number = Date.now();
      const newEntry: SessionMaskedEmail = buildCreatedSessionEntry(
        createResult.value,
        validatedInput.value,
        activeTab.incognito,
        recordNowMs,
      );
      const recorded: Result<readonly SessionMaskedEmail[], StorageError> =
        await recordSessionEmail(newEntry, adapter.sessionStorage, recordNowMs);
      allSessionEntries = recorded.ok ? recorded.value : [newEntry, ...allSessionEntries];

      const copied: boolean = await adapter.copyToClipboard(newEntry.email);
      const visible: readonly SessionMaskedEmail[] = ensureCreatedEntryVisible(
        currentVisibleEntries(),
        newEntry,
      );
      showSessionPanel(visible, true, copied);
    } finally {
      isSubmitting = false;
      setSubmittingState(elements, false, adapter);
    }
  }

  function onFormSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void submitCreate();
  }

  function onSessionCreateClick(): void {
    setBannerState(elements.statusBanner, 'none', '');
    showForm();
    elements.emailPrefixInput.focus();
  }

  async function handleClearHistory(): Promise<void> {
    const cleared: Result<readonly SessionMaskedEmail[], StorageError> =
      await clearSessionEmailsForContext(adapter.sessionStorage, activeTab.incognito, Date.now());
    if (!cleared.ok) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(cleared.error, adapter.translate),
      );
      return;
    }
    allSessionEntries = cleared.value;
    showSessionPanel([], false, null);
  }

  function onClearHistoryClick(): void {
    void handleClearHistory();
  }

  elements.emailPrefixInput.addEventListener('input', onPrefixOrDomainInput);
  elements.emailDomainSelect.addEventListener('change', onPrefixOrDomainInput);
  elements.clearPrefixButton.addEventListener('click', onClearPrefixClick);
  bindDurationField(elements.expDaysInput, MAX_EXPIRATION_DAYS, onDurationChanged);
  bindDurationField(elements.expHoursInput, MAX_EXPIRATION_HOURS, onDurationChanged);
  bindDurationField(elements.expMinutesInput, MAX_EXPIRATION_MINUTES, onDurationChanged);
  elements.createForm.addEventListener('submit', onFormSubmit);
  elements.sessionCreateButton.addEventListener('click', onSessionCreateClick);
  elements.clearHistoryButton.addEventListener('click', onClearHistoryClick);
}

if (typeof document !== 'undefined' && document.querySelector('[data-popup-root]') !== null) {
  void bootstrapPopup(document, createFirefoxAdapter);
}
