# Stalwart Masked Email

Firefox Manifest V3 extension for creating masked email aliases on a Stalwart Mail Server via JMAP (`urn:stalwart:jmap`, `x:MaskedEmail/set`).

## Requirements

- Firefox 153.0 or newer.
- Stalwart Mail Server exposing `/jmap/session` over HTTPS with the `urn:stalwart:jmap` capability.
- Stalwart API key authorized to call `x:MaskedEmail/set`.

## Capabilities

- Prefills alias prefix, description, and site origin from the active tab URL.
- Supports custom prefixes or server-generated 16-character random prefixes.
- Manages optional additional email domains and default domain selection in settings.
- Configures optional alias expiration via presets or custom days, hours, and minutes (up to 3650 days).
- Copies the created alias to the clipboard and displays expiration time with local UTC offset.
- Retains created aliases in `browser.storage.session` (RAM-only) with automatic expiration pruning, domain-filtered re-copying on matching tabs, and a full session overview on empty tabs.
- Opens from the toolbar or via `Alt+Shift+M` (`Option+Shift+M` on macOS).
- Localized in English, Spanish, French, Russian, German, and Ukrainian.

## Screenshots

<details>
<summary>Show interface screenshots</summary>

<p>
  <img
    src=".github/screenshots/1.webp"
    alt="Settings setup view"
    width="643"
  >
</p>
<p>
  <img
    src=".github/screenshots/2.webp"
    alt="Configured settings and email domains"
    width="651"
  >
</p>
<p>
  <img
    src=".github/screenshots/3.webp"
    alt="Popup masked email form"
    width="370"
  >
</p>
<p>
  <img
    src=".github/screenshots/4.webp"
    alt="Created masked email result"
    width="358"
  >
</p>

</details>

## Security Model

- Zero runtime dependencies, no background scripts, and no content scripts.
- Static permissions are restricted to `activeTab`, `storage`, and `clipboardWrite`. Network access uses per-origin runtime grants (`optional_host_permissions: ["https://*/*"]`), revoked on reset or server origin change.
- Content Security Policy enforces `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src https:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`. All dynamic DOM text is assigned via `textContent`.
- API keys are never written to disk: non-secret server and domain settings reside in `browser.storage.local` (with automatic scrubbing of any legacy `apiKey` fields), while the active API key and created alias history reside strictly in `browser.storage.session` (RAM-only) under a write-only UI model, cleared on `End Session`, browser exit, and `pagehide`, and redacted from error messages.
- Private Browsing aliases are isolated from normal windows across Firefox's spanning session storage.
- All JMAP requests require HTTPS, `redirect: "error"`, `credentials: "omit"`, `cache: "no-store"`, `referrerPolicy: "no-referrer"`, a 10-second timeout, a 64 KB response size limit, and same-origin validation of `apiUrl`.
- No analytics, telemetry, or third-party network requests (`data_collection_permissions.required: ["none"]`).

## Prerequisites

Create a dedicated Stalwart API key for your account using Replace permissions with only two permissions:

- `Sign in to the server`
- `Masked emails Management: Create masked emails`

## Configuration

1. Open extension settings (opens automatically when unconfigured or when the browser session is locked).
2. Enter the HTTPS origin of your Stalwart server and your API key.
3. Select Verify & Save to grant host permission for that origin, verify `/jmap/session`, persist non-secret settings, and unlock the browser session in RAM.
4. On subsequent browser restarts, paste your API key into Verify & Unlock Session (or use End Session to wipe ephemeral credentials and alias history from memory).
5. Optionally add additional email domains and choose a default domain.

## Build from Source

Prerequisites: Linux or macOS, Node.js 26.x, and npm.

```bash
npm ci --ignore-scripts
npm run build
```

The production extension bundle is written to `dist/`. To test temporarily in Firefox, open `about:debugging#/runtime/this-firefox` and load `dist/manifest.json`. To produce an installable archive, run:

```bash
npx --no-install web-ext build --source-dir dist
```

## Verification

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run lint:ext
make static-scan
```

## License & Attribution

This extension is licensed under the [MIT License](LICENSE). It is an independent project and is not affiliated with, endorsed, or sponsored by Stalwart Labs LLC or the Mozilla Foundation.

Stalwart Mail Server is developed by [Stalwart Labs LLC](https://stalw.art) and licensed under the [GNU Affero General Public License v3.0 (AGPLv3)](https://github.com/stalwartlabs/stalwart/blob/main/LICENSE). Firefox is a trademark of the Mozilla Foundation.
