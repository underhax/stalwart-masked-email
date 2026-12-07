import type { SessionMaskedEmail, TranslateFn } from '../core/types.ts';
import { formatDisplayOrigin, formatLocalExpirationWithOffset } from '../core/validation.ts';
import { localizeMessage } from './dom.ts';

export interface SessionListRenderOptions {
  readonly highlightFirst: boolean;
  readonly onCopy: (email: string) => void;
  readonly showDomainMeta: boolean;
  readonly translate: TranslateFn;
}

function buildContextLabel(entry: SessionMaskedEmail, showDomainMeta: boolean): string {
  const hostLabel: string = showDomainMeta ? formatDisplayOrigin(entry.forDomain) : '';
  const descLabel: string = entry.description ?? '';
  if (hostLabel.length > 0 && descLabel.length > 0) {
    return hostLabel === descLabel ? hostLabel : `${hostLabel} · ${descLabel}`;
  }
  return hostLabel.length > 0 ? hostLabel : descLabel;
}

function buildEntryMetaText(
  entry: SessionMaskedEmail,
  showDomainMeta: boolean,
  translate: TranslateFn,
): string {
  const parts: string[] = [];
  const contextLabel: string = buildContextLabel(entry, showDomainMeta);
  if (contextLabel.length > 0) {
    parts.push(contextLabel);
  }
  if (entry.expiresAt !== undefined) {
    const formatted: string | null = formatLocalExpirationWithOffset(entry.expiresAt);
    if (formatted !== null) {
      parts.push(localizeMessage(translate, 'resultExpires', `Expires: ${formatted}`, formatted));
    }
  }
  return parts.join(' · ');
}

function createSessionEmailItem(
  doc: Document,
  entry: SessionMaskedEmail,
  isRecent: boolean,
  options: SessionListRenderOptions,
): HTMLLIElement {
  const item: HTMLLIElement = doc.createElement('li');
  item.className = isRecent ? 'session-email-item session-email-item-recent' : 'session-email-item';

  const row: HTMLDivElement = doc.createElement('div');
  row.className = 'session-email-row';

  const addressEl: HTMLElement = doc.createElement('code');
  addressEl.className = 'session-email-address';
  addressEl.textContent = entry.email;

  const copyButton: HTMLButtonElement = doc.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'btn btn-primary btn-compact session-copy-btn';
  copyButton.textContent = localizeMessage(options.translate, 'btnCopy', 'Copy');
  function onCopyClick(): void {
    options.onCopy(entry.email);
  }
  copyButton.addEventListener('click', onCopyClick);

  row.appendChild(addressEl);
  row.appendChild(copyButton);
  item.appendChild(row);

  const metaText: string = buildEntryMetaText(entry, options.showDomainMeta, options.translate);
  if (metaText.length > 0) {
    const metaEl: HTMLParagraphElement = doc.createElement('p');
    metaEl.className = 'session-email-meta';
    metaEl.textContent = metaText;
    item.appendChild(metaEl);
  }

  return item;
}

export function renderSessionEmailList(
  doc: Document,
  listElement: HTMLElement,
  entries: readonly SessionMaskedEmail[],
  options: SessionListRenderOptions,
): void {
  const nodes: HTMLLIElement[] = [];
  for (const [index, entry] of entries.entries()) {
    nodes.push(createSessionEmailItem(doc, entry, options.highlightFirst && index === 0, options));
  }
  listElement.replaceChildren(...nodes);
}
