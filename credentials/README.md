# credentials/

Local-only folder. Everything here except this file is ignored by git.

Put the files referenced by `.env` in this folder:

- BigQuery service account JSON keys (`GOOGLE_APPLICATION_CREDENTIALS_*`)
- `wa-session/`, created automatically when you pair the unofficial WhatsApp channel by QR code

Use read-only service accounts for the data sources. The API only runs `SELECT` / `WITH` statements, but a read-only key is still the right default.
