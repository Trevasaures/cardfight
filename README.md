# Cardfight Lab

Cardfight Lab is a local deck-building, matchup-tracking, and analytics application for **Cardfight!! Vanguard**. It began as a small random matchup generator and has grown into a full React and Flask application for maintaining decks, versioning deck lists, recording games, and learning from match history.

Cardfight uses PostgreSQL 18 for new workspaces. Run a personal lab locally without signing in, or configure an invite-only workspace with Google or email sign-in.

> This is a fan-made project and is not affiliated with or endorsed by Bushiroad.

## What the application does

- Maintains Standard and Stride deck records, nations, formats, and win/loss statistics.
- Generates random matchups and chooses a first player in the Play Lab.
- Playtests saved versions on a solo Vanguard field with opening hands, mulligans, turns, and manual card effects.
- Records match results, notes, participating deck versions, and matchup history; saved matches can be corrected from Match History.
- Provides dashboard summaries, analytics, head-to-head statistics, and rivalry views.
- Maintains a shared card catalog with individual card printings.
  - Card Library loads 24 cards per page by default, with 48- and 96-card options.
  - Search and set/nation/grade/type filters run across the entire catalog, with name, grade, recently added, and recently updated sorting.
  - The library API caps pages at 100 cards and batches printing lookups for each page. This bounds returned data; very large catalogs may still benefit from full-text search and cursor pagination for deep browsing.
- Builds and versions deck lists without overwriting earlier builds.
- Creates a new deck version from an empty list or an exact copy of an older version.
- Compares two versions to surface card, quantity, zone, printing, and grade-curve changes.
- Tracks purchase plans with per-printing quantities, prices, incoming orders, and received cards.
- Updates selected purchase lines together and receives partial deliveries.
- Archives fully received plans while retaining their card lists, prices, and notes; archived plans can be restored.
- Enforces the current 54-card core deck rules: 50 main-deck cards and one grade 0, 1, 2, and 3 ride-deck card.
- Catalogs grade-less Crest and Ride Deck Crest cards in a separate auxiliary deck section, including optional stride crests.
- Derives deck nation identity from the selected version's ride line, with saved deck metadata as a fallback.
- Supports manual card entry in Deck Builder and optional card-image analysis in Card Library.
- Includes a just-for-fun Vanguard nation quiz.

## How it works

The React frontend communicates with a Flask JSON API. Flask routes delegate application logic to backend service modules, and Flask-SQLAlchemy uses the same models with SQLite and PostgreSQL.

A typical session looks like this:

1. Create or seed the decks you want to test.
2. Add cards to the shared card catalog manually or with the image assistant.
3. Create a version for a deck and build its main and ride decks.
4. Clone that version when testing a new build so the original remains available.
5. Use Play Lab to choose a matchup and record the result.
6. Review the dashboard, analytics, match history, and rivalry pages over time.

## Purchase plans

Order Tracker keeps active plans and an Archive view. Archive becomes available when a non-empty plan has every target copy on hand and no incoming deliveries. Archived plans retain quantities, prices, and notes, are read-only until restored, and no longer appear in dashboard purchase work. Older SQLite databases receive the archive column during the explicit schema upgrade.

Purchase rows and plan totals display actual **On hand / target** counts, including copies planned to leave the current deck. Changing a target preserves ownership and the working deck. Readiness only counts copies applied to each card's target, so outgoing or surplus copies cannot cover a missing replacement; incoming coverage follows the same rule.

Select checklist lines to mark missing copies incoming or receive their deliveries together. Bulk actions validate the entire selection and save it in one transaction. Individual **Receive** actions accept partial quantities. Unfinished row, plan, and new-plan forms are retained locally; Save clears the relevant draft, and Discard removes it. Draft rows are excluded from bulk changes until saved or discarded.

For deck upgrades, full cuts appear in a compact **Outgoing** area and partial cuts stay in the next-build checklist. **Mark removed** confirms a physical deck change; **Undo confirmation** reopens that work, and **Restore to build** restores the source quantity as the target. Ownership and incoming orders remain separate. Confirmed cuts stay available in removal history, including after archive/restore. See the [outgoing-card workflow](docs/outgoing-cards.md).

## Workspace interactions

Card names open a shared inspector in Card Library, Deck Builder, and Order Tracker. Artwork, printing choices, and ability text stay together in a drawer. Card Library and Deck Builder retain unfinished edits when the drawer closes; **Resume edit** reopens them. The card editor identifies its primary printing separately from the inspector's printing preview. Forms support Enter to save and Escape to close, with focus returned to their opener.

Deck Library, Match History, and Rivalries remember their filters; Match History also remembers its page. Page and builder-list scroll positions are restored when returning to a view. Deck Builder card removal offers a temporary **Undo** action, including after navigating away and returning.

## Hand Lab

Catalog **Crest** and **Ride Deck Crest** cards with the same printing, artwork, and ability-text tools as other cards; no grade is required. Deck Builder puts them in **Crests**, outside the main deck, four graded ride cards, and G units. Each crest identity has one copy, and a version can have one Ride Deck Crest. A stride crest is optional, so crest-free stride lists remain supported. Crest cards may share a name with their corresponding unit.

The Hand Lab crest tray separates available and active crests. **Activate** places a saved crest from reserve, and **Remove** returns it; these actions support Undo and tab recovery. Every test shows an Energy Generator reference unless the version includes its own saved Energy Generator, in which case its artwork and text are used. The first supported normal ride activates the generator, going second grants three energy at placement, and later own Ride phases charge three; manual controls remain available. The [official Energy Generator text](https://en.cf-vanguard.com/cardlist/cardsearch/?keyword=Energy+Generator&view=text) places it when you ride. A virtual reference is not a drawn card and cannot change deck counts. Crests cannot enter unit circles or ordinary card piles.

Crest artwork imports use a consistent **7:5 landscape** frame. Portrait scans rotate counterclockwise; landscape scans retain their orientation. Transparent padding preserves the entire card without stretching or cropping. This applies to Crest and Ride Deck Crest only. Existing stored artwork can be previewed with **Normalize crest** in the card editor; Save attaches the result. Saving an existing crest also normalizes its linked artwork in the same transaction. Shared original image assets remain unchanged.

Face-up G cards appear in a separate G-zone tray and remain selectable in their actual G zone. **Face up** pays a selected G-card flip cost without turning already-used cards back down. The **GB** counter counts face-up G units in the G zone plus a G-unit vanguard, following the [official Generation Break wording](https://en.cf-vanguard.com/cardlist/?cardno=G-TD01%2F002EN). This tracker also works without a stride crest.

Select one G unit in G zone and choose **Stride** with a grade 3 or greater vanguard; selecting the current vanguard alongside it also works. Normal stride starts from face down during Ride. The sandbox permits placement during Main and from a face-up copy to correct a missed step or accidental flip. The original vanguard becomes a linked **Heart**, visibly underneath the G unit and excluded from soul counts and soul costs. Stride inherits the heart's saved printed power; entering End returns the G unit face up to the G zone and restores that heart in the same rest/stand orientation. Undo and tab recovery retain this association. Opponent eligibility, stride discard costs, crest power changes, and card-specific abilities remain manual sandbox decisions.

Cards can include optional **Ability text** in the create/edit forms in Card Library and Deck Builder. Save card effects or a description once per card; its text is shared by all decks and appears in the Hand Lab inspector. Click a card's name in Card Library to open its inspector. Copied text is cleaned when leaving the field and saving: extra whitespace, escaped/doubled quotes, common HTML entities, and line-break markup become readable plain text. Existing text gets the same formatting when displayed. Line breaks are preserved, and clearing the field removes the saved text.

Open **Hand Lab** from the sidebar or a selected version in Deck Builder. Choose **Go first**, **Go second**, or **Random** and a grade 0 starter, then deal five and resolve one mulligan. Random flips a coin once when dealing; the resulting starting order stays visible during mulligan and is retained by Undo and recovery. The setup preference is remembered per deck and affects only a new game. A ride-deck starter is selected by default; main-deck starters are removed before shuffling. Incomplete lists can be used as long as five main-deck cards remain. Printing choices and every physical copy are retained.

The solo playmat includes the vanguard, five rear-guard circles, guardian circle, deck, ride deck, soul, damage, drop, order, crest, bind, G zone, tokens, reserve, and reveal area. Drag cards from your hand, an occupied circle, a pile, or the zone inspector onto a highlighted destination. Drop onto the hand to return cards; dropping onto the deck puts them on the bottom. The deck pile always drags its top card. Select multiple cards before dragging to move a group into a pile; unit circles accept one card. Release outside a valid destination or press Escape to cancel. The field and page scroll near their edges while dragging. Mouse, pen, and touch use the same pointer interaction; scroll from the spaces around cards on touch screens. Clicking a pile label or an empty circle browses that zone; the **Move** menu remains available for keyboard use and precise deck-top placement. Riding moves the old vanguard into soul; calling over a rear-guard sends the old unit to drop. Click a visible card to toggle selection. Multiple cards can stay selected for group actions; details follow only the most recently selected remaining card. Long ability text scrolls separately from the zone list. Double-click a unit to rest or stand it. The inspector also supports deck searches and returning cards to the top or bottom. **Undo** restores up to 80 previous table states, including deck order and checks.

Advance through Stand, Draw, Ride, Main, Battle, and End. Entering Draw draws one card for either starting order. Going first skips the first turn's Battle phase; going second begins on the theoretical opponent's turn. **Start my turn** stands your units. Ending your turn clears temporary power and critical bonuses. Drive and damage checks reveal one card and wait for you to resolve its effects, then send it to hand or damage. Draws, discards, soul charges, reveals, shuffling, rest/stand, damage flips, energy (0–10), and power/critical adjustments are also available manually. Selected field units have a direct +10k shortcut for trigger power; checks still wait for explicit resolution.

This is a solo sandbox with a small verified rules layer, rather than a full competitive rules engine or opponent AI. Supported Energy Generator, X-ceed, Ritual, and energy-cap helpers are described in the [rules notes](frontend-web/src/features/hand-lab/rules/README.md). Other ride costs, ability timing, grade restrictions, triggers, heals, persona ride, crest abilities, and win/loss conditions remain manual. Use **Flip** on damage cards for Counter-Blast/Counter-Charge, move soul cards to drop for Soul-Blast, and use the available zones for other effects. Card text and base stats come from the saved library; missing power displays as a dash. On narrow screens, the playmat and hand scroll within their own containers.

The mulligan follows the [official Vanguard setup sequence](https://en.cf-vanguard.com/howto/v-series/): returned cards go to the bottom, replacements are drawn, then the remaining deck is shuffled. Keeping the hand does not shuffle.

Deck selection is remembered locally. Playtest sessions are temporary and do not alter saved lists or match statistics.

With X-ceed active, opponent-turn damage queues a mandatory AutoMOD choice from
Drop. Use the prompt or move one Drop card into AutoMOD; both apply the same
power effect once. Gauges persist between turns, while X-ceed power expires at
turn end. At four gauges, the +5k also applies after a trigger check. Trigger
effects and their targets remain manual. See the [printed X-ceed rule](https://en.cf-vanguard.com/cardlist/?cardno=DZ-BT04%2FT02EN).

Use **Persona Shield** beside the draw and shuffle controls to add a ticket to
hand after resolving its source ability and costs manually. This works with any
deck or support card, without a card-specific trigger list. Generated tickets
do not change deck size or draws. Select a ticket and use **Remove ticket** in the
normal card toolbar when it leaves hand. Apply and clear power with the existing
unit controls; effects, crest conditions, and order limits stay manual. Tickets
and manual adjustments support Undo and session recovery.

Selected-card actions prioritize the current zone: units expose Attack/Rest/Stand and power, damage exposes Counter-Blast/Counter-Charge, and soul exposes Soul-Blast. **More** retains unusual manual sandbox adjustments. Laptop and mobile layouts offer a selected-card dock above the playmat that opens ability details without scrolling to the bottom. Ctrl/Cmd+Z undoes the last table action, and Escape clears selection; text fields, dialogs, and active drags retain their own keyboard behaviour.

## Technology stack

### Backend

- Python 3.11 or newer; Python 3.12 is recommended.
- Flask and Flask-CORS.
- Flask-SQLAlchemy and SQLAlchemy.
- PostgreSQL 18 through Psycopg.
- Pytest for backend regression tests.
- OpenAI Python SDK for optional card-image analysis.

### Frontend

- React 19 and TypeScript.
- Vite 8.
- Tailwind CSS 4.
- React Router.
- Recharts for data visualization.
- TanStack Virtual for large card-library lists.
- Anime.js and Lucide icons.

The complete frontend toolchain supports Node.js `^20.19.0`, `^22.13.0`, or `>=24`; Node 24 LTS is recommended.

## Prerequisites

Install these tools before starting:

- [Python](https://www.python.org/downloads/) 3.11+
- [Node.js](https://nodejs.org/) 24 LTS (the version used in CI)
- npm, which is included with Node.js
- PostgreSQL 18
- Git

The commands below assume your terminal is open at the top-level `cardfight` directory.

## Quick start on Windows

### 1. Clone the project

```powershell
git clone <your-repository-url>
cd cardfight
```

### 2. Create and activate a Python virtual environment

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

If PowerShell prevents activation, either adjust the execution policy for the current session or call the virtual environment's Python executable directly.

### 3. Install frontend packages

```powershell
cd frontend-web
npm ci
cd ..
```

### 4. Create the local environment file

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

The example uses the local PostgreSQL database and role named `cardfight`.
Create them in PostgreSQL 18 and set up the password file as described in
the [PostgreSQL setup guide](docs/database-migrations.md#initialize-postgresql).
Set `DATABASE_URL` in `.env` if your database uses different connection details.
The default mock image analyzer does not require an API key.

### 5. Initialize and launch the application

```powershell
python -m backend.postgres upgrade
.\start.ps1
```

The migration creates the initial Cardfight schema in the empty database.
For saved SQLite data, use the [legacy recovery and transfer guide](docs/legacy-sqlite-recovery.md).

The API runs at `http://127.0.0.1:5000`. Open `http://127.0.0.1:5173`
for the React application. The default setup opens in local mode without
sign-in. For Google or email sign-in, see the
[authentication setup guide](docs/authentication-setup.md).

### Launcher options

```powershell
.\start.ps1                 # Backend and React frontend
.\start.ps1 -Fresh          # Restart the local lab and rebuild the Vite cache
.\start.ps1 -Seed           # Seed, then start both
.\start.ps1 -ApiOnly        # Flask only
.\start.ps1 -FrontendOnly   # React frontend only
.\start.ps1 -ApiOnly -Seed  # Seed, then start Flask only
.\start.ps1 -DevDebug       # Explicitly enable the development debugger
.\start.ps1 -DatabasePath "C:/path/to/cardfight.db"  # Open an existing SQLite file
```

The launcher uses `.venv` when present, starts hidden background processes, and writes service logs to `instance/*.log`. It checks schema readiness and occupied ports before starting, and reports success only after the services respond. Normal startup uses Waitress; `-DevDebug` selects Flask's debugger/reloader for local mode only.

Development API and artwork requests go through Vite's same-origin proxies. The
launcher no longer points the browser directly at port 5000. For `oidc-dev`, use
the exact configured `CARDFIGHT_AUTH_PUBLIC_ORIGIN`; local mode prints
`http://127.0.0.1:5173`. Regular startup checks the schema and leaves
migrations to the migration command.

`-Fresh` restarts the API and frontend in loopback local mode without sign-in
and asks Vite to rebuild its dependency cache. It uses the configured database.
`-DatabasePath` takes precedence and selects an existing upgraded SQLite file.
The launcher verifies database readiness before restarting services it can verify
belong to this checkout. If another process occupies a port, it reports the PID
and exits.

Use a separate database for rehearsal. Set `DATABASE_URL` in a dedicated
terminal to override `.env`, then run `.\start.ps1` for the configured
sign-in mode or `.\start.ps1 -Fresh` for local mode. The local mode shows
unassigned workspace data. Use the signed-in workspace to see records owned
by an account.

## Setup on macOS or Linux

Install PostgreSQL 18 and create the `cardfight` database and role. See the
[PostgreSQL setup guide](docs/database-migrations.md#initialize-postgresql).
Then set up the application:

```bash
git clone <your-repository-url>
cd cardfight

python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

cd frontend-web
npm ci
cd ..

if [ ! -e .env ]; then cp .env.example .env; fi
python -m backend.postgres upgrade
```

After setup, start Flask and Vite in separate terminals as described below.

## Manual startup

The application can also be run in two terminals. This is useful outside Windows or when debugging one side of the application independently.

### Terminal 1: Flask backend

Activate the Python virtual environment, then run:

```bash
python -m flask --app backend.app --no-debug run --host 127.0.0.1 --port 5000
```

Confirm the API is available at `http://127.0.0.1:5000/api/health`. For an explicit debugging session, replace `--no-debug` with `--debug`. For a WSGI deployment, see [deployment notes](docs/deployment.md).

### Terminal 2: React frontend

```bash
cd frontend-web
npm run dev
```

Open `http://localhost:5173` in a browser.

The frontend defaults to `http://127.0.0.1:5000` for API requests. To use another backend URL, set `VITE_CARDFIGHT_API_URL` before starting Vite.

## Working with dependencies

Activate `.venv` in each new terminal before running Python commands. Run backend commands from the repository root so imports such as `backend.app`, `backend.models`, and `deck` resolve consistently. Prefer module commands such as `python -m backend.seed` over running a backend file by path.

To add a Python package:

```bash
python -m pip install <package-name>
```

Declare direct runtime packages in `requirements.in`, or development tools in `requirements-dev.in`. The generated `.txt` files pin direct and transitive package versions without hashes or dependency annotations; do not edit them by hand.

```bash
python -m pip install -r requirements-dev.txt
python -m piptools compile --no-annotate --strip-extras --no-emit-index-url --no-emit-trusted-host requirements.in
python -m piptools compile --no-annotate --allow-unsafe --strip-extras --no-emit-index-url --no-emit-trusted-host requirements-dev.in
```

Compile the runtime lock first because the development input includes it. Add `--upgrade` when deliberately refreshing versions, then run the tests and dependency audits.

To add a frontend package, run the command from `frontend-web/`:

```bash
npm install <package-name>
```

npm updates both `package.json` and `package-lock.json`; commit both files when the dependency is intentional.

## Environment configuration

Copy `.env.example` to `.env`. Flask loads the root `.env` file during startup.

```dotenv
FLASK_DEBUG=false
DATABASE_URL=postgresql+psycopg://cardfight@127.0.0.1:5432/cardfight
CARDFIGHT_AUTH_MODE=local
CARDFIGHT_CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173

CARD_IMAGE_ANALYZER_PROVIDER=mock
CARD_IMAGE_ANALYZER_MODEL=

OPENAI_API_KEY=
```

### Card-image analyzer

The default provider is `mock`. It performs filename-based placeholder inference so the workflow can be tested without sending an image to an external service.

To enable OpenAI-backed image analysis:

```dotenv
CARD_IMAGE_ANALYZER_PROVIDER=openai
CARD_IMAGE_ANALYZER_MODEL=<a-vision-capable-model>
OPENAI_API_KEY=<your-api-key>
```

Review analyzed fields before saving them. Card names, numbers, rarities, and unusual or newly released set information may still need correction.

Set `DATABASE_URL` to connect to a different PostgreSQL database. Keep the
password in a PostgreSQL password file or deployment secret. The API validates
the selected schema at startup. Use explicit commands to initialize a database,
check its revision, or back up saved data. [PostgreSQL database guide](docs/database-migrations.md)

## Optional starter decks

Starter deck names and formats live in `deck.py`. To add them to an initialized
local lab, run:

```bash
python -m backend.seed
```

On Windows, you can also use `.\start.ps1 -Seed`. Seeding adds missing starter
deck names to the unassigned local workspace. Use Deck Library to set nations,
icons, formats, and other deck details.

## Project structure

```text
cardfight/
├── backend/
│   ├── app.py                 # Flask application factory and API setup
│   ├── database.py            # Shared SQLAlchemy instance
│   ├── models/                # Accounts, catalog, decks, matches and acquisition models
│   ├── schema.py              # Read-only database revision/schema startup guard
│   ├── migrate.py             # SQLite backup, rehearsal and schema upgrades
│   ├── postgres.py            # PostgreSQL schema inspection and upgrades
│   ├── seed.py                # Additive starter-deck seed
│   ├── routes/                # HTTP request/response layer
│   └── services/              # Validation, queries, and business logic
├── frontend-web/
│   ├── public/nations/        # Nation artwork used by the UI
│   └── src/
│       ├── animations/        # Reusable page and builder motion
│       ├── api/               # Typed API request functions
│       ├── components/        # Reusable layout, cards, forms, and builder UI
│       ├── pages/             # Route-level React screens
│       ├── types/             # Shared frontend API types
│       ├── App.tsx            # Route definitions
│       └── main.tsx           # React entry point
├── tests/                     # Backend regression tests
├── migrations/                # Versioned SQLite and PostgreSQL schema source
│   └── postgresql/            # PostgreSQL baseline, transfer and ownership tools
├── docs/                      # Setup, workflows, recovery and design records
├── instance/                  # Ignored service logs and optional legacy SQLite data
├── deck.py                    # Starter deck definitions for seeding
├── main.py                    # Optional terminal matchup client
├── requirements.txt           # Python dependencies
├── start.ps1                  # Windows development launcher
├── .env.example               # Safe environment template
└── README.md
```

Source stays in this repository: the API, React app, tests and migration history
are released together. `backend/services/` contains ordinary Python business
logic called by Flask. It does not represent additional running servers.
`migrations/` records schema changes and ships with the app to initialize and
upgrade databases explicitly. `migrations/postgresql/` also contains the verified
SQLite transfer and PostgreSQL workspace assignment commands.

Generated caches (`__pycache__`, `.pytest_cache`), dependencies (`.venv`,
`frontend-web/node_modules`) and frontend build output are ignored and rebuildable.
Keep long-lived backups, restored copies and rehearsal reports outside the
checkout. Rehearsals use temporary storage that is removed automatically.
Completed ticket scratch directories do not belong in the project root.

## Backend architecture

The backend follows a small route/service/model structure:

- `backend/routes/` validates HTTP-level input, translates errors into status codes, and returns JSON.
- `backend/services/` owns business rules, database queries, serialization, statistics, and card-image analysis.
- `backend/models/` groups the SQLAlchemy entities by accounts, catalog, decks, matches, and acquisition. Import the model classes from `backend.models`.
- `backend/app.py` configures Flask, CORS, database connections, schema readiness checks, and blueprint registration.

The default local mode remains a loopback-only personal workspace. Google and
email sign-in, invitation-only accounts and server sessions are available through
the [Auth0 setup guide](docs/authentication-setup.md). In OIDC modes admitted
players see their own decks, matches, and acquisition plans alongside the shared
catalog. Legacy records require explicit owner assignment. See [deployment notes](docs/deployment.md).

The hosted identity design is recorded in the
[identity and access ADR](docs/adr/0001-identity-and-access.md),
[sign-in experience](docs/identity-experience.md), and
[implementation and verification plan](docs/identity-delivery-plan.md).
The setup guide covers provider and staging verification for sign-in and
account isolation.

### Database models

| Module | Models and relationships |
| --- | --- |
| `accounts` | `AuthAccount` is the app identity, role, and admission record. `ExternalIdentity` binds it to a provider issuer and subject. `AuthInvitation` tracks admission, `AppSession` tracks authenticated or pre-sign-in sessions, and `AuthTransaction` tracks the provider handoff. `AuthAuditEvent` and `AuthThrottle` support audit history and rate limits. |
| `catalog` | `Card` describes gameplay and has `CardPrinting` rows for distinct releases. Printings can reference a stored `CardImage` with full artwork and thumbnail bytes. `CardSet` stores reusable set codes and names. The catalog is shared, and hosted catalog writes require an admin. |
| `decks` | `Deck` holds the name, format, nation, and aggregate record. A deck has saved `DeckVersion` builds, each with `DeckCard` rows for card, optional printing, quantity, zone, and order. |
| `matches` | `Match` links two decks and optionally their exact versions, and records the result, first player, format, date, and notes. |
| `acquisition` | `AcquisitionPlan` can link a deck and its source and target versions. Its `AcquisitionPlanItem` rows store card and optional printing, quantities, prices, removal confirmations, and notes. |

`Deck`, `Match`, and `AcquisitionPlan` carry `owner_account_id`. Deck versions,
deck cards, and purchase items inherit their workspace through their parent.
Hosted queries and writes are scoped to the verified account, including linked
decks and versions. A `NULL` owner identifies the legacy local workspace. Deck
names are unique within each account and within the local workspace separately.

Deck-building rules are enforced in the service layer as well as reflected in the frontend. Known set codes are mapped to authoritative set names through `backend/services/card_set_names.py`, while unlisted and upcoming products can still be entered as custom sets.

## Frontend architecture

The frontend is a single-page React application:

- `pages/` composes each major workflow and owns page-level state.
- `components/` contains reusable UI and feature-specific sections.
- `api/` isolates calls to the Flask backend.
- `types/api.ts` describes the JSON contracts returned by Flask.
- `animations/` keeps animation setup separate from page and business logic.

Main screens include Dashboard, Play Lab, Deck Library, Card Library, Deck Builder, Nation Quiz, Match History, Analytics, and Rivalries.

## Deck and card rules currently enforced

- Card grades must be between 0 and 4.
- A core deck contains exactly 54 cards.
- The main deck contains no more than 50 cards.
- The ride deck contains exactly four cards.
- Ride-deck cards have quantity one.
- The ride deck contains one card each at grades 0, 1, 2, and 3.
- G-zone, token, and other auxiliary cards do not count toward the 54-card core.
- Editing a shared card cannot silently make an existing ride deck invalid.

These rules live in backend services so API requests cannot bypass them. The frontend also prevents common invalid actions and shows deck-completion feedback.

## Testing and quality checks

Run backend tests from the repository root:

```bash
python -m pytest -q
python -m pip_audit -r requirements-dev.txt --no-deps --disable-pip
```

Run frontend linting and a production build:

```bash
cd frontend-web
npm run lint
npm run build
```

Run the Hand Lab regression tests with Node.js 22.12+ (CI uses Node.js 24):

```bash
cd frontend-web
npm test
```

The production build is written to `frontend-web/dist/`.

### Browser smoke tests

The browser suite serves a production React build with Flask using the
same-origin routing used in staging. It runs in desktop and mobile Chromium.
The runner creates and removes a fresh database on a dedicated PostgreSQL 18
test server and uses synthetic records in loopback local mode.

Install the backend requirements and frontend dependencies, then install
Chromium with `npx playwright install chromium` from `frontend-web`. Use Node.js
24 to match CI. On Windows with Docker running, start a disposable server and
run the suite from the repository root with the Python environment active.

```powershell
docker run --detach --rm --name cardfight-browser-postgres `
  --publish 127.0.0.1::5432 `
  --env POSTGRES_USER=cardfight_browser_test `
  --env POSTGRES_DB=cardfight_browser_test `
  --env POSTGRES_PASSWORD=test-only postgres:18
```

Once `docker exec cardfight-browser-postgres pg_isready -U cardfight_browser_test -d cardfight_browser_test`
reports ready, run the suite. Add `--project mobile` to run just the mobile checks.

```powershell
$browserPgPort = (docker port cardfight-browser-postgres 5432/tcp) -replace '^127\.0\.0\.1:', ''
$env:CARDFIGHT_BROWSER_TEST_POSTGRES_URL = "postgresql+psycopg://cardfight_browser_test:test-only@127.0.0.1:${browserPgPort}/cardfight_browser_test"
try {
    python -m tests.browser_smoke
} finally {
    Remove-Item Env:CARDFIGHT_BROWSER_TEST_POSTGRES_URL
    docker stop cardfight-browser-postgres
}
```

Failure screenshots and traces are saved in `frontend-web/test-results/`. CI
uploads them for failed runs. Open a trace from `frontend-web` with
`npx playwright show-trace <path-to-trace.zip>`.

For candidate builds, verified installation, and the publication checklist,
see the [alpha release guide](docs/alpha-release.md).

## Optional terminal client

With Flask running, the original terminal workflow is still available:

```bash
python main.py
```

It requests a matchup from the API, prompts for the winner and notes, and saves the match. If the API is unavailable, it falls back to the starter definitions in `deck.py`, but fallback results are not persisted.

## Common issues

### The frontend cannot reach Flask

- Confirm `http://127.0.0.1:5000/api/health` returns JSON.
- Confirm the frontend is using the correct `VITE_CARDFIGHT_API_URL`.
- Restart Vite after changing frontend environment variables.

### `python` or a package is not found

- Confirm the virtual environment is activated.
- Reinstall dependencies with `python -m pip install -r requirements.txt`.
- Run `python -m pip --version` to verify which Python environment is active.

### `npm` or Vite fails to start

- Confirm the Node.js version satisfies Vite's requirement.
- Run `npm ci` inside `frontend-web/`.
- Remove and reinstall frontend dependencies only if the lockfile installation fails.

### Image analysis reports that it is disabled

The default provider is intentionally `mock`. Set the provider, model, and API key in `.env` to enable OpenAI-backed analysis.

### The database is unavailable or the schema is pending

Check the configured PostgreSQL connection and run
`python -m backend.postgres status --require-current`. For an old SQLite
workspace, follow the [legacy recovery guide](docs/legacy-sqlite-recovery.md).
