import { type BrowserAdapter, createFirefoxAdapter } from '../adapter/firefox.ts';
import { discoverSession } from '../core/jmap.ts';
import { clearSessionData, loadSessionApiKey, saveSessionApiKey } from '../core/session.ts';
import {
  loadStoredSettings,
  MAX_EMAIL_DOMAINS,
  persistSettingsAndSyncPermissions,
  resetAllSettings,
  SETTINGS_STORAGE_KEY,
  saveDomainSettings,
  toSettingsView,
  updateAccountDomain,
  validateSaveSettingsInput,
} from '../core/storage.ts';
import type {
  JmapError,
  JmapSession,
  Result,
  SettingsView,
  StorageError,
  StoredSettings,
  ValidatedSaveSettings,
  ValidationError,
} from '../core/types.ts';
import { validateApiKey, validateEmailDomain } from '../core/validation.ts';
import {
  applyI18n,
  formatJmapError,
  formatStorageError,
  formatValidationError,
  localizeMessage,
  setBannerState,
} from './dom.ts';
import {
  applyControlStates,
  collectOptionsElements,
  type OptionsActiveAction,
  type OptionsElements,
  renderOptionsSectionVisibility,
} from './options-view.ts';

async function revokeUnverifiedOriginIfNeeded(
  candidateOrigin: string,
  currentSettings: StoredSettings | null,
  adapter: BrowserAdapter,
): Promise<void> {
  if (currentSettings !== null && currentSettings.serverOrigin === candidateOrigin) {
    return;
  }
  try {
    await adapter.permissions.removeOrigin(candidateOrigin);
  } catch {}
}

async function ensureHostPermission(
  serverOrigin: string,
  adapter: BrowserAdapter,
): Promise<boolean> {
  const alreadyGranted: boolean = await adapter.permissions.containsOrigin(serverOrigin);
  if (alreadyGranted) {
    return true;
  }
  return adapter.permissions.requestOrigin(serverOrigin);
}

async function rollbackUnverifiedSetup(
  previousOrigin: string | null,
  serverOrigin: string,
  currentSettings: StoredSettings | null,
  adapter: BrowserAdapter,
): Promise<void> {
  if (previousOrigin !== null) {
    return;
  }
  try {
    await adapter.storage.remove(SETTINGS_STORAGE_KEY);
  } catch {}
  await revokeUnverifiedOriginIfNeeded(serverOrigin, currentSettings, adapter);
}

function buildSettingsWithAccountDomain(
  baseSettings: StoredSettings,
  accountDomain: string | undefined,
): StoredSettings {
  if (accountDomain === undefined) {
    return baseSettings;
  }
  const filteredDomains: readonly string[] = baseSettings.emailDomains.filter(
    (domain: string) => domain !== accountDomain,
  );
  const resolvedDefault: string =
    baseSettings.defaultEmailDomain === accountDomain ? '' : baseSettings.defaultEmailDomain;
  return {
    accountDomain,
    defaultEmailDomain: resolvedDefault,
    emailDomains: filteredDomains,
    serverOrigin: baseSettings.serverOrigin,
  };
}

export async function bootstrapOptions(
  doc: Document = document,
  adapterFactory: () => BrowserAdapter = createFirefoxAdapter,
): Promise<void> {
  const adapter: BrowserAdapter = adapterFactory();
  applyI18n(doc, adapter.translate);
  const elements: OptionsElements = collectOptionsElements(doc);
  let currentSettings: StoredSettings | null = null;
  let sessionApiKey: string | null = null;
  let activeAction: OptionsActiveAction = 'idle';

  function currentView(): SettingsView {
    return toSettingsView(currentSettings, sessionApiKey !== null);
  }

  function refreshView(): void {
    const view: SettingsView = currentView();
    renderOptionsSectionVisibility(
      doc,
      elements,
      view,
      adapter.translate,
      onSelectDefaultDomain,
      onRemoveDomainClick,
    );
    applyControlStates(elements, view, activeAction, adapter.translate);
  }

  function syncControls(): void {
    applyControlStates(elements, currentView(), activeAction, adapter.translate);
  }

  async function applyDomainUpdate(
    nextDomains: readonly string[],
    nextDefaultDomain: string,
  ): Promise<boolean> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return false;
    }
    activeAction = 'saving';
    syncControls();
    try {
      const updated: Result<StoredSettings, StorageError> = await saveDomainSettings(
        currentSettings,
        nextDomains,
        nextDefaultDomain,
        adapter.storage,
      );
      if (!updated.ok) {
        setBannerState(
          elements.statusBanner,
          'error',
          formatStorageError(updated.error, adapter.translate),
        );
        return false;
      }
      currentSettings = updated.value;
      setBannerState(
        elements.statusBanner,
        'success',
        localizeMessage(adapter.translate, 'statusDomainsSaved', 'Email domains updated.'),
      );
      return true;
    } finally {
      activeAction = 'idle';
      refreshView();
    }
  }

  function onSelectDefaultDomain(domainValue: string): void {
    if (currentSettings === null) {
      return;
    }
    void applyDomainUpdate(currentSettings.emailDomains, domainValue);
  }

  function onRemoveDomainClick(domainValue: string): void {
    if (currentSettings === null) {
      return;
    }
    const nextDomains: readonly string[] = currentSettings.emailDomains.filter(
      (item: string) => item !== domainValue,
    );
    const nextDefault: string =
      currentSettings.defaultEmailDomain === domainValue ? '' : currentSettings.defaultEmailDomain;
    void applyDomainUpdate(nextDomains, nextDefault);
  }

  async function handleAddDomain(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return;
    }
    const check: Result<string | undefined, ValidationError> = validateEmailDomain(
      elements.newDomainInput.value,
    );
    if (!check.ok || check.value === undefined) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatValidationError({ code: 'email_domain_invalid' }, adapter.translate),
      );
      return;
    }
    if (
      currentSettings.accountDomain === check.value ||
      currentSettings.emailDomains.includes(check.value)
    ) {
      setBannerState(
        elements.statusBanner,
        'error',
        localizeMessage(
          adapter.translate,
          'errDomainDuplicate',
          'This domain is already in the list.',
        ),
      );
      return;
    }
    if (currentSettings.emailDomains.length >= MAX_EMAIL_DOMAINS) {
      setBannerState(
        elements.statusBanner,
        'error',
        localizeMessage(
          adapter.translate,
          'errDomainLimit',
          'You can configure up to 50 email domains.',
        ),
      );
      return;
    }
    const saved: boolean = await applyDomainUpdate(
      [...currentSettings.emailDomains, check.value],
      currentSettings.defaultEmailDomain,
    );
    if (saved) {
      elements.newDomainInput.value = '';
    }
  }

  async function verifyAndSave(validated: ValidatedSaveSettings): Promise<void> {
    const serverOrigin: string = validated.settings.serverOrigin;
    const granted: boolean = await adapter.permissions.requestOrigin(serverOrigin);
    if (!granted) {
      setBannerState(
        elements.statusBanner,
        'error',
        localizeMessage(
          adapter.translate,
          'errPermissionDenied',
          'Host permission was denied. Settings were not saved.',
        ),
      );
      return;
    }

    const sessionResult: Result<JmapSession, JmapError> = await discoverSession(
      serverOrigin,
      validated.apiKey,
      adapter.fetchHttp,
    );
    if (!sessionResult.ok) {
      await revokeUnverifiedOriginIfNeeded(serverOrigin, currentSettings, adapter);
      setBannerState(
        elements.statusBanner,
        'error',
        formatJmapError(sessionResult.error, adapter.translate),
      );
      return;
    }

    const settingsToPersist: StoredSettings = buildSettingsWithAccountDomain(
      validated.settings,
      sessionResult.value.accountDomain,
    );
    const previousOrigin: string | null = currentSettings?.serverOrigin ?? null;
    const persistResult: Result<StoredSettings, StorageError> =
      await persistSettingsAndSyncPermissions(
        settingsToPersist,
        previousOrigin,
        adapter.storage,
        adapter.permissions,
      );
    if (!persistResult.ok) {
      await revokeUnverifiedOriginIfNeeded(serverOrigin, currentSettings, adapter);
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(persistResult.error, adapter.translate),
      );
      return;
    }

    const sessionSaveResult: Result<void, StorageError> = await saveSessionApiKey(
      validated.apiKey,
      adapter.sessionStorage,
    );
    if (!sessionSaveResult.ok) {
      await rollbackUnverifiedSetup(previousOrigin, serverOrigin, currentSettings, adapter);
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(sessionSaveResult.error, adapter.translate),
      );
      return;
    }

    currentSettings = persistResult.value;
    sessionApiKey = validated.apiKey;
    refreshView();
    setBannerState(
      elements.statusBanner,
      'success',
      localizeMessage(adapter.translate, 'statusSaved', 'Connection verified and settings saved.'),
    );
  }

  async function handleSave(): Promise<void> {
    if (activeAction !== 'idle') {
      return;
    }
    const validated: Result<ValidatedSaveSettings, ValidationError> = validateSaveSettingsInput(
      {
        apiKey: elements.apiKeyInput.value,
        serverUrl: elements.serverUrlInput.value,
      },
      currentSettings,
    );
    if (!validated.ok) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatValidationError(validated.error, adapter.translate),
      );
      return;
    }

    activeAction = 'saving';
    syncControls();
    setBannerState(elements.statusBanner, 'none', '');

    try {
      await verifyAndSave(validated.value);
    } finally {
      activeAction = 'idle';
      syncControls();
    }
  }

  async function verifyAndUnlock(settings: StoredSettings, candidateKey: string): Promise<void> {
    const granted: boolean = await ensureHostPermission(settings.serverOrigin, adapter);
    if (!granted) {
      setBannerState(
        elements.statusBanner,
        'error',
        localizeMessage(
          adapter.translate,
          'errPermissionDenied',
          'Host permission was denied. Settings were not saved.',
        ),
      );
      return;
    }
    const sessionResult: Result<JmapSession, JmapError> = await discoverSession(
      settings.serverOrigin,
      candidateKey,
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
    const accountUpdate: Result<StoredSettings, StorageError> = await updateAccountDomain(
      settings,
      sessionResult.value.accountDomain,
      adapter.storage,
    );
    if (!accountUpdate.ok) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(accountUpdate.error, adapter.translate),
      );
      return;
    }
    currentSettings = accountUpdate.value;
    const saveResult: Result<void, StorageError> = await saveSessionApiKey(
      candidateKey,
      adapter.sessionStorage,
    );
    if (!saveResult.ok) {
      refreshView();
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(saveResult.error, adapter.translate),
      );
      return;
    }
    sessionApiKey = candidateKey;
    refreshView();
    setBannerState(
      elements.statusBanner,
      'success',
      localizeMessage(
        adapter.translate,
        'statusSessionUnlocked',
        'Session unlocked. API key stored in memory for this browser session.',
      ),
    );
  }

  async function handleUnlock(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null || sessionApiKey !== null) {
      return;
    }
    const keyCheck: Result<string, ValidationError> = validateApiKey(
      elements.unlockApiKeyInput.value,
    );
    if (!keyCheck.ok) {
      setBannerState(
        elements.statusBanner,
        'error',
        formatValidationError(keyCheck.error, adapter.translate),
      );
      return;
    }
    activeAction = 'unlocking';
    syncControls();
    setBannerState(elements.statusBanner, 'none', '');

    try {
      await verifyAndUnlock(currentSettings, keyCheck.value);
    } finally {
      activeAction = 'idle';
      syncControls();
    }
  }

  async function handleEndSession(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null || sessionApiKey === null) {
      return;
    }
    activeAction = 'saving';
    syncControls();
    try {
      const cleared: Result<void, StorageError> = await clearSessionData(adapter.sessionStorage);
      if (!cleared.ok) {
        setBannerState(
          elements.statusBanner,
          'error',
          formatStorageError(cleared.error, adapter.translate),
        );
        return;
      }
      sessionApiKey = null;
      refreshView();
      setBannerState(
        elements.statusBanner,
        'info',
        localizeMessage(
          adapter.translate,
          'statusSessionEnded',
          'Session ended. Ephemeral API key and alias history cleared.',
        ),
      );
    } finally {
      activeAction = 'idle';
      syncControls();
    }
  }

  async function handleTestConnection(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null || sessionApiKey === null) {
      return;
    }
    activeAction = 'testing';
    syncControls();
    setBannerState(elements.statusBanner, 'none', '');

    try {
      const hasPermission: boolean = await adapter.permissions.containsOrigin(
        currentSettings.serverOrigin,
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
        currentSettings.serverOrigin,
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
      setBannerState(
        elements.statusBanner,
        'success',
        localizeMessage(
          adapter.translate,
          'statusConnectionOk',
          'Connection verified. Stalwart JMAP capability is active.',
        ),
      );
    } finally {
      activeAction = 'idle';
      syncControls();
    }
  }

  async function handleResetAll(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return;
    }
    activeAction = 'saving';
    syncControls();
    try {
      const resetResult: Result<void, StorageError> = await resetAllSettings(
        adapter.storage,
        adapter.sessionStorage,
        adapter.permissions,
        currentSettings.serverOrigin,
      );
      if (!resetResult.ok) {
        setBannerState(
          elements.statusBanner,
          'error',
          formatStorageError(resetResult.error, adapter.translate),
        );
        return;
      }
      currentSettings = null;
      sessionApiKey = null;
      elements.serverUrlInput.value = '';
      elements.newDomainInput.value = '';
      refreshView();
      setBannerState(
        elements.statusBanner,
        'info',
        localizeMessage(
          adapter.translate,
          'statusResetOk',
          'All settings cleared and host permission revoked.',
        ),
      );
    } finally {
      activeAction = 'idle';
      syncControls();
    }
  }

  const initialLoad: Result<StoredSettings | null, StorageError> = await loadStoredSettings(
    adapter.storage,
  );
  if (initialLoad.ok) {
    currentSettings = initialLoad.value;
    if (currentSettings !== null) {
      elements.serverUrlInput.value = currentSettings.serverOrigin;
      const sessionKeyLoad: Result<string | null, StorageError> = await loadSessionApiKey(
        adapter.sessionStorage,
      );
      if (sessionKeyLoad.ok) {
        sessionApiKey = sessionKeyLoad.value;
      } else {
        setBannerState(
          elements.statusBanner,
          'error',
          formatStorageError(sessionKeyLoad.error, adapter.translate),
        );
      }
    }
  } else {
    setBannerState(
      elements.statusBanner,
      'error',
      formatStorageError(initialLoad.error, adapter.translate),
    );
  }
  refreshView();

  function onSetupFieldInput(): void {
    if (activeAction === 'idle') {
      syncControls();
      setBannerState(elements.statusBanner, 'none', '');
    }
  }

  function onSetupSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void handleSave();
  }

  function onUnlockSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void handleUnlock();
  }

  function onAddDomainSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void handleAddDomain();
  }

  function onTestClick(): void {
    void handleTestConnection();
  }

  function onEndSessionClick(): void {
    void handleEndSession();
  }

  function onResetClick(): void {
    void handleResetAll();
  }

  function onPageHide(): void {
    elements.apiKeyInput.value = '';
    elements.unlockApiKeyInput.value = '';
  }

  doc.defaultView?.addEventListener('pagehide', onPageHide);
  elements.serverUrlInput.addEventListener('input', onSetupFieldInput);
  elements.apiKeyInput.addEventListener('input', onSetupFieldInput);
  elements.unlockApiKeyInput.addEventListener('input', onSetupFieldInput);
  elements.optionsForm.addEventListener('submit', onSetupSubmit);
  elements.unlockForm.addEventListener('submit', onUnlockSubmit);
  elements.addDomainForm.addEventListener('submit', onAddDomainSubmit);
  elements.testButton.addEventListener('click', onTestClick);
  elements.endSessionButton.addEventListener('click', onEndSessionClick);
  elements.resetButton.addEventListener('click', onResetClick);
}

if (typeof document !== 'undefined' && document.querySelector('[data-options-root]') !== null) {
  void bootstrapOptions(document, createFirefoxAdapter);
}
