# EchoSocial

[![Verify EchoSocial](https://github.com/Ke1no/EchoSocial/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Ke1no/EchoSocial/actions/workflows/verify.yml)

EchoSocial is a **Next.js, TypeScript and Go** app for sharing photos and videos. Search for collaborators by caption or creator, generate or edit an image in AI Studio, and ask the networking assistant to draft an introduction based on posts it finds.

**Current release** runs locally and supports one-hour, invitation-only previews on Windows. The repository includes adapters for Elasticsearch and Google Cloud Storage plus an App Engine deployment template. Live cloud validation and a permanent public deployment are pending.

[中文启动指南](docs/START_HERE_CN.md) · [API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Course map](docs/COURSE_MAP.md) · [Cloud setup](docs/CLOUD.md)

![EchoSocial discovery gallery in a desktop browser](docs/assets/echosocial-preview.jpg)

## Run on your machine

Install Node.js 24 and Go 1.25 or later. On Windows, double-click **Start-EchoSocial.cmd**. From a terminal on any platform, run these commands at the repository root.

```sh
npm ci --prefix frontend
node scripts/start.mjs
```

Open [EchoSocial](http://127.0.0.1:3002). The launcher runs the API on 8092 and the web app on 3002, both on loopback. Press Ctrl+C to stop. Use `node scripts/start.mjs --production` to build and serve an optimized client.

| Run mode | How to start | Persistent data |
| --- | --- | --- |
| Go | Launcher with Go 1.25+ or a matching binary in `.local/` | `backend/data/` |
| SQLite preview | Launcher without Go or with `--preview` | `.preview-data/` |
| Go in containers | `docker compose up --build` | Compose volume `posts` |
| Cloud | [Configure Elasticsearch and private Google Cloud Storage](docs/CLOUD.md) | Dedicated indices and GCS bucket |

The SQLite preview requires Node 22.13+ and stores accounts, posts and tokens separately from Go. Check [API health](http://127.0.0.1:3002/backend/health) for the active mode. Windows users can also extract the Windows AMD64 API artifact from a successful **Verify EchoSocial** workflow to `.local/echosocial.exe`. The desktop launcher reuses a current build when available.

## Invite a friend

1. On Windows, run **Share-EchoSocial.cmd** after the local setup. The launcher downloads and verifies a pinned Cloudflare Tunnel binary on first use. It starts separate Go and Next.js processes with a fresh data directory and the latest local production build.
2. Keep the window open. After the access check, send the temporary URL and 12-character code privately. The QR code carries the URL only. Use separate temporary accounts on the same invitation to interact.
3. The preview expires after one hour. Press Ctrl+C to stop early. The entire invitation shares three image attempts, five assistant attempts and ten post attempts. AI requests use the host's API account. Each assistant request can make up to three model calls.

## Try it

1. Open **Discover** and search for `bloom`. Switch the selector to **Creator** and enter `mika.studio`. The initial gallery contains twelve original AI-generated examples with fictional creators.
2. Select **Sign in → Create an account**. Guest sessions last two hours. A guest loses control of posts after signing out, so use a personal account for work you want to manage.
3. Choose **Create**, add a caption and a JPEG, PNG, GIF, WebP, MP4, MOV or WebM file up to 20 MiB. The first caption line is the card title. Open your post to download or delete it.
4. Save posts with the bookmark button. Bookmarks are stored in the browser, scoped to the current account or signed-out view. They filter the currently returned results.
5. With optional AI configured, open **AI Studio** to generate or edit an image. Select **Use in post** to move the draft into the composer. Only **Publish post** makes it visible to others.
6. Try **Assistant** with “Find someone looking for a photography partner and draft an introduction.” Compare the suggestion with the search log and the retrieved captions. The assistant cannot publish or send messages.

## Optional AI

Copy `frontend/.env.example` to `frontend/.env.local` without overwriting existing settings. Set `OPENAI_API_KEY` on the server and choose supported models for `OPENAI_AGENT_MODEL` and `OPENAI_IMAGE_MODEL`. Restart the app. Docker Compose reads these variables from the shell or a root `.env`. Never commit credentials.

Sign in with a personal account and select **Check OpenAI connection** in AI Studio. This checks network reachability without sending credentials or generating content. Key permissions and available credits are separate checks. Model requests can incur charges. Guest sessions cannot call paid models.

## Verify

```sh
cd backend
go test ./...
cd ..
node scripts/smoke.mjs
node --test scripts/share/gateway.test.mjs
npm run test:ai --prefix frontend
npm run build --prefix frontend
```

The smoke script uses disposable SQLite storage by default. Set `BASE_URL=http://127.0.0.1:8092` to test a running local API. The workflow checks Go with the race detector, runs the same HTTP contract against Go, exercises the preview, builds Next.js and tests both AI routes against a simulated provider. Cloud and live-model checks are separate.

[Demo walkthrough](docs/SHOWCASE.md) · [Production considerations](docs/NEXT_STEPS.md)
