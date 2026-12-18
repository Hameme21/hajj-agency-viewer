# Hajj Atlas — Hajj Agency Viewer

The directory uses **MySQL 8 (InnoDB)**, a Node.js API, and an HTML, CSS and JavaScript frontend. The Hajj 2027 dataset contains 712 Bangladeshi agencies across 36 districts, along with 9 hotel and 2 transport records published by three agencies. The initial review count is zero.

## Open the project in MySQL Workbench

1. Connect to your MySQL 8.0.19 or newer server. You may use your existing `root` login to create the project database.
2. In the SQL Editor, press **Ctrl+Shift+O** to open `database/hajj_atlas.sql` in a query tab.
3. Press **Ctrl+Shift+Enter** with no text selected to execute the entire script, then refresh **Schemas → hajj_atlas → Tables**. The script creates the database, six tables, constraints and the complete seed data.

If Workbench reports `expected str instance, bytes found` in the **Run SQL Script** dialog, dismiss the dialog and follow steps 2–3 in the SQL Editor. [MySQL Workbench bug report](https://bugs.mysql.com/bug.php?id=103026)

On the computer where this project was prepared, the populated project instance is already running on **127.0.0.1**, port **33316**. Use **Standard TCP/IP** in Workbench. The project administrator is **root**. Its generated password is in the private local file `.local/mysql/admin.cnf`. The website’s separate `hajj_app` account is configured in the project’s ignored `.env` file. These logins apply to this project instance only.

```sql
USE hajj_atlas;
SELECT VERSION() AS mysql_version;
SELECT COUNT(*) AS agencies FROM agencies;
SELECT district, COUNT(*) AS agencies
FROM agencies GROUP BY district ORDER BY agencies DESC;

SELECT a.licence, a.name AS agency, h.name AS hotel, h.city, h.notes
FROM agency_hotels AS h JOIN agencies AS a ON a.licence = h.licence
WHERE a.licence = '0004';

SELECT a.licence, a.name, COUNT(r.id) AS reviews, ROUND(AVG(r.overall), 1) AS rating
FROM agencies AS a
JOIN imports AS i ON a.snapshot = i.snapshot
LEFT JOIN reviews AS r ON r.licence = a.licence
GROUP BY a.licence, a.name ORDER BY rating DESC, a.licence;
```

## Run the website

Requires Node.js 22.13+ and MySQL 8.0.19+.

1. Run `npm ci` in the project folder.
2. For an existing MySQL server, execute the Workbench script above. Copy `.env.example` to `.env` and enter your server, port, database, user and password. The web account needs SELECT access to the six tables and INSERT, UPDATE and DELETE access on reviews and arrangements.
3. Run `npm start` and open the local URL printed in the terminal.

For the prepared Windows project instance, `.env` is already configured. After restarting the computer, run `powershell -ExecutionPolicy Bypass -File scripts/start-mysql.ps1` to start that MySQL instance again. The script can also create a new project instance on a machine with Oracle MySQL Server installed and a free port 33316. It uses a private data directory under `.local/mysql/`. On first setup, run `npm run db:init` to import the data.

## Database model

| Table | Purpose |
| --- | --- |
| districts | English district name, referenced by agencies |
| agencies | Four-character licence primary key, district, contacts, status, official profile URL and import edition |
| agency_hotels | Hotel, city, notes and source or contributor for an agency |
| agency_transport | Service, route, notes and source or contributor for an agency |
| reviews | One overall review per agency and contributor, with optional hotel and transport scores |
| imports | Current directory edition, source metadata and import timestamp |

```mermaid
erDiagram
    DISTRICTS ||--o{ AGENCIES : contains
    AGENCIES ||--o{ AGENCY_HOTELS : offers
    AGENCIES ||--o{ AGENCY_TRANSPORT : arranges
    AGENCIES ||--o{ REVIEWS : receives
```

Foreign keys enforce the agency and district relationships. Check constraints restrict scores to 1–5. A unique index on `(licence, author)` supports editing a visitor’s existing review. Data uses utf8mb4 for Bangla. Each agency’s overall score is the arithmetic mean of its overall reviews.

## Website features

Search by name or licence, filter by district, sort by licence, name or rating, and save agencies in a browser-local shortlist. Each profile includes contact information and its official source. **Air Trip International Ltd. (HL-0004)** has both hotel and transport examples. Visitors can add, edit and remove their own arrangements and reviews. On a standalone Node deployment, an HTTP-only browser cookie identifies contributions. The Sites proxy supports signed-in visitor identities.

## Refresh the directory

The snapshot was imported on 28 November 2026 from both complete Hajj 2027 active and pre-registration lists. The importer checks row numbers and unique licences, merges the two lists, and records the coverage and original URLs. [Bangladesh Haj Management Portal](https://hajj.gov.bd/agency-profile)

```sh
python -m pip install requests beautifulsoup4
python scripts/import_agencies.py
npm run db:init
npm run db:export
```

`db:init` applies `database/schema.sql` to the configured database and runs the data import in one transaction. Use a database account with schema and data permissions for this step. It refreshes agency and published package records and preserves community contributions. `db:export` regenerates the standalone Workbench script from the source files in `data/`. Each published package arrangement retains its source and qualifications.

## Deploy the MySQL version

Use a Node.js host that can reach your MySQL server. Execute the Workbench script once, set the server-side `MYSQL_*` variables shown in `.env.example`, install with `npm ci --omit=dev`, and run `npm start`. Bind `HOST=0.0.0.0` on a managed host, use its assigned `PORT`, and set `APP_ORIGIN` to the public HTTPS origin. For remote MySQL, enable verified TLS with `MYSQL_SSL=true` or supply the provider’s certificate via `MYSQL_SSL_CA`.

To retain the existing owner-private Sites URL, host the Node API with `ATLAS_PROXY_SECRET` set to a randomly generated secret. Configure the same secret and the Node API's HTTPS URL as `MYSQL_API_ORIGIN` in Sites. Run `npm run build` and publish that Worker after verifying the upstream. In this mode, the API accepts only requests from the authenticated proxy. The website never sends database credentials to the browser.
