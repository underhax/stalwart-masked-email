import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionMaskedEmail } from '../src/core/types.ts';
import { queryRequired } from '../src/ui/dom.ts';
import { renderSessionEmailList } from '../src/ui/popup-list.ts';
import { loadHtmlDocument, SYNTHETIC_MASKED_EMAIL } from './helpers.ts';

function emptyTranslate(): string {
  return '';
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('renderSessionEmailList', () => {
  it('renders addresses via textContent, formats metadata cleanly, highlights first item, and triggers onCopy', () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const listEl = queryRequired<HTMLElement>(doc, '#session-email-list');
    const onCopy = vi.fn<(email: string) => void>();

    const entries: SessionMaskedEmail[] = [
      {
        createdAt: '1970-01-01T00:00:00Z',
        description: 'shop.example.org',
        email: SYNTHETIC_MASKED_EMAIL,
        expiresAt: '1970-01-01T01:00:00Z',
        forDomain: 'https://www.shop.example.org',
        incognito: false,
      },
      {
        createdAt: '1970-01-01T00:00:01Z',
        description: 'Work Git',
        email: 'git.abc@example.org',
        forDomain: 'https://git.example.org',
        incognito: false,
      },
      {
        createdAt: '1970-01-01T00:00:02Z',
        email: 'manual.xyz@example.net',
        incognito: false,
      },
    ];

    renderSessionEmailList(doc, listEl, entries, {
      highlightFirst: true,
      onCopy,
      showDomainMeta: true,
      translate: emptyTranslate,
    });

    const items = listEl.querySelectorAll('.session-email-item');
    expect(items).toHaveLength(3);
    expect(items.item(0).classList.contains('session-email-item-recent')).toBe(true);
    expect(items.item(1).classList.contains('session-email-item-recent')).toBe(false);

    const firstMeta = items.item(0).querySelector('.session-email-meta')?.textContent ?? '';
    expect(firstMeta).toContain('shop.example.org · Expires:');
    expect(firstMeta).not.toContain('shop.example.org · shop.example.org');

    const secondMeta = items.item(1).querySelector('.session-email-meta')?.textContent ?? '';
    expect(secondMeta).toBe('git.example.org · Work Git');

    expect(items.item(2).querySelector('.session-email-meta')).toBeNull();

    const copyButtons = listEl.querySelectorAll<HTMLButtonElement>('.session-copy-btn');
    copyButtons.item(1).click();
    expect(onCopy).toHaveBeenCalledWith('git.abc@example.org');
  });

  it('hides domain prefix in site-scoped mode while preserving explicit description and expiration', () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const listEl = queryRequired<HTMLElement>(doc, '#session-email-list');
    const onCopy = vi.fn<(email: string) => void>();

    renderSessionEmailList(
      doc,
      listEl,
      [
        {
          createdAt: '1970-01-01T00:00:00Z',
          description: 'Secondary account',
          email: SYNTHETIC_MASKED_EMAIL,
          forDomain: 'https://www.shop.example.org',
          incognito: false,
        },
      ],
      {
        highlightFirst: false,
        onCopy,
        showDomainMeta: false,
        translate: emptyTranslate,
      },
    );

    const item = queryRequired<HTMLElement>(listEl, '.session-email-item');
    expect(item.classList.contains('session-email-item-recent')).toBe(false);
    expect(item.querySelector('.session-email-meta')?.textContent).toBe('Secondary account');

    renderSessionEmailList(
      doc,
      listEl,
      [
        {
          createdAt: '1970-01-01T00:00:00Z',
          email: SYNTHETIC_MASKED_EMAIL,
          expiresAt: 'not-a-date',
          forDomain: 'https://www.shop.example.org',
          incognito: false,
        },
      ],
      {
        highlightFirst: false,
        onCopy,
        showDomainMeta: true,
        translate: emptyTranslate,
      },
    );
    expect(queryRequired<HTMLElement>(listEl, '.session-email-meta').textContent).toBe(
      'shop.example.org',
    );
  });
});
