# ChangeLens

Pick something you plan to change. See what else breaks, and why, with a file and line for every claim.

Works on TypeScript, JavaScript, Python and Java repositories on GitHub.

**Your data stays in your system.** ChangeLens is software you run, not a service you send code to. It keeps its map of a repository in a database on your own computer, answers only your computer, and may contact nothing but GitHub. There is a [Privacy page](http://localhost:3000/privacy) that shows this live, and one button to erase everything. The design is in [docs/data-boundary.md](docs/data-boundary.md).

## Run it

Needs Node 22.12 or newer and `git`. No Docker or Postgres install: a local database is started for you.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and choose **Sample shop**, or paste a public repository or pull request link. The server answers this computer only; other computers on your network cannot reach it.

`npm run dev` is for working on ChangeLens. To just use it, `npm start` builds once and then runs the faster production version.

```bash
npm start
```

## What it does

| Ask | You get |
|---|---|
| Pick a function, file or route and a kind of change | Must update / Likely affected / Check, the path to each, and the tests to run |
| Paste a pull request | The same, plus affected files the pull request did not touch |
| Describe a change in words (needs an AI key) | Suggested targets to pick from |

Also: an overview of the riskiest places, a dependency graph you can open from folder to file to symbol, share links, and Markdown export.

## Command line

```bash
npm run changelens -- analyze packages/analyzer/fixtures/sample-app
```

```bash
npm run changelens -- impact packages/analyzer/fixtures/sample-app getUser --type signature
```

## Test

```bash
npm test
```

```bash
npm run typecheck
```

Browser tests need Google Chrome. They use local stand-ins for GitHub and the AI service, so no network or keys.

```bash
npm run e2e
```

The homepage animation is real engine output. Rebuild it after changing the analyzer:

```bash
npm run demo
```

## Settings

Everything is optional for local use. See [.env.example](.env.example).

## Privacy

| | |
|---|---|
| **Stored** | Names, paths, line numbers and links, in the `.data` folder on this computer. No source code. |
| **Reachable by** | This computer only. To let others in, set `HOST` and `ACCESS_PASSWORD`; without a password such a server answers nothing. |
| **Contacts** | `github.com` and its download hosts, to read what you add. The AI service only if you set `ANTHROPIC_API_KEY`. Anything else is refused and counted. |
| **Erase** | **Privacy → Erase everything** deletes all repositories, analyses, reports and sign-ins. |

The **Privacy** page lists every host the server has actually contacted. What this does not protect against is written down in [docs/data-boundary.md](docs/data-boundary.md).

## Private repositories (GitHub App)

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
2. Callback URL: `<your address>/api/auth/callback` (locally `http://localhost:3000/api/auth/callback`).
3. Turn the webhook **off**.
4. Repository permissions, all **Read-only**: Contents, Metadata, Pull requests.
5. Create a client secret and a private key.
6. Put the app ID, client ID, client secret, private key, URL name and a `SESSION_SECRET` in `.env`.
7. Install the app on the repositories you want to analyse.

AI stays off for a private repository until its owner turns it on under **My repos**.

## Run a private instance on Vercel (free)

For a team that wants one shared, password-protected copy. It uses your own Vercel account and your own free Neon database, so the data lives in accounts you control. It is not a service for other people's code. Vercel's Hobby plan has no worker, so the web app does the analysis itself.

1. Push this folder to a GitHub repository:

```bash
git init -b main
```

```bash
git add .
```

```bash
git commit -m "ChangeLens"
```

Create an empty repository on GitHub, then:

```bash
git remote add origin https://github.com/YOUR-NAME/changelens.git
```

```bash
git push -u origin main
```

2. In Vercel: **Add New → Project**, import the repository, and set **Root Directory** to `apps/web`. Deploy.
3. That first build stops and lists what is missing. Add both:
   - **A database**: [vercel.com/marketplace/neon](https://vercel.com/marketplace/neon) → **Install** → pick the **Free** plan (switch Auth off, it is not used) → connect it to your project. Leave **Custom Prefix** empty.
   - **A password**: Settings → Environment Variables → add `ACCESS_PASSWORD`. Without it a server that is on the internet answers nothing.
4. **Redeploy**. The build creates the tables and the sample. Opening the site asks for the password.

Vercel's own **Vercel Authentication** (Settings → Deployment Protection) is a second lock in front of this one. Leave it on if everyone who needs access has a Vercel account.

Optional settings (Project → Settings → Environment Variables), all free:

| Setting | Why |
|---|---|
| `GITHUB_TOKEN` | Pull request checks ask GitHub's API, which allows few anonymous requests from shared servers. A token with no scopes is enough. |
| The `GITHUB_APP_*` values and `SESSION_SECRET` | Sign-in and private repositories (above). Add `APP_URL` too. |

Leave `ANTHROPIC_API_KEY` unset to stay free: the AI service is paid, and without a key its buttons are hidden.

### How Vercel differs from your machine

| | Local | Vercel |
|---|---|---|
| Code is read from | a git clone, in a separate process | GitHub's archive of the commit, in the web function |
| "Usually changes together" hints | yes | no (needs git history) |
| Largest repository | 5,000 source files, 10 minutes | 2,000 source files, 4.5 minutes |
| 30-day cleanup | daily | when the next analysis runs |

Files a repository leaves out of its GitHub downloads (`export-ignore`) are not seen on Vercel.

The free plans have monthly allowances (4 CPU-hours on Vercel, 1 GB of database on Neon). Vercel's free plan is meant for personal projects: read their terms before using it commercially.

## Security

- The server answers this computer only unless you set `HOST` and `ACCESS_PASSWORD`. It also refuses requests whose `Host` is not a name for this computer, so a web page on another site cannot reach it.
- Outbound requests are limited in code to GitHub (and the AI service, if switched on); the browser may only talk to the app itself.
- Code from an analysed repository is never run, installed or imported.
- Only `github.com` links are accepted. Symlinks are never followed or created; submodules, hooks and LFS are off.
- The database holds names, paths, line numbers, links and hashes, not source code. Snippets are fetched when shown, with secrets blanked. The embedded database listens on this computer only, with a random password in an owner-only file.
- Every request for private data re-checks the viewer's access with GitHub, share links included.
- Public analyses expire after 30 days.

## Limits

- Choose a subfolder if a repository is over the size limits (see the table above).
- Reflection, string-based lookups and callers outside the repository are not visible. Reports say so.
- Java is read without compiling it. It follows imports, same-package types, static imports, inheritance and calls through interfaces (a call through an interface also counts as a call to the implementations that override it), and finds Spring and JAX-RS routes and JPA entities. Dependency injection by name, reflection, Lombok-generated methods and generated sources are not visible.
- Each repository is analysed on its own.
- If a public repository is made private later, its old map (names and paths, no code) can still be opened by anyone holding the link until it expires.

## Layout

```
apps/web           pages and API
apps/worker        analysis jobs: git clone locally, archive download on Vercel
packages/analyzer  the engine: parse, link, trace
packages/db        schema, queries, job queue
packages/shared    types and wording
docs/data-boundary.md  where data lives and what can leave
docs/spec.md       what this was built from
```
