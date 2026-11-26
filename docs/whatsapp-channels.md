# WhatsApp channels

The app has three independent WhatsApp integrations. They share the broadcast history but not
the connection.

## 1. Unofficial pairing (Baileys), page "Canais"

Scan a QR code and the number joins as a linked device. Used mainly to post alerts into a group.
The session is stored in `credentials/wa-session` (git-ignored). One number per installation.

The same page can send direct messages and run a list broadcast. Rules of the sender:

- image with caption, or text only; the call to action goes in the text as a plain link
  (native buttons are not delivered reliably through WhatsApp Web)
- 3 to 5 text variants are required, one is picked per message and lightly varied
- each message is split into 2 or 3 bubbles with typing simulation
- random delay between sends (default 12 to 28 seconds)
- up to 200 numbers per run; numbers that already received a message are skipped
- no pre-check of whether a number is on WhatsApp, since mass lookups were enough to get a
  number banned

## 2. Evolution API, page "Disparo Evolution"

Same sending rules, but the connection lives in an [Evolution API](https://github.com/EvolutionAPI/evolution-api)
server you host. The app talks to it over HTTP.

- up to 10 instances, each paired by QR from the UI
- list broadcasts are split round-robin across the connected instances; each instance keeps
  its own delay, so total time is roughly divided by the number of senders
- named message templates (up to 30), selectable and editable
- group contact export: lists the groups of a connected number and extracts participants.
  Participants exposed only as `@lid` identifiers have no phone number and are skipped.
- URL and API key are saved from the UI and stored encrypted

Evolution still drives WhatsApp Web underneath, so it does not lower the ban risk of a number.
Its advantage is operational: several numbers, a server that stays online and an HTTP API.

## 3. Official Meta Cloud API, page "Conversas (WA)"

Phone number id, access token, verify token and app secret are saved from the UI. The page
shows the webhook URL to register in the Meta app. Incoming messages and delivery statuses are
stored in `WaMessage` and shown as conversations. Free-form replies are only allowed inside the
24-hour customer window; outside it Meta requires an approved template.

Template management and bulk sending through this API are not implemented yet.
