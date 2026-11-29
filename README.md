# Hajj Atlas — Hajj Agency Viewer

An HTML, CSS and JavaScript directory backed by a relational database. The Hajj 2027 edition contains all 712 distinct licences in Bangladesh’s official active and pre-registration agency lists, covering 36 districts. The source snapshot was collected on 28 November 2026.

## Run locally

Requires Node.js 22.13 or newer. The application has no third-party runtime dependencies.

```sh
npm start
```

Open **http://127.0.0.1:4173**. The first API request imports the snapshot into `.local/hajj-atlas.sqlite`. Later restarts retain contributions. Set `PORT` to choose another local port or `ATLAS_DB` to use a different SQLite file. The local server binds to loopback and identifies a contributor by an HTTP-only cookie in their browser. The hosted application uses the signed-in visitor’s Sites identity.

## Explore the project

- Search by agency name or Hajj licence, filter by district, or sort by licence, name or average overall rating.
- Open an agency profile for its published office area, business contact details and official source.
- Browse sourced package arrangements under **Hotels** and **Transport**. Air Trip International Ltd. (HL-0004) has examples in both sections. Add, edit and remove your own arrangements.
- Submit a 1–5 overall score and a written review. Hotel and transport scores are optional. Each contributor can update one review per agency. The overall average gives each contributor equal weight.
- Bookmark agencies for a browser-local shortlist.

## Database

Open `database/hajj-atlas.sqlite` in a SQLite client for a ready-to-query copy of the published data. For an independent new export, run `npm run db:export -- ./my-snapshot.sqlite`. Each export starts with the imported data and zero pilgrim reviews. The editable local app database lives separately under `.local/`.

The schema is in `drizzle/0000_directory.sql`. Licence numbers are text to preserve leading zeros. The four child relationships are:

```mermaid
erDiagram
    DISTRICTS ||--o{ AGENCIES : contains
    AGENCIES ||--o{ AGENCY_HOTELS : offers
    AGENCIES ||--o{ AGENCY_TRANSPORT : arranges
    AGENCIES ||--o{ REVIEWS : receives
```

| Table | Key | Contents |
| --- | --- | --- |
| districts | name | English district label |
| agencies | licence | Name, office area, district reference, contacts, source URL and seasonal status |
| agency_hotels | id | Agency licence, property, city, package details, source or contributor |
| agency_transport | id | Agency licence, transport service, route, package details, source or contributor |
| reviews | id | Agency licence, contributor, display name, review, rating fields and update time |
| imports | snapshot | Fingerprint and application time of the loaded dataset |

Foreign keys enforce relationships. Checks restrict ratings to 1–5, and a unique constraint enforces one review per agency and contributor. Parameterized statements handle visitor input.

```sql
-- Agency count by district for the current directory edition
SELECT a.district, COUNT(*) AS agencies
FROM agencies a JOIN imports i ON a.snapshot = i.snapshot
GROUP BY a.district ORDER BY agencies DESC;

-- Sourced hotel records and their agency
SELECT a.licence, a.name AS agency, h.name AS hotel, h.city, h.source
FROM agency_hotels h JOIN agencies a ON a.licence = h.licence
WHERE h.source IS NOT NULL ORDER BY a.licence;

-- Average overall score and number of reviews per listed agency
SELECT a.licence, a.name, ROUND(AVG(r.overall), 1) AS score, COUNT(r.id) AS reviews
FROM agencies a JOIN imports i ON a.snapshot = i.snapshot
LEFT JOIN reviews r ON r.licence = a.licence
GROUP BY a.licence ORDER BY score DESC, a.licence;
```

## Data sources and refresh

The government directory supplies agency identities and contacts. The importer reads both complete lists, checks licence uniqueness and row numbering, and merges on the licence. The archived notices linked in the metadata describe earlier seasons. [Bangladesh Haj Management Portal](https://hajj.gov.bd/agency-profile)

The curated package dataset contains 11 published Hajj 2027 arrangements across three agencies. Each row in `data/services.json` preserves the package description and its source URL. Where an offer lists a hotel standard, a possible substitute or an unspecified route, the record retains that qualification. Remaining profiles accept community contributions. Pilgrim ratings start empty.

```sh
python -m pip install requests beautifulsoup4
python scripts/import_agencies.py
npm start
```

The importer writes `data/agencies.json` and `data/source.json`. The next build incorporates them. When a new snapshot loads, one transaction refreshes agency data and published arrangements while retaining user contributions. Agencies omitted from a later edition remain in storage to preserve existing references.

## Web deployment

`npm run build` creates a Cloudflare Worker ES module in `dist/server/index.js` with the frontend assets and source snapshot. The Sites manifest in `.openai/hosting.json` declares the D1 binding `DB`. Sites applies the schema migration from `drizzle/` before the Worker handles requests. On first use, it imports the bundled snapshot into hosted D1. Local and hosted writes use separate databases.

The deployed site uses the Sites front door for identity. Alternative hosting needs the same D1-compatible database contract and a trusted identity provider for write operations. The loopback development server is intended for demonstrations on your own computer.
