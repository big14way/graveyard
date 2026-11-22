# Deploying Graveyard

The analysis needs a real `git` binary (it reads `git log --numstat`). Serverless functions do not have one, so there are two ways to run Graveyard.

## Option A: one container

The [`Dockerfile`](../Dockerfile) builds the web app with git installed. Run it anywhere that runs containers:

```sh
docker build -t graveyard .
docker run -p 7860:7860 -e GITHUB_TOKEN=... graveyard
```

## Option B: site on Vercel, analysis on a worker container

This is the layout in the design document. The same image is the worker.

1. **Worker.** Deploy the container (Option A) to any container host. Set:
   - `GITHUB_TOKEN`: a fine-grained token with read-only access to public repositories (raises the API rate limit; used to list branches).
   - `GRAVEYARD_WORKER_SECRET`: a long random string. With it set, the worker only answers requests that carry it.
2. **Site.** Deploy `apps/web` to Vercel (root directory `apps/web`, build command `pnpm build`). Set:
   - `GRAVEYARD_WORKER_URL`: the worker's base URL.
   - `GRAVEYARD_WORKER_SECRET`: the same string as on the worker.
   - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`: a GitHub OAuth app whose callback URL is `https://<site>/api/auth/callback` (for exorcism).
   - `SESSION_SECRET`: at least 32 random characters (encrypts the session cookie).

The site serves the saved examples itself, proxies `/api/analyze` and `/api/jobs/:id` to the worker, and handles sign-in and exorcism directly (exorcism downloads the commit as a tarball, so it needs no git).

## Environment variables

| Variable                                   | Where                     | Purpose                                                                             |
| ------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| `GITHUB_TOKEN`                             | worker / single container | GitHub API access for repository lookup and branches                                |
| `GRAVEYARD_DATA_DIR`                       | worker / single container | Where results are cached (default: the system temp directory; `/data` in the image) |
| `GRAVEYARD_WORKER_URL`                     | site                      | Send analyses to this worker                                                        |
| `GRAVEYARD_WORKER_SECRET`                  | site and worker           | Shared secret between them                                                          |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | wherever sign-in happens  | GitHub OAuth app for exorcism                                                       |
| `SESSION_SECRET`                           | wherever sign-in happens  | Key for the encrypted session cookie (32+ characters)                               |

Without the OAuth variables everything works except exorcism, and the Exorcise button says so.
