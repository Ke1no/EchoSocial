# EchoSocial

A visual community built with Next.js, TypeScript and Go. Find a creator, publish a photo or video, and ask a networking assistant to draft an introduction using real captions. AI Studio turns a prompt or reference image into a private draft for review.

[中文启动指南](docs/START_HERE_CN.md) · [API](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Course map](docs/COURSE_MAP.md) · [Cloud setup](docs/CLOUD.md)

![EchoSocial discovery gallery in a desktop browser](docs/assets/echosocial-preview.jpg)

## Run on your machine

Install Node.js 24 and Go 1.25 or later. On Windows, double-click **Start-EchoSocial.cmd**. For another platform, run these commands at the repository root.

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

The preview requires Node 22.13+ with built-in SQLite. Its accounts, posts and tokens are separate from Go. To identify the active mode, open [API health](http://127.0.0.1:3002/backend/health). Windows users can also extract the Windows AMD64 API artifact from the corresponding successful **Verify EchoSocial** workflow to `.local/echosocial.exe`. The launcher gives a local Go build priority.

## Try it

1. Open **Discover** and search for `bloom`. Switch the selector to **Creator** and enter `mika.studio`. The initial gallery contains twelve original AI-generated examples with fictional creators.
2. Select **Sign in → Create an account**. Guest sessions last two hours. A guest loses control of posts after signing out, so use a personal account for work you want to manage.
3. Choose **Create**, add a caption and a JPEG, PNG, GIF, WebP, MP4, MOV or WebM file up to 20 MiB. The first caption line is the card title. Open your post to download or delete it.
4. Save posts with the bookmark button. Bookmarks are stored in the browser, scoped to the current account or signed-out view. They filter the currently returned results.
5. With optional AI configured, open **AI Studio** to generate or edit an image. Select **Use in post** to move the draft into the composer. Only **Publish post** makes it visible to others.
6. Try **Assistant** with “Find someone looking for a photography partner and draft an introduction.” Compare the suggestion with the search log and the retrieved captions. The assistant cannot publish or send messages.

## Optional AI

Copy `frontend/.env.example` to `frontend/.env.local` without overwriting existing settings. Set `OPENAI_API_KEY` on the server and choose supported models for `OPENAI_AGENT_MODEL` and `OPENAI_IMAGE_MODEL`. Restart the app. Docker Compose reads these variables from the shell or a root `.env`. Never commit credentials. Requests can incur provider charges. Guest sessions cannot call paid models.

## Verify

```sh
cd backend
go test ./...
cd ..
node scripts/smoke.mjs
npm run test:ai --prefix frontend
npm run build --prefix frontend
```

The smoke script uses disposable SQLite storage by default. Set `BASE_URL=http://127.0.0.1:8092` to test a running local API. The workflow checks Go with the race detector, runs the same HTTP contract against Go, exercises the preview, builds Next.js and tests both AI routes against a simulated provider. Cloud and live-model checks are separate.

[Demo walkthrough](docs/SHOWCASE.md) · [Production considerations](docs/NEXT_STEPS.md)
