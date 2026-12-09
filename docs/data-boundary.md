# Your data stays in your system

ChangeLens is software you run, not a service you send code to. Everything it learns about a repository lives in a database you own, on a machine you control. There is no ChangeLens cloud, no account with us, no telemetry.

## Four boundaries

| Boundary | Rule | Where it is enforced |
|---|---|---|
| **Storage** | The analysis lives in one Postgres database. By default that is an embedded one in the `.data` folder next to the app, listening on `127.0.0.1` only, with a random password in an owner-only file. | `scripts/postgres.ts`, `scripts/dev.ts` |
| **Inbound** | The server listens on this computer only. Requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` are refused, so a web page on another site cannot reach it through DNS tricks. To serve other people you must opt in with `HOST` and `ACCESS_PASSWORD`. An exposed server with no password answers nothing. | `scripts/dev.ts`, `apps/web/src/proxy.ts`, `apps/web/src/server/boundary.ts` |
| **Outbound** | The server may contact GitHub (`github.com`, `api.github.com`, `codeload.github.com`, `raw.githubusercontent.com`) to read repositories you ask for, and nothing else. The AI service is allowed only when you set `ANTHROPIC_API_KEY`. Anything else is blocked in code and counted. The browser may only talk to the app itself (`connect-src 'self'`). | `packages/shared/src/egress.ts`, `apps/web/next.config.ts` |
| **Erase** | One action deletes every repository, analysis, report, sign-in and request count. | `POST /api/privacy/erase` |

The **Privacy** page shows all of this live for the running server: where the data is, how much there is, who can reach it, and which hosts it has actually contacted.

## What is stored

Names, paths, line numbers, links between them and hashes. No source code. Snippets are read from GitHub when you open them, with secrets masked. A signed-in person's GitHub token is stored encrypted with `SESSION_SECRET`, and only if you set up sign-in for private repositories.

## What can leave

| To | When | What is sent |
|---|---|---|
| GitHub | You add a repository, open a snippet or check a pull request | The repository name and, for private repositories, your own access token. GitHub learns which repositories you read. |
| The AI service | Only if you set `ANTHROPIC_API_KEY` and press an AI button (private repositories also need per-repository consent) | The names and snippets of the items you selected |

Nothing else. With no AI key, the only host the server can reach is GitHub.

## Three ways to run it

| Mode | How | Who can open it |
|---|---|---|
| **This computer** (default) | `npm run dev` or `npm start` | Only you, on this computer |
| **Private instance** | Set `HOST` (or deploy to Vercel) and `ACCESS_PASSWORD`. The database is one you provide, so it is yours to secure. | Anyone with the password |
| **Open instance** | Set `ALLOW_OPEN_INSTANCE=1` as well | Anyone. Public repositories only in practice; erase is disabled. Not for private code. |

## What this does not protect against

- Someone with access to the computer or database. Encrypt the disk and restrict the account.
- GitHub seeing which repositories you read, and the AI service seeing what you send it when AI is on.
- A database you point `DATABASE_URL` at: its host is shown on the Privacy page as outside this computer.
- Someone on your network who changes the `Host` header. That is why the server binds to this computer only, rather than relying on the header check alone.
- Someone guessing the password. Wrong guesses are limited to 8 per ten minutes per source. Without a proxy in front, every visitor counts as one source, so repeated wrong guesses lock everyone out for ten minutes. Use a long password.
- `git` itself. Clones and lookups run as a separate program, so the fetch guard cannot see them. They are checked against the same allow-list and counted by ChangeLens before `git` starts, and the address is built only from a validated `github.com` owner and name.
