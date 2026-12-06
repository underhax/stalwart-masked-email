import { type BrowserAdapter, createFirefoxAdapter } from '../adapter/firefox.ts';
import { discoverSession } from '../core/jmap.ts';
import {
  loadStoredSettings,
  MAX_EMAIL_DOMAINS,
  persistSettingsAndSyncPermissions,
  resetAllSettings,
  saveDomainSettings,
  toSettingsView,
  validateSaveSettingsInput,
} from '../core/storage.ts';
import type {
  JmapError,
  JmapSession,
  Result,
  SettingsView,
  StorageError,
  StoredSettings,
  ValidationError,
} from '../core/types.ts';
import { validateEmailDomain } from '../core/validation.ts';
import {
  applyI18n,
  formatJmapError,
  formatStorageError,
  formatValidationError,
  localizeMessage,
  queryRequired,
  setBannerState,
} from './dom.ts';

type ActiveAction = 'idle' | 'saving' | 'testing';

interface OptionsElements {
  readonly addDomainButton: HTMLButtonElement;
  readonly addDomainForm: HTMLFormElement;
  readonly apiKeyInput: HTMLInputElement;
  readonly configuredSection: HTMLElement;
  readonly configuredServer: HTMLElement;
  readonly domainList: HTMLElement;
  readonly newDomainInput: HTMLInputElement;
  readonly optionsForm: HTMLFormElement;
  readonly resetButton: HTMLButtonElement;
  readonly saveButton: HTMLButtonElement;
  readonly serverUrlInput: HTMLInputElement;
  readonly setupSection: HTMLElement;
  readonly statusBanner: HTMLElement;
  readonly testButton: HTMLButtonElement;
}

function collectOptionsElements(doc: Document): OptionsElements {
  return {
    addDomainButton: queryRequired<HTMLButtonElement>(doc, '#add-domain-button'),
    addDomainForm: queryRequired<HTMLFormElement>(doc, '#add-domain-form'),
    apiKeyInput: queryRequired<HTMLInputElement>(doc, '#api-key'),
    configuredSection: queryRequired<HTMLElement>(doc, '#configured-section'),
    configuredServer: queryRequired<HTMLElement>(doc, '#configured-server'),
    domainList: queryRequired<HTMLElement>(doc, '#domain-list'),
    newDomainInput: queryRequired<HTMLInputElement>(doc, '#new-domain-input'),
    optionsForm: queryRequired<HTMLFormElement>(doc, '#options-form'),
    resetButton: queryRequired<HTMLButtonElement>(doc, '#reset-button'),
    saveButton: queryRequired<HTMLButtonElement>(doc, '#save-button'),
    serverUrlInput: queryRequired<HTMLInputElement>(doc, '#server-url'),
    setupSection: queryRequired<HTMLElement>(doc, '#setup-section'),
    statusBanner: queryRequired<HTMLElement>(doc, '#options-status'),
    testButton: queryRequired<HTMLButtonElement>(doc, '#test-button'),
  };
}

function applyControlStates(
  elements: OptionsElements,
  currentSettings: StoredSettings | null,
  activeAction: ActiveAction,
  adapter: BrowserAdapter,
): void {
  const busy: boolean = activeAction !== 'idle';
  const serverTrimmed: string = elements.serverUrlInput.value.trim();
  const keyTrimmed: string = elements.apiKeyInput.value.trim();
  elements.saveButton.disabled =
    busy || currentSettings !== null || serverTrimmed.length === 0 || keyTrimmed.length === 0;
  elements.testButton.disabled = busy || currentSettings === null;
  elements.resetButton.disabled = busy || currentSettings === null;
  elements.addDomainButton.disabled = busy || currentSettings === null;
  elements.saveButton.textContent =
    activeAction === 'saving'
      ? localizeMessage(adapter.translate, 'btnSaving', 'Verifying & Saving...')
      : localizeMessage(adapter.translate, 'btnSave', 'Verify & Save');
  elements.testButton.textContent =
    activeAction === 'testing'
      ? localizeMessage(adapter.translate, 'btnTesting', 'Testing...')
      : localizeMessage(adapter.translate, 'btnTestConnection', 'Test Connection');
}

function buildAccountDefaultLabel(
  accountDomain: string | undefined,
  adapter: BrowserAdapter,
): string {
  if (accountDomain !== undefined) {
    return localizeMessage(
      adapter.translate,
      'domainAccountDefaultWithHost',
      `Account default (${accountDomain})`,
      accountDomain,
    );
  }
  return localizeMessage(adapter.translate, 'domainAccountDefault', 'Account default');
}

function createDomainRadioRow(
  doc: Document,
  domainValue: string,
  labelText: string,
  checked: boolean,
  onSelect: (domainValue: string) => void,
  removeAction?: {
    readonly ariaLabel: string;
    readonly onRemove: (domainValue: string) => void;
  },
): HTMLElement {
  const row: HTMLDivElement = doc.createElement('div');
  row.className = 'domain-row';

  const label: HTMLLabelElement = doc.createElement('label');
  label.className = 'domain-radio-label';

  const radio: HTMLInputElement = doc.createElement('input');
  radio.type = 'radio';
  radio.name = 'default-email-domain';
  radio.value = domainValue;
  radio.checked = checked;
  function onRadioChange(): void {
    onSelect(domainValue);
  }
  radio.addEventListener('change', onRadioChange);

  const nameSpan: HTMLSpanElement = doc.createElement('span');
  nameSpan.className = 'domain-name';
  nameSpan.textContent = labelText;

  label.appendChild(radio);
  label.appendChild(nameSpan);
  row.appendChild(label);

  if (removeAction !== undefined) {
    const onRemoveCallback: (value: string) => void = removeAction.onRemove;
    const removeButton: HTMLButtonElement = doc.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'btn btn-icon domain-remove-btn';
    removeButton.textContent = '×';
    removeButton.setAttribute('aria-label', removeAction.ariaLabel);
    function onRemoveClick(): void {
      onRemoveCallback(domainValue);
    }
    removeButton.addEventListener('click', onRemoveClick);
    row.appendChild(removeButton);
  }

  return row;
}

function renderDomainList(
  doc: Document,
  elements: OptionsElements,
  view: SettingsView,
  adapter: BrowserAdapter,
  onSelectDefault: (domainValue: string) => void,
  onRemoveDomain: (domainValue: string) => void,
): void {
  const nodes: HTMLElement[] = [
    createDomainRadioRow(
      doc,
      '',
      buildAccountDefaultLabel(view.accountDomain, adapter),
      view.defaultEmailDomain === '',
      onSelectDefault,
    ),
  ];
  const removeAriaLabel: string = localizeMessage(
    adapter.translate,
    'btnRemoveDomainAria',
    'Remove domain',
  );
  for (const domain of view.emailDomains) {
    nodes.push(
      createDomainRadioRow(
        doc,
        domain,
        domain,
        view.defaultEmailDomain === domain,
        onSelectDefault,
        {
          ariaLabel: removeAriaLabel,
          onRemove: onRemoveDomain,
        },
      ),
    );
  }
  elements.domainList.replaceChildren(...nodes);
}

function renderOptionsSectionVisibility(
  doc: Document,
  elements: OptionsElements,
  view: SettingsView,
  adapter: BrowserAdapter,
  onSelectDefault: (domainValue: string) => void,
  onRemoveDomain: (domainValue: string) => void,
): void {
  elements.apiKeyInput.value = '';
  if (!view.hasApiKey) {
    elements.setupSection.hidden = false;
    elements.configuredSection.hidden = true;
    elements.configuredServer.textContent = '';
    elements.domainList.replaceChildren();
    return;
  }
  elements.setupSection.hidden = true;
  elements.configuredSection.hidden = false;
  elements.configuredServer.textContent = view.serverOrigin;
  renderDomainList(doc, elements, view, adapter, onSelectDefault, onRemoveDomain);
}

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

export async function bootstrapOptions(
  doc: Document = document,
  adapterFactory: () => BrowserAdapter = createFirefoxAdapter,
): Promise<void> {
  const adapter: BrowserAdapter = adapterFactory();
  applyI18n(doc, adapter.translate);
  const elements: OptionsElements = collectOptionsElements(doc);
  let currentSettings: StoredSettings | null = null;
  let activeAction: ActiveAction = 'idle';

  function refreshView(): void {
    renderOptionsSectionVisibility(
      doc,
      elements,
      toSettingsView(currentSettings),
      adapter,
      onSelectDefaultDomain,
      onRemoveDomainClick,
    );
    applyControlStates(elements, currentSettings, activeAction, adapter);
  }

  async function applyDomainUpdate(
    nextDomains: readonly string[],
    nextDefaultDomain: string,
  ): Promise<boolean> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return false;
    }
    activeAction = 'saving';
    applyControlStates(elements, currentSettings, activeAction, adapter);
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

  async function verifyAndSave(validatedSettings: StoredSettings): Promise<void> {
    const granted: boolean = await adapter.permissions.requestOrigin(
      validatedSettings.serverOrigin,
    );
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
      validatedSettings.serverOrigin,
      validatedSettings.apiKey,
      adapter.fetchHttp,
    );
    if (!sessionResult.ok) {
      await revokeUnverifiedOriginIfNeeded(
        validatedSettings.serverOrigin,
        currentSettings,
        adapter,
      );
      setBannerState(
        elements.statusBanner,
        'error',
        formatJmapError(sessionResult.error, adapter.translate),
      );
      return;
    }

    const settingsToPersist: StoredSettings = {
      ...(sessionResult.value.accountDomain !== undefined
        ? { accountDomain: sessionResult.value.accountDomain }
        : {}),
      ...validatedSettings,
    };

    const previousOrigin: string | null = currentSettings?.serverOrigin ?? null;
    const persistResult: Result<SettingsView, StorageError> =
      await persistSettingsAndSyncPermissions(
        settingsToPersist,
        previousOrigin,
        adapter.storage,
        adapter.permissions,
      );
    if (!persistResult.ok) {
      await revokeUnverifiedOriginIfNeeded(
        validatedSettings.serverOrigin,
        currentSettings,
        adapter,
      );
      setBannerState(
        elements.statusBanner,
        'error',
        formatStorageError(persistResult.error, adapter.translate),
      );
      return;
    }

    currentSettings = settingsToPersist;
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
    const validated: Result<StoredSettings, ValidationError> = validateSaveSettingsInput(
      {
        newApiKey: elements.apiKeyInput.value,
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
    applyControlStates(elements, currentSettings, activeAction, adapter);
    setBannerState(elements.statusBanner, 'none', '');

    try {
      await verifyAndSave(validated.value);
    } finally {
      activeAction = 'idle';
      applyControlStates(elements, currentSettings, activeAction, adapter);
    }
  }

  async function handleTestConnection(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return;
    }
    activeAction = 'testing';
    applyControlStates(elements, currentSettings, activeAction, adapter);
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
        currentSettings.apiKey,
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
      applyControlStates(elements, currentSettings, activeAction, adapter);
    }
  }

  async function handleResetAll(): Promise<void> {
    if (activeAction !== 'idle' || currentSettings === null) {
      return;
    }
    activeAction = 'saving';
    applyControlStates(elements, currentSettings, activeAction, adapter);
    try {
      const resetResult: Result<void, StorageError> = await resetAllSettings(
        adapter.storage,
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
      applyControlStates(elements, currentSettings, activeAction, adapter);
    }
  }

  const initialLoad: Result<StoredSettings | null, StorageError> = await loadStoredSettings(
    adapter.storage,
  );
  if (initialLoad.ok) {
    currentSettings = initialLoad.value;
    if (currentSettings !== null) {
      elements.serverUrlInput.value = currentSettings.serverOrigin;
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
      applyControlStates(elements, currentSettings, activeAction, adapter);
      setBannerState(elements.statusBanner, 'none', '');
    }
  }

  function onSetupSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void handleSave();
  }

  function onAddDomainSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void handleAddDomain();
  }

  function onTestClick(): void {
    void handleTestConnection();
  }

  function onResetClick(): void {
    void handleResetAll();
  }

  function onPageHide(): void {
    elements.apiKeyInput.value = '';
  }

  doc.defaultView?.addEventListener('pagehide', onPageHide);
  elements.serverUrlInput.addEventListener('input', onSetupFieldInput);
  elements.apiKeyInput.addEventListener('input', onSetupFieldInput);
  elements.optionsForm.addEventListener('submit', onSetupSubmit);
  elements.addDomainForm.addEventListener('submit', onAddDomainSubmit);
  elements.testButton.addEventListener('click', onTestClick);
  elements.resetButton.addEventListener('click', onResetClick);
}

if (typeof document !== 'undefined' && document.querySelector('[data-options-root]') !== null) {
  void bootstrapOptions(document, createFirefoxAdapter);
}
