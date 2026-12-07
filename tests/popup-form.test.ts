import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindDurationField,
  collectPopupElements,
  populateEmailDomainSelect,
  readDurationFromInputs,
  syncPresetHighlight,
  updatePrefixFeedbackAndPreview,
  validatePopupForm,
} from '../src/ui/popup-form.ts';
import { loadHtmlDocument } from './helpers.ts';

function emptyTranslate(): string {
  return '';
}

function noop(): void {}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('popup-form helpers', () => {
  it('populates email domain select, computes preview/feedback, and binds duration inputs', () => {
    const doc: Document = loadHtmlDocument('popup.html');
    const elements = collectPopupElements(doc);

    populateEmailDomainSelect(
      doc,
      elements,
      {
        defaultEmailDomain: '',
        emailDomains: [],
        serverOrigin: 'https://mail.example.com',
      },
      emptyTranslate,
    );
    expect(elements.emailDomainField.hidden).toBe(true);
    updatePrefixFeedbackAndPreview(elements, emptyTranslate, undefined);
    expect(elements.addressPreview.textContent).toBe('<random16>.<code16>@account-default');

    populateEmailDomainSelect(
      doc,
      elements,
      {
        defaultEmailDomain: '',
        emailDomains: ['alias.example.org'],
        serverOrigin: 'https://mail.example.com',
      },
      emptyTranslate,
    );
    expect(elements.emailDomainSelect.options.item(0)?.textContent).toBe('Account default');

    populateEmailDomainSelect(
      doc,
      elements,
      {
        accountDomain: 'example.com',
        defaultEmailDomain: 'alias.example.org',
        emailDomains: ['alias.example.org'],
        serverOrigin: 'https://mail.example.com',
      },
      emptyTranslate,
    );
    expect(elements.emailDomainField.hidden).toBe(false);
    expect(elements.emailDomainSelect.value).toBe('alias.example.org');
    expect(elements.emailDomainSelect.options.item(0)?.textContent).toBe(
      'Account default (example.com)',
    );

    elements.emailPrefixInput.value = 'shop';
    updatePrefixFeedbackAndPreview(elements, emptyTranslate, 'example.com');
    expect(elements.addressPreview.textContent).toBe('shop.<code16>@alias.example.org');
    expect(elements.clearPrefixButton.disabled).toBe(false);

    elements.emailPrefixInput.value = 'BAD!';
    updatePrefixFeedbackAndPreview(elements, emptyTranslate, 'example.com');
    expect(elements.prefixFeedback.classList.contains('field-hint-error')).toBe(true);

    const onChanged = vi.fn<() => void>();
    bindDurationField(elements.expHoursInput, 23, onChanged);

    const allowedKey = new KeyboardEvent('keydown', { cancelable: true, key: '5' });
    elements.expHoursInput.dispatchEvent(allowedKey);
    expect(allowedKey.defaultPrevented).toBe(false);

    const selectSpy = vi.spyOn(elements.expHoursInput, 'select');
    elements.expHoursInput.dispatchEvent(new Event('focus'));
    expect(selectSpy).toHaveBeenCalledTimes(1);

    elements.expHoursInput.value = '99';
    elements.expHoursInput.dispatchEvent(new Event('input'));
    expect(elements.expHoursInput.value).toBe('23');
    expect(onChanged).toHaveBeenCalledTimes(1);

    elements.expHoursInput.value = '5';
    elements.expHoursInput.dispatchEvent(new Event('blur'));
    expect(elements.expHoursInput.value).toBe('5');

    elements.expHoursInput.value = '';
    elements.expHoursInput.dispatchEvent(new Event('blur'));
    expect(elements.expHoursInput.value).toBe('0');

    syncPresetHighlight(elements.presetButtons, readDurationFromInputs(elements));
    expect(doc.querySelectorAll('.preset-btn-active')).toHaveLength(1);

    syncPresetHighlight(elements.presetButtons, null);
    expect(doc.querySelectorAll('.preset-btn-active')).toHaveLength(0);

    const lastPreset = elements.presetButtons[elements.presetButtons.length - 1];
    lastPreset?.removeAttribute('data-exp-days');
    lastPreset?.removeAttribute('data-exp-hours');
    lastPreset?.removeAttribute('data-exp-minutes');
    syncPresetHighlight(elements.presetButtons, { days: 0, hours: 0, minutes: 0 });
    expect(lastPreset?.classList.contains('preset-btn-active')).toBe(false);
  });

  it('validates all popup form fields, optional empty fields, and error branches', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const doc: Document = loadHtmlDocument('popup.html');
    const elements = collectPopupElements(doc);
    expect(validatePopupForm(elements, Date.now())).toEqual({
      ok: true,
      value: {},
    });

    elements.emailPrefixInput.value = 'custom_prefix';
    elements.descriptionInput.value = 'Shop Example';
    elements.forDomainInput.value = 'https://shop.example.org/signup';
    elements.expMinutesInput.value = '15';

    expect(validatePopupForm(elements, Date.now())).toEqual({
      ok: true,
      value: {
        description: 'Shop Example',
        emailPrefix: 'custom_prefix',
        expiresAt: '1970-01-01T00:15:00Z',
        forDomain: 'https://shop.example.org',
      },
    });

    elements.emailPrefixInput.value = 'bad!';
    expect(validatePopupForm(elements, Date.now())).toEqual({
      error: { code: 'email_prefix_invalid' },
      ok: false,
    });

    elements.emailPrefixInput.value = 'custom_prefix';
    elements.descriptionInput.value = 'bad\u0007desc';
    expect(validatePopupForm(elements, Date.now())).toEqual({
      error: { code: 'description_invalid' },
      ok: false,
    });

    elements.descriptionInput.value = 'Shop Example';
    elements.forDomainInput.value = 'ftp://shop.example.org';
    expect(validatePopupForm(elements, Date.now())).toEqual({
      error: { code: 'for_domain_invalid' },
      ok: false,
    });

    elements.forDomainInput.value = 'https://shop.example.org';
    const badOption = doc.createElement('option');
    badOption.value = 'bad_domain';
    badOption.textContent = 'bad_domain';
    elements.emailDomainSelect.appendChild(badOption);
    elements.emailDomainSelect.value = 'bad_domain';
    expect(validatePopupForm(elements, Date.now())).toEqual({
      error: { code: 'email_domain_invalid' },
      ok: false,
    });

    elements.emailDomainSelect.value = '';
    elements.expDaysInput.value = '99999';
    expect(validatePopupForm(elements, Date.now())).toEqual({
      error: { code: 'expiration_invalid' },
      ok: false,
    });

    bindDurationField(elements.expMinutesInput, 59, noop);
    const blocked = new KeyboardEvent('keydown', { cancelable: true, key: '+' });
    elements.expMinutesInput.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);
  });
});
