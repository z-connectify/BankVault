# Secure Banking Vault

Zero-knowledge encrypted banking account vault that stores every bank account as an individual AES-256-GCM encrypted JSON file inside a Google Drive `Bank` folder, backed by a local IndexedDB (Dexie) encrypted cache for offline access.

## Architecture & Security Design

- **Client-Side Zero-Knowledge Encryption (`src/services/cryptoService.ts`)**:
  - Key derivation: PBKDF2-HMAC-SHA256 with `600,000` enforced minimum iterations (`600,000–5,000,000`) and a unique 16-byte cryptographic random salt per envelope. Silent KDF downgrade attacks are rejected.
  - Passphrase policy: New vaults and password rotations enforce a `14`-character minimum (`16+` multi-word passphrase recommended). Existing vaults with shorter legacy passwords remain unlockable and display an upgrade recommendation in Settings.
  - Encryption: AES-256-GCM with a fresh 12-byte random nonce per encryption and Authenticated Additional Data (`vault-v1|<recordId>`) binding ciphertext to its record identifier and separating `vault_verifier` from `bank_*` records.
  - Tampered ciphertext, modified nonces/salts, or wrong master passwords fail GCM authentication and are rejected without modifying stored data.
  - Master passwords, plaintext card PINs/CVVs, and derived keys are never persisted to `localStorage`, `sessionStorage`, IndexedDB, cookies, logs, or Google Drive.

- **Session & UI Hardening (`src/hooks/useVaultController.ts`, `src/components/*`)**:
  - `lockVault()` clears decrypted account arrays, search filters, conflicts, and open sensitive modals, invalidates pending async operations via a lock epoch guard, and rotates the in-memory `KeyCache` session pepper.
  - Sensitive revealed fields automatically re-mask after 30 seconds (`AUTO_REMASK_MS = 30_000`), and password fields edit masked by default.
  - Optional **Auto-lock when tab or window is hidden** (`visibilitychange`) and configurable inactivity timeout (`5–60` minutes).

- **Google Drive Repository (`src/services/googleDriveService.ts`, `src/services/googleAuthService.ts`)**:
  - Uses least-privilege `https://www.googleapis.com/auth/drive.file` scope targeting `avijit.connectify@gmail.com`.
  - Automatically finds or creates the `Bank/` folder and stores only `Bank/vault-config.json` and `Bank/bank_<record-id>.json`.
  - Enforces account isolation using both email and Firebase UID metadata, validates Drive file IDs, applies a 30-second fetch timeout, and revokes the OAuth access token via `oauth2.googleapis.com/revoke` on disconnect.

- **Offline Cache, Conflict Sync & Encrypted Backups (`src/db/indexedDb.ts`, `src/services/bankService.ts`, `src/services/vaultService.ts`)**:
  - Uses Dexie + IndexedDB to store encrypted envelopes locally alongside sync metadata and a metadata-only legacy migration journal (never plaintext secrets).
  - Legacy plaintext migration exports encrypted `.zip` backups only (no plaintext backup downloads) and defaults `deleteOriginals` to `false` until explicitly opted in after post-upload decryption verification.
  - Exports `Bank.zip` containing only `vault-config.json` and encrypted `bank_<record-id>.json` files; validates archive paths (`..` and absolute paths rejected) and filename-to-`recordId` binding on import.

## Setup & Local Execution

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Run locally bound to loopback (`127.0.0.1`)**:
   ```bash
   npm run dev:local
   ```
   *(For strict production CSP testing locally, run `npm run build && npm run preview`.)*
3. **Run automated checks**:
   ```bash
   npm run lint && npm test && npx tsx --test src/tests/vaultCore.node.test.ts
   ```
4. **Production build**:
   ```bash
   npm run build
   ```

## Google Drive & Firebase Setup (`avijit.connectify@gmail.com`)

1. **OAuth Scope & Client**: Configured via `firebase-applet-config.json` with minimum `https://www.googleapis.com/auth/drive.file` scope (never commit OAuth client secrets or refresh tokens).
2. **Firebase Console**: Under **Authentication → Settings → Authorized domains**, add `localhost`, `127.0.0.1`, and your hosted domain (`<username>.github.io`).
3. **Google Cloud Console**:
   - Under **APIs & Services → Credentials**, verify your Web OAuth Client ID has `http://localhost:3000`, `http://127.0.0.1:3000`, and `https://<username>.github.io` in **Authorized JavaScript origins**.
   - Under **OAuth consent screen**, if Publishing Status is **Testing**, add `avijit.connectify@gmail.com` to **Test users**.

## GitHub Repository (`z-connectify`) & Hosting Hardening

1. **Keep the repository Private** and verify no real banking JSONs, `.env` files, private keys, or credentials exist in commit history before pushing:
   ```bash
   git log --all --stat
   git grep -iE 'AIza|client_secret|PRIVATE KEY|password|cvv'
   ```
2. **HTTP Security Headers**: `index.html` enforces a strict `<meta http-equiv="Content-Security-Policy">` (`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`). Because `<meta>` CSP cannot enforce `frame-ancestors`, serve the app over HTTPS with server/CDN headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: frame-ancestors 'none'`) when using a custom host/reverse proxy.

## Security Limitations & Threat Model

- **Browser/OS boundary**: While unlocked in an active browser tab, JavaScript holds the master password and decrypted records in browser heap memory (JS strings are immutable until garbage collection). A malicious browser extension or compromised OS/device with devtools/memory access can inspect active runtime state or brute-force cached IndexedDB ciphertext offline.
- **Offline brute-force defense relies on passphrase entropy**: PBKDF2 (`600,000` iterations) raises brute-force cost, and the UI adds a progressive cooldown after 5+ failed unlock attempts, but an attacker who obtains `Bank/*.json` or local IndexedDB files can test guesses offline without UI delays—use a high-entropy `16+` character passphrase.
- **Zero-knowledge recovery**: There is no server-side master password recovery. Keep verified encrypted backups (`Bank.zip`).
