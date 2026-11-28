# OneHealth ID

Lifetime medical timeline linked to a unique patient ID (`m-XXXXXX` / `f-XXXXXX`), built with pure vanilla HTML, CSS, and ES modules backed by Supabase.

## Running Locally

Start a simple static HTTP server from the project root:

```bash
python -m http.server 8000
```

(Or use `python3 -m http.server 8000` depending on your system.)

Then open `http://localhost:8000` in your browser.

### Why ES Modules Need a Static Server

This project uses native browser ES modules (`<script type="module">` and `import ... from './...'`). When you open an HTML file directly via `file://`, browsers enforce strict CORS and MIME-type rules that block `file://` module imports across local files. Serving the directory over HTTP (`http://localhost:8000`) ensures scripts load with valid `application/javascript` MIME types and proper origin semantics.

## Project Structure (Scaffold)

```text
/
├── index.html                  # Login, signup, and role redirect (placeholder)
├── patient.html                # Patient portal (placeholder)
├── doctor.html                 # Doctor portal (placeholder)
├── pharmacist.html             # Pharmacist portal (placeholder)
├── lab.html                    # Lab technician portal (placeholder)
├── css/
│   ├── base.css                # Design tokens, reset, navbar, cards, buttons, inputs, badges, toasts
│   └── portal.css              # Portal-specific styles (placeholder)
└── js/
    ├── config.js               # SUPABASE_URL and SUPABASE_ANON_KEY
    ├── supabase.js             # Initialized Supabase client
    ├── auth.js                 # Auth helpers (placeholder)
    ├── ui.js                   # toast, setLoading, escapeHtml, formatDate, el
    ├── api.js                  # Supabase DB & storage calls (placeholder)
    ├── components/             # timeline.js, prescription-card.js, alert-banner.js, qr.js
    ├── portals/                # patient.js, doctor.js, pharmacist.js, lab.js
    └── viewers/                # xray.js, angiogram.js, ecg.js, vitals.js
```
