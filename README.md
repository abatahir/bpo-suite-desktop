# BPO Suite Desktop (unsigned, Windows first)

Electron shell that loads the live BPO Suite sites (bpoapps.io, erp./crm./hr./ms./sd.bpoapps.io) in one window with a sidebar.
All six apps share one profile, so the Directory sign-in (SSO) carries over. No app code or passwords are stored in this app.

- Run in dev: `npm install && npm start`
- Build installer (Windows): `npm run dist` -> `dist/*.exe` (unsigned: users see a one-time SmartScreen warning)
- Deep links: `bpoapps://erp/some/path` opens the app at https://erp.bpoapps.io/some/path
- The app adds `BPOSuiteDesktop/1.0` to the user-agent so the Directory can hide its "open in app" banner.
- Only `*.bpoapps.io` stays inside the app; other links open in the default browser.
