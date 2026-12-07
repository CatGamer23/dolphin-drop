File structure layout:

```
dolphin-drop/
├── package.json
├── bunfig.toml
├── .env.example
├── storage/
│   ├── lost_and_found.sqlite        # Created automatically at runtime
│   └── uploads/                     # Created automatically for compressed JPEGs
├── server/
│   ├── index.ts                     # HTTP server, static/upload routes, CRUD API
│   ├── db.ts                        # SQLite schema & queries (JSON image list)
│   ├── images.ts                    # Magic-byte validation & <12 MB compression loop
│   └── auth.ts                      # Single-admin token auth
└── client/
    ├── index.html                   # Single-page markup, card carousel & modals
    ├── styles.css                   # Slate/blue-grey theme + near-full overlay
    └── app.js                       # Alpine.js state, carousel controls & Axios calls
```