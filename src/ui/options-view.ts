import type { SettingsView, TranslateFn } from '../core/types.ts';
import { localizeMessage, queryRequired } from './dom.ts';

export type OptionsActiveAction = 'idle' | 'saving' | 'testing' | 'unlocking';

export interface OptionsElements {
  readonly addDomainButton: HTMLButtonElement;
  readonly addDomainForm: HTMLFormElement;
  readonly apiKeyInput: HTMLInputElement;
  readonly configuredSection: HTMLElement;
  readonly configuredServer: HTMLElement;
  readonly domainList: HTMLElement;
  readonly endSessionButton: HTMLButtonElement;
  readonly newDomainInput: HTMLInputElement;
  readonly optionsForm: HTMLFormElement;
  readonly resetButton: HTMLButtonElement;
  readonly saveButton: HTMLButtonElement;
  readonly serverUrlInput: HTMLInputElement;
  readonly sessionStatusBadge: HTMLElement;
  readonly setupSection: HTMLElement;
  readonly statusBanner: HTMLElement;
  readonly testButton: HTMLButtonElement;
  readonly unlockApiKeyInput: HTMLInputElement;
  readonly unlockButton: HTMLButtonElement;
  readonly unlockForm: HTMLFormElement;
  readonly unlockSection: HTMLElement;
}

export function collectOptionsElements(doc: Document): OptionsElements {
  return {
    addDomainButton: queryRequired<HTMLButtonElement>(doc, '#add-domain-button'),
    addDomainForm: queryRequired<HTMLFormElement>(doc, '#add-domain-form'),
    apiKeyInput: queryRequired<HTMLInputElement>(doc, '#api-key'),
    configuredSection: queryRequired<HTMLElement>(doc, '#configured-section'),
    configuredServer: queryRequired<HTMLElement>(doc, '#configured-server'),
    domainList: queryRequired<HTMLElement>(doc, '#domain-list'),
    endSessionButton: queryRequired<HTMLButtonElement>(doc, '#end-session-button'),
    newDomainInput: queryRequired<HTMLInputElement>(doc, '#new-domain-input'),
    optionsForm: queryRequired<HTMLFormElement>(doc, '#options-form'),
    resetButton: queryRequired<HTMLButtonElement>(doc, '#reset-button'),
    saveButton: queryRequired<HTMLButtonElement>(doc, '#save-button'),
    serverUrlInput: queryRequired<HTMLInputElement>(doc, '#server-url'),
    sessionStatusBadge: queryRequired<HTMLElement>(doc, '#session-status-badge'),
    setupSection: queryRequired<HTMLElement>(doc, '#setup-section'),
    statusBanner: queryRequired<HTMLElement>(doc, '#options-status'),
    testButton: queryRequired<HTMLButtonElement>(doc, '#test-button'),
    unlockApiKeyInput: queryRequired<HTMLInputElement>(doc, '#unlock-api-key'),
    unlockButton: queryRequired<HTMLButtonElement>(doc, '#unlock-button'),
    unlockForm: queryRequired<HTMLFormElement>(doc, '#unlock-form'),
    unlockSection: queryRequired<HTMLElement>(doc, '#unlock-section'),
  };
}

export function applyControlStates(
  elements: OptionsElements,
  view: SettingsView,
  activeAction: OptionsActiveAction,
  translate: TranslateFn,
): void {
  const busy: boolean = activeAction !== 'idle';
  const serverTrimmed: string = elements.serverUrlInput.value.trim();
  const keyTrimmed: string = elements.apiKeyInput.value.trim();
  const unlockTrimmed: string = elements.unlockApiKeyInput.value.trim();

  elements.saveButton.disabled =
    busy || view.isConfigured || serverTrimmed.length === 0 || keyTrimmed.length === 0;
  elements.unlockButton.disabled =
    busy || !view.isConfigured || view.hasSessionKey || unlockTrimmed.length === 0;
  elements.testButton.disabled = busy || !view.isConfigured || !view.hasSessionKey;
  elements.endSessionButton.disabled = busy || !view.isConfigured || !view.hasSessionKey;
  elements.resetButton.disabled = busy || !view.isConfigured;
  elements.addDomainButton.disabled = busy || !view.isConfigured;

  elements.saveButton.textContent =
    activeAction === 'saving'
      ? localizeMessage(translate, 'btnSaving', 'Verifying & Saving...')
      : localizeMessage(translate, 'btnSave', 'Verify & Save');
  elements.unlockButton.textContent =
    activeAction === 'unlocking'
      ? localizeMessage(translate, 'btnUnlocking', 'Verifying & Unlocking...')
      : localizeMessage(translate, 'btnUnlock', 'Verify & Unlock Session');
  elements.testButton.textContent =
    activeAction === 'testing'
      ? localizeMessage(translate, 'btnTesting', 'Testing...')
      : localizeMessage(translate, 'btnTestConnection', 'Test Connection');
}

function buildAccountDefaultLabel(
  accountDomain: string | undefined,
  translate: TranslateFn,
): string {
  if (accountDomain !== undefined) {
    return localizeMessage(
      translate,
      'domainAccountDefaultWithHost',
      `Account default (${accountDomain})`,
      accountDomain,
    );
  }
  return localizeMessage(translate, 'domainAccountDefault', 'Account default');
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
  translate: TranslateFn,
  onSelectDefault: (domainValue: string) => void,
  onRemoveDomain: (domainValue: string) => void,
): void {
  const nodes: HTMLElement[] = [
    createDomainRadioRow(
      doc,
      '',
      buildAccountDefaultLabel(view.accountDomain, translate),
      view.defaultEmailDomain === '',
      onSelectDefault,
    ),
  ];
  const removeAriaLabel: string = localizeMessage(
    translate,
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

export function renderOptionsSectionVisibility(
  doc: Document,
  elements: OptionsElements,
  view: SettingsView,
  translate: TranslateFn,
  onSelectDefault: (domainValue: string) => void,
  onRemoveDomain: (domainValue: string) => void,
): void {
  elements.apiKeyInput.value = '';
  elements.unlockApiKeyInput.value = '';
  if (!view.isConfigured) {
    elements.setupSection.hidden = false;
    elements.configuredSection.hidden = true;
    elements.unlockSection.hidden = true;
    elements.configuredServer.textContent = '';
    elements.domainList.replaceChildren();
    return;
  }

  elements.setupSection.hidden = true;
  elements.configuredSection.hidden = false;
  elements.configuredServer.textContent = view.serverOrigin;
  elements.unlockSection.hidden = view.hasSessionKey;
  elements.testButton.hidden = !view.hasSessionKey;
  elements.endSessionButton.hidden = !view.hasSessionKey;

  elements.sessionStatusBadge.classList.toggle('status-badge-active', view.hasSessionKey);
  elements.sessionStatusBadge.classList.toggle('status-badge-locked', !view.hasSessionKey);
  elements.sessionStatusBadge.textContent = view.hasSessionKey
    ? localizeMessage(translate, 'statusSessionActive', 'Active (session)')
    : localizeMessage(translate, 'statusSessionLocked', 'Session locked');

  renderDomainList(doc, elements, view, translate, onSelectDefault, onRemoveDomain);
}
