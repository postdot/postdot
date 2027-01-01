# ADR-127. Read Google Drive files selected for a project

Status proposed. Extends [project connections](ADR-124-project-services.md) and
[Notion pages](ADR-125-notion-project-pages.md).

An installation administrator registers a dedicated web client. Migration 0125 adds
the encrypted secret envelope to the public service settings table. Key rotation
and restore include it. Each editor authorizes against this installation directly.
The server uses the same session, single-use state, callback and PKCE checks as
Notion. Google Picker opens during consent and returns the selected IDs to the
server. No Google script, browser token, API key or relay is needed for this path.

Google describes the redirect under desktop and mobile, gives web client instructions
and allows an HTTPS callback. Confirm it works with a web client before shipping.
The embedded web picker would need a script and a bearer token. Do not silently
switch to that path.

The only scope is `drive.file`. It allows changes to individual files. Postdot only
reads. Google can retain access to files chosen on an earlier visit. The connecting
editor sees the latest selection and decides which files to add. The server checks
each file at Google before adding it. A folder does not authorize a recursive read.

Each file is a connected page with its own address, state, reading copy and refresh.
Docs and Slides export as text. Sheets supplies the displayed values on each tab.
Text and PDF downloads use the existing file reader. Search, private passage checks,
approval rules, reconnection and removal follow ADR-124. Replacing a connection
queues its existing sources again. A missing file fails independently. Renewal keeps
the previous refresh token when Google omits a new one. Disconnect locally and revoke
the app separately at Google. Revoking the app can affect other projects.

## Google documentation read on 2027-01-01

- [Picker redirect and selection](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker)
  and [embedded picker](https://developers.google.com/workspace/drive/picker/guides/web-picker)
- [Web client and offline access](https://developers.google.com/identity/protocols/oauth2/web-server)
  and [per-file authorization](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Drive exports](https://developers.google.com/workspace/drive/api/guides/ref-export-formats)
  and [spreadsheet fields](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get)
