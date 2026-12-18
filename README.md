# PineLock

PineLock protects individual images, videos and batches of both in your browser. The app contains no account system, analytics, remote libraries or upload endpoints. Keep a copy of the app and your passwords so you can decrypt your files in the future.

## Quick start

1. On a computer, open `dist/index.html` (also distributed as `PineLock.html`) in a current browser. You can disconnect from the internet. If your browser blocks local HTML, use a trusted HTTPS copy.
2. On Android, use current Chrome. On iPhone or iPad, use current Safari. Open the HTTPS version on phones. Some file preview apps only display a document and cannot run Web Crypto.
3. Select **Encrypt**, then **Browse files**. Select one or more images and videos, or drag them onto the file area. Use **Add files**, the individual remove buttons or **Clear all** to adjust the list. Common formats include JPG, PNG, WebP, GIF, HEIC, MOV, MP4, MKV and WebM. The browser may convert Photos library items. Use Files to supply the original bytes when that matters.
4. Use **Generate** and save the password in a password manager, or enter and confirm a unique, long passphrase of 12 or more characters. The generator uses 24 random characters. If you use Copy, your system clipboard or clipboard history can retain the password.
5. Select **Encrypt** and save the result. One file produces a .pine copy. Multiple files produce a ZIP of individual .pine files, all protected by the same password. Each file has its own random salt and key. Originals stay in place. A file in Downloads or Photos may sync elsewhere if you have cloud backup enabled.
6. Test recovery before deleting any original. Choose **Start over**, **Decrypt**, then select a PineLock ZIP directly or choose one or more .pine files, enter their shared password and choose **Decrypt**. For multiple files, extract the restored ZIP. It contains unencrypted media. Save the restored file somewhere private. On iPhone, look in Files → Downloads or use Share → Save to Files.

**Lost passwords cannot be recovered.** Keep backups of your .pine files and a separate secure backup of the passwords. PineLock cannot prevent access to the unencrypted originals. Only open media from trusted sources.

## Working with batches

- Use one password per selection. You can reuse a password manually across batches. PineLock does not remember it. Anyone with that password can open all files that use it.
- The ZIP is a transport container. Each .pine file has its own authenticated encryption. The number and sizes of files are visible. The ZIP as a whole does not authenticate which files belong together. Check your file count before discarding any originals.
- PineLock reads its own uncompressed ZIPs of .pine files. For other archives, extract them separately and choose the .pine files. Each .pine copy remains compatible with older PineLock versions.
- If an item cannot be decrypted, no completed batch download is offered. Check the password, or remove that item and retry the rest. Group files by password. If restored names clash, numeric suffixes keep both copies.

## Browser limits

- A selection of up to 1,000 files and 256 MiB of media in total is processed into an in-browser download. Available memory and storage can impose lower limits, particularly on phones. Keep the tab open until the result has been saved.
- Above 256 MiB and up to 32 GiB in total, PineLock requires the File System Access save picker, normally available in a top-level recent desktop Chrome or Edge window. Choose a **new** destination with the suggested extension. The browser may create an empty destination or stage data in a temporary file. PineLock closes the writer only after the entire operation succeeds and requests an abort on failure.
- If a password fails, check the exact spelling, spaces, case and original .pine file. If the file has been damaged or truncated, restore from a known good backup. There is no password reset or recovery key.
- Encrypted files use PineLock's own versioned format. This project has not had an independent security audit. Use a trusted copy of the app. A compromised device, malicious extension, replaced website or access to clipboard history may expose secrets.

## Format version 1

The public header is the eight ASCII bytes PINELOCK, byte 0x01, a fresh random 16-byte salt and an 8-byte random IV prefix. PBKDF2-HMAC-SHA-256 with 600,000 iterations over the UTF-8 password derives a non-exportable AES-256-GCM key. No password normalization or trimming is applied.

Each record uses a 12-byte IV consisting of the prefix and a big-endian 32-bit record index. The full header is additional authenticated data. Each record ends in a 16-byte authentication tag. Record zero encodes the sanitized name and original size as UTF-8 JSON padded with zero bytes to 1024 bytes. Records 1 onward contain up to 4 MiB of original file data each. The authenticated size fixes the exact expected file length and chunk count. Tampering, truncation, extension and record reordering fail verification. The format leaks media length. It does not identify the sender. File extensions are checked for compatibility, not as a malware scan.

## Build and test

The shipped HTML file includes its own styles, artwork, font and scripts. It has a restrictive content security policy and requires no runtime dependencies. Rebuild after changing source files to regenerate the script hashes.

```sh
python3 build.py
node --test tests/crypto.test.js
python3 -m http.server 3000 --bind 127.0.0.1 --directory dist
```

Use Node 22 or later for the crypto tests. For the browser tests, keep the local server running. In another terminal, run `python3 tests/browser.py` with Python Playwright, FFmpeg and Chromium installed. Set the CHROMIUM environment variable if the executable is outside /usr/bin/chromium. The browser tests cover individual and bulk round trips, cancellation, damaged inputs and duplicate names. The large-file tests simulate the destination writer. Mobile layout tests use Chromium touch emulation. For mobile access, serve only the dist directory on a trusted static HTTPS host without injected scripts.

DM Sans is bundled under the SIL Open Font License in src/font-license.txt and in the HTML file. The background landscape is AI-generated.

The bundled zip.js 2.27.0 core (BSD 3-Clause, src/vendor/zip-license.txt) handles ZIP packaging on the device. No external script requests are needed.

## Install PineLock as a PWA

Serve the entire dist folder on a trusted HTTPS origin. For testing on the
same computer, localhost works too. On Android or desktop Chrome or Edge,
use the browser menu to install PineLock. On iPhone, open the URL in Safari
and choose Share → Add to Home Screen. Open the installed app online once
before using it offline. Only app assets are cached.

To open the standalone desktop build from disk, use PineLock.html.
