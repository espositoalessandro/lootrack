# lootrack
Angular based budgeting application

## Google Sheets connection

The web app uses Google Identity Services and Google Picker with the per-file `drive.file` scope. It does not contain a hardcoded spreadsheet ID or browser API key.

1. Enable Google Picker API, Google Drive API and Google Sheets API in the Lootrack Google Cloud project (project number 301925252646).
2. Create a browser API key restricted to the Picker API and HTTP referrers for your web app (`https://espositoalessandro.github.io/*`, `http://localhost:4200/*` for local development, and `https://docs.google.com/*`, as required by Picker). Use separate development and production keys if desired.
3. Set the key in Settings → Sync → Google Picker browser API key. The key is saved locally in the browser, not in the repository.
4. Select a Lootrack workbook with Google Picker, then use Synchronize now. Reconnecting to the same workbook preserves the outbox. Selecting a different workbook replaces the local cache only if there are no pending mutations. This never writes to the remote workbook during selection. Close other Lootrack tabs before switching.

See https://developers.google.com/workspace/drive/picker/guides/web-picker for Google Cloud setup.
