import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface GeckoSettings {
  readonly data_collection_permissions?: {
    readonly required?: readonly string[];
  };
  readonly id?: string;
  readonly strict_min_version?: string;
}

interface ManifestCsp {
  readonly extension_pages?: string;
}

interface ManifestJson {
  readonly background?: unknown;
  readonly browser_specific_settings?: {
    readonly gecko?: GeckoSettings;
  };
  readonly content_scripts?: unknown;
  readonly content_security_policy?: ManifestCsp;
  readonly default_locale?: string;
  readonly host_permissions?: unknown;
  readonly manifest_version?: number;
  readonly optional_host_permissions?: readonly string[];
  readonly optional_permissions?: unknown;
  readonly options_ui?: {
    readonly open_in_tab?: boolean;
    readonly page?: string;
  };
  readonly permissions?: readonly string[];
  readonly version?: string;
}

function readJsonFile<T>(relativePath: string): T {
  const raw: string = readFileSync(resolve(process.cwd(), relativePath), 'utf8');
  return JSON.parse(raw) as T;
}

describe('manifest, icon, and i18n security invariants', () => {
  it('enforces least-privilege Manifest V3 configuration', () => {
    const manifest: ManifestJson = readJsonFile<ManifestJson>('public/manifest.json');

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.default_locale).toBe('en');
    expect(manifest.permissions).toEqual(['activeTab', 'storage', 'clipboardWrite']);
    expect(manifest.optional_host_permissions).toEqual(['https://*/*']);
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.background).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.options_ui).toEqual({
      open_in_tab: true,
      page: 'options.html',
    });

    const gecko: GeckoSettings | undefined = manifest.browser_specific_settings?.gecko;
    expect(gecko?.strict_min_version).toBe('153.0');
    expect(gecko?.id).toMatch(
      /^\{[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}$/u,
    );
    expect(gecko?.data_collection_permissions).toEqual({
      required: ['none'],
    });

    const pageCsp: string | undefined = manifest.content_security_policy?.extension_pages;
    expect(typeof pageCsp).toBe('string');
    expect(String(pageCsp)).toContain("default-src 'none'");
    expect(String(pageCsp)).toContain("script-src 'self'");
    expect(String(pageCsp)).not.toContain('unsafe-inline');
    expect(String(pageCsp)).not.toContain('unsafe-eval');
  });

  it('verifies SVG icon includes viewBox, title, and zero scripts/styles', () => {
    const svg: string = readFileSync(resolve(process.cwd(), 'public/icons/icon.svg'), 'utf8');
    expect(svg).toContain('viewBox="0.5 0.5 23 23"');
    expect(svg).toContain('<title>');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('style=');
  });

  it('verifies CSS ensures [hidden] overrides flex component display rules', () => {
    const css: string = readFileSync(resolve(process.cwd(), 'src/ui/styles.css'), 'utf8');
    expect(css).toContain('.field[hidden]');
    expect(css).toContain('.card[hidden]');
    expect(css).toContain('.section-stack[hidden]');
    expect(css).toContain('.session-email-list[hidden]');
    expect(css).toContain('.stack-form[hidden]');
    expect(css).toContain('.unlock-section[hidden]');
  });

  it('verifies all __MSG_*__ manifest placeholders and HTML data-i18n* keys exist across all supported locales', () => {
    const locales: readonly string[] = ['en', 'de', 'es', 'fr', 'ru', 'uk'];
    interface LocaleEntry {
      readonly message?: string;
      readonly placeholders?: Record<string, unknown>;
    }
    const enMessages: Record<string, LocaleEntry> = readJsonFile<Record<string, LocaleEntry>>(
      'public/_locales/en/messages.json',
    );
    function compareStrings(a: string, b: string): number {
      return a.localeCompare(b);
    }

    const enKeys: readonly string[] = Object.keys(enMessages).sort(compareStrings);

    for (const locale of locales) {
      const catalog: Record<string, LocaleEntry> = readJsonFile<Record<string, LocaleEntry>>(
        `public/_locales/${locale}/messages.json`,
      );
      expect(Object.keys(catalog).sort(compareStrings)).toEqual(enKeys);
      for (const key of enKeys) {
        const enEntry: LocaleEntry | undefined = enMessages[key];
        const entry: LocaleEntry | undefined = catalog[key];
        expect(typeof entry?.message).toBe('string');
        expect((entry?.message ?? '').trim().length).toBeGreaterThan(0);
        expect(entry?.placeholders).toEqual(enEntry?.placeholders);
      }
    }

    const manifestRaw: string = readFileSync(
      resolve(process.cwd(), 'public/manifest.json'),
      'utf8',
    );
    for (const match of manifestRaw.matchAll(/__MSG_(?<key>[A-Za-z0-9_]+)__/gu)) {
      const key: string = match[1] ?? '';
      expect(Object.hasOwn(enMessages, key)).toBe(true);
    }

    for (const htmlFile of ['popup.html', 'options.html']) {
      const htmlRaw: string = readFileSync(resolve(process.cwd(), htmlFile), 'utf8');
      for (const match of htmlRaw.matchAll(/data-i18n(?:-[a-z-]+)?="(?<key>[A-Za-z0-9_]+)"/gu)) {
        const key: string = match[1] ?? '';
        expect(Object.hasOwn(enMessages, key)).toBe(true);
      }
    }
  });

  it('keeps extension version synchronized across manifest.json, package.json, and package-lock.json', () => {
    interface PackageJson {
      readonly version?: string;
    }
    interface PackageLockJson {
      readonly packages?: Record<string, { readonly version?: string }>;
      readonly version?: string;
    }

    const manifest: ManifestJson = readJsonFile<ManifestJson>('public/manifest.json');
    const pkg: PackageJson = readJsonFile<PackageJson>('package.json');
    const lock: PackageLockJson = readJsonFile<PackageLockJson>('package-lock.json');

    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(pkg.version).toBe(manifest.version);
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages?.['']?.version).toBe(manifest.version);
  });
});
