<div align="center">

# ChangeLens

### Change one line. See everything it touches.

Paste a GitHub repository, pick the thing you plan to change, and see every file, API route, page and test it reaches, with a file and line for every claim.

[![Live demo](https://img.shields.io/badge/demo-live-E8590C?style=flat-square)](https://changelens.kumarharsh.in/)
[![Reads](https://img.shields.io/badge/reads-TypeScript%20%7C%20JavaScript%20%7C%20Python%20%7C%20Java-111?style=flat-square)](#what-it-understands)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.12-339933?style=flat-square)](#run-it-locally)
[![Free to run](https://img.shields.io/badge/runs-free%20%26%20local--first-111?style=flat-square)](#your-data-stays-with-you)
[![MIT license](https://img.shields.io/badge/license-MIT-111?style=flat-square)](LICENSE)

**[Try the live demo](https://changelens.kumarharsh.in/)** · [Run it locally](#run-it-locally) · [How it works](#how-it-works) · [Your data](#your-data-stays-with-you)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img alt="ChangeLens homepage: a getUser signature change fans out to the tests, API routes and pages it breaks" src="docs/screenshots/home-light.png" width="100%">
</picture>

</div>

## Why

Every change has a blast radius, and the usual way to find it is to grep, guess and hope the tests catch the rest. ChangeLens reads the repository, builds a map of what depends on what, and answers the question before you ship.

- **Engineers** get the exact files to update, the order they are reached in, and the tests worth running.
- **Product owners and reviewers** get a plain-words risk rating and the pages and API routes a change can reach, without reading a diff.

## See it

**A real Java repository.** Editing `Owner` in [spring-petclinic](https://github.com/spring-projects/spring-petclinic) likely affects 10 files, reaches 8 API routes and names 6 tests to run. The graph fans out step by step from the change; the panel on the right says what to do about it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/petclinic-impact-dark.png">
  <img alt="Impact view for the Owner data model in spring-petclinic: tests and controllers fan out from Owner, with a High risk rating, eight API routes reached and six tests to run" src="docs/screenshots/petclinic-impact-light.png" width="100%">
</picture>

**A bundled sample shop.** Changing the signature of `getUser`: three files must change, three more may be affected, and one test covers it. It is bundled, so it works from a fresh install.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/impact-dark.png">
  <img alt="Impact view for getUser in the sample shop: a test, an API route and a function must update; pages and a second route are likely affected" src="docs/screenshots/impact-light.png" width="100%">
</picture>

## What you get

| Ask | You get |
|---|---|
| Pick a function, file, route or table, and a kind of change (edit logic, change signature, rename or move, delete) | **Must update**, **Likely affected** and **Check**, the path to each one, a risk rating, and the **tests to run** (one click to copy the list) |
| Paste a pull request link | The same, plus the affected files the pull request did not touch |
| Describe a change in words *(needs an AI key)* | Suggested targets to pick from, and a plain-English explanation of a report |
| Open **Overview** | The riskiest places to change, circular dependencies, and how much of the repository was actually understood |
| Open **Dependencies** | A graph you can walk from folder to file to symbol, with a cycles view |
| Press `⌘K` | Search every function, file, route and table |
| Click **Copy link** or **Export Markdown** | A shareable report, or a Markdown file for the pull request description |

Every report says why: `GET /api/profile` must update *because it calls `getUser` at `src/app/api/profile/route.ts` line 3*.

## Run it locally

Needs Node 22.12 or newer and `git`. No Docker and no Postgres install: a local database is started for you.

```bash
git clone https://github.com/haarsh24/changelens && cd changelens
npm install
npm run dev
```

Open http://localhost:3000 and choose **Sample shop**, or paste a public repository or pull request link. The server answers this computer only; other computers on your network cannot reach it.

`npm run dev` is for working on ChangeLens. To just use it, `npm start` builds once and then runs the faster production version.

### Command line

```bash
npm run changelens -- analyze packages/analyzer/fixtures/sample-app
npm run changelens -- impact packages/analyzer/fixtures/sample-app getUser --type signature
```

## How it works

```mermaid
flowchart LR
  A["<b>GitHub repo</b><br/>or pull request"] --> B["<b>Read</b><br/>never run"]
  B --> C["<b>Parse and link</b><br/>imports, calls, routes,<br/>tables, requests"]
  C --> D[("<b>Graph</b><br/>names, paths,<br/>lines")]
  D --> E["<b>Trace and report</b><br/>Must update, Likely, Check<br/>plus tests to run"]
```

1. **Read.** A local clone, or GitHub's archive of the commit. Nothing from the repository is ever executed, installed or imported.
2. **Parse and link.** Declarations first, then every use is resolved back to its declaration. Pages are tied to the API routes they request, and code to the tables it reads or writes.
3. **Trace.** From the node you picked, ChangeLens walks the graph outward. Every link carries a confidence: *certain* when it can be proved, *likely* or *possible* for guesses such as a call through an interface. Guesses are shown as guesses, not as fact.
4. **Say what it could not see.** The Overview shows how many files were parsed and how many imports resolved, so you know how far to trust a report.

### What it understands

| | TypeScript and JavaScript | Python | Java |
|---|---|---|---|
| **Parser** | TypeScript compiler API | tree-sitter | tree-sitter |
| **Routes and pages** | Next.js route handlers and pages, Express | Flask and FastAPI, including `Blueprint` and `APIRouter` prefixes | Spring (`@GetMapping`, `@RequestMapping`, …) and JAX-RS (`@Path`, `@GET`, …) |
| **Data** | Prisma tables read and written | Django, Flask-SQLAlchemy and SQLModel models | JPA entities (`@Entity`, `@Table`, …) |
| **Cross-file links** | imports, re-exports, calls, `fetch` and `axios` requests from pages to API routes | imports, `__init__.py` re-exports, inheritance, calls | imports, static imports, inheritance, calls, and calls through interfaces to the classes that implement them |
| **Dependencies** | `package.json` | `pyproject.toml`, `requirements.txt` | `pom.xml`, Gradle |

### On real code

[spring-projects/spring-petclinic](https://github.com/spring-projects/spring-petclinic), a Java repository, analysed from GitHub: 50 files, 114 symbols, 16 routes and 18 packages read. Editing `Owner` gives 10 files, 8 routes and 6 tests, with risk **High**. The homepage also has one-click examples for [sindresorhus/ky](https://github.com/sindresorhus/ky) (TypeScript) and [pallets/click](https://github.com/pallets/click) (Python).

## Your data stays with you

ChangeLens is software you run, not a service you send code to.

| | |
|---|---|
| **Stored** | Names, paths, line numbers and links, in the `.data` folder on this computer. No source code. |
| **Reachable by** | This computer only. To let others in, set `HOST` and `ACCESS_PASSWORD`; without a password such a server answers nothing. |
| **Contacts** | `github.com` and its download hosts, to read what you add. The AI service only if you set `ANTHROPIC_API_KEY`. Anything else is refused and counted. |
| **Erase** | **Privacy → Erase everything** deletes all repositories, analyses, reports and sign-ins. |

The **Privacy** page lists every host the server has actually contacted. The design, and what it does not protect against, is in [docs/data-boundary.md](docs/data-boundary.md).

The [live demo](https://changelens.kumarharsh.in/) is a different thing: an open, public instance for **public repositories only**. Use your own copy for anything private.

## Deploy it free on Vercel

It uses your own Vercel account and your own free Neon database, so the data lives in accounts you control. Vercel's Hobby plan has no worker, so the web app does the analysis itself.

<details>
<summary><b>Steps</b></summary>

1. In Vercel: **Add New → Project**, import this repository (or your fork), and set **Root Directory** to `apps/web`. Deploy.
2. That first build stops and lists what is missing. Add both:
   - **A database**: [vercel.com/marketplace/neon](https://vercel.com/marketplace/neon) → **Install** → pick the **Free** plan (switch Auth off, it is not used) → connect it to your project. Leave **Custom Prefix** empty.
   - **Who may open it**, one of:
     - `ACCESS_PASSWORD`: a private copy. Visitors see a password page first.
     - `ALLOW_OPEN_INSTANCE=1`: an open copy for public repositories only. Anyone can use it, and **Erase** is switched off.

     Without one of the two, a server that is on the internet answers nothing.
3. **Redeploy**. The build creates the tables and the sample.

Vercel's own **Vercel Authentication** (Settings → Deployment Protection) is a second lock in front of this one. Leave it on if everyone who needs access has a Vercel account.

Optional settings, all free:

| Setting | Why |
|---|---|
| `GITHUB_TOKEN` | Pull request checks ask GitHub's API, which allows few anonymous requests from shared servers. A token with no scopes is enough. |
| The `GITHUB_APP_*` values and `SESSION_SECRET` | Sign-in and private repositories (below). Add `APP_URL` too. |

Leave `ANTHROPIC_API_KEY` unset to stay free: the AI service is paid, and without a key its buttons are hidden.

**How Vercel differs from your machine**

| | Local | Vercel |
|---|---|---|
| Code is read from | a git clone, in a separate process | GitHub's archive of the commit, in the web function |
| "Usually changes together" hints | yes | no (needs git history) |
| Largest repository | 5,000 source files, 10 minutes | 2,000 source files, 4.5 minutes |
| 30-day cleanup | daily | when the next analysis runs |

Files a repository leaves out of its GitHub downloads (`export-ignore`) are not seen on Vercel. The free plans have monthly allowances (4 CPU-hours on Vercel, 1 GB of database on Neon), and Vercel's free plan is meant for personal projects: read their terms before using it commercially.

</details>

<details>
<summary><b>Private repositories (GitHub App)</b></summary>

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
2. Callback URL: `<your address>/api/auth/callback` (locally `http://localhost:3000/api/auth/callback`).
3. Turn the webhook **off**.
4. Repository permissions, all **Read-only**: Contents, Metadata, Pull requests.
5. Create a client secret and a private key.
6. Put the app ID, client ID, client secret, private key, URL name and a `SESSION_SECRET` in `.env` (see [.env.example](.env.example)).
7. Install the app on the repositories you want to analyse.

AI stays off for a private repository until its owner turns it on under **My repos**.

</details>

<details>
<summary><b>Security</b></summary>

- The server answers this computer only unless you set `HOST` and `ACCESS_PASSWORD` (or deliberately open it). It also refuses requests whose `Host` is not a name for this computer, so a web page on another site cannot reach it.
- Outbound requests are limited in code to GitHub (and the AI service, if switched on); the browser may only talk to the app itself.
- Code from an analysed repository is never run, installed or imported.
- Only `github.com` links are accepted. Symlinks are never followed or created; submodules, hooks and LFS are off.
- The database holds names, paths, line numbers, links and hashes, not source code. Snippets are fetched when shown, with secrets blanked. The embedded database listens on this computer only, with a random password in an owner-only file.
- Every request for private data re-checks the viewer's access with GitHub, share links included.
- Public analyses expire after 30 days.

</details>

## Limits

- Choose a subfolder if a repository is over the size limits (see the table above).
- Reflection, string-based lookups and callers outside the repository are not visible. Reports say so.
- Java is read without compiling it. Dependency injection by name, reflection, Lombok-generated methods and generated sources are not visible.
- Each repository is analysed on its own.
- If a public repository is made private later, its old map (names and paths, no code) can still be opened by anyone holding the link until it expires.

## Develop

```bash
npm test            # unit tests: the engine, Java, Python, the server's access rules
npm run typecheck
npm run e2e         # drives the whole app in Chrome, against local stand-ins for GitHub and the AI service
npm run demo        # rebuild the homepage animation from real engine output
```

Browser tests need Google Chrome; they use no network and no keys. Settings are all optional locally: see [.env.example](.env.example).

```
apps/web           pages and API
apps/worker        analysis jobs: git clone locally, archive download on Vercel
packages/analyzer  the engine: parse, link, trace
packages/db        schema, queries, job queue
packages/shared    types and wording
docs/data-boundary.md  where data lives and what can leave
docs/spec.md       what this was built from
```

## About

ChangeLens is free to run on your own computer or on free tiers. It answers one question: *if I change this, what else do I have to touch?*

Released under the [MIT license](LICENSE).

<div align="center">

Made with precision by [Harsh](https://kumarharsh.in/)

</div>
