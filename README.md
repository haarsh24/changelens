# ChangeLens

Pick something you plan to change. See what else breaks, and why, with a file and line for every claim.

Works on TypeScript, JavaScript and Python repositories on GitHub.

## Run it

Needs Node 22.12 or newer and `git`. No Docker or Postgres install: a local database is started for you.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and choose **Sample shop**, or paste a public repository or pull request link.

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

## Private repositories (GitHub App)

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
2. Callback URL: `<your address>/api/auth/callback` (locally `http://localhost:3000/api/auth/callback`).
3. Turn the webhook **off**.
4. Repository permissions, all **Read-only**: Contents, Metadata, Pull requests.
5. Create a client secret and a private key.
6. Put the app ID, client ID, client secret, private key, URL name and a `SESSION_SECRET` in `.env`.
7. Install the app on the repositories you want to analyse.

AI stays off for a private repository until its owner turns it on under **My repos**.

## Deploy free on Vercel

Uses Vercel's Hobby plan and a free Neon Postgres database. No worker or server to run.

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
3. That first build stops with "No database". Add one: [vercel.com/marketplace/neon](https://vercel.com/marketplace/neon) → **Install** → pick the **Free** plan (switch Auth off, it is not used) → connect it to your project. Leave **Custom Prefix** empty.
4. **Redeploy**. The build creates the tables and the sample.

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

- Code from an analysed repository is never run, installed or imported.
- Only `github.com` links are accepted. Symlinks are never followed or created; submodules, hooks and LFS are off.
- The database holds names, paths, line numbers, links and hashes, not source code. Snippets are fetched when shown, with secrets blanked.
- Every request for private data re-checks the viewer's access with GitHub, share links included.
- Public analyses expire after 30 days.

## Limits

- Choose a subfolder if a repository is over the size limits (see the table above).
- Reflection, string-based lookups and callers outside the repository are not visible. Reports say so.
- Each repository is analysed on its own.
- If a public repository is made private later, its old map (names and paths, no code) can still be opened by anyone holding the link until it expires.

## Layout

```
apps/web           pages and API
apps/worker        analysis jobs: git clone locally, archive download on Vercel
packages/analyzer  the engine: parse, link, trace
packages/db        schema, queries, job queue
packages/shared    types and wording
docs/spec.md       what this was built from
```
