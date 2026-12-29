# EchoSocial

[![Verify EchoSocial](https://github.com/Ke1no/EchoSocial/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Ke1no/EchoSocial/actions/workflows/verify.yml)

EchoSocial is a photo and video sharing app built with **Next.js, TypeScript and Go**. Search posts by caption or creator, bookmark your favorites and publish your own work.

AI Studio lets you generate or edit an image and bring it into a post. The networking assistant searches public captions for potential collaborators and drafts an introduction. You can review the posts behind each suggestion before reaching out.

[Product walkthrough](docs/SHOWCASE.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md)

![EchoSocial discovery gallery with caption search, category filters and saved posts](docs/assets/echosocial-preview.jpg)

## How it works

- **Media uploads.** The Go API verifies the author and file type, stores post metadata and serves media with HTTP range requests for video playback.
- **Search.** The client cancels outdated queries as you type. The Go service can use a local store or Elasticsearch with a private Google Cloud Storage bucket.
- **AI tools.** Next.js verifies the session before calling a model. The assistant can search posts and draft text. Publishing stays under the user's control.

<details>
<summary>Run locally</summary>

Install Node.js 24 and Go 1.25 or later. On Windows, run `Start-EchoSocial.cmd`. On any platform, run the following from the repository root.

```sh
npm ci --prefix frontend
node scripts/start.mjs
```

Open [EchoSocial](http://127.0.0.1:3002). The web app runs on port 3002 and the API on 8092. Press Ctrl+C to stop. Use `node scripts/start.mjs --production` for an optimized build.

| Mode | Start command | Data |
| --- | --- | --- |
| Go API | `node scripts/start.mjs` with Go installed | `backend/data/` |
| SQLite preview | `node scripts/start.mjs --preview` | `.preview-data/` |
| Docker Compose | `docker compose up --build` | Compose volume `posts` |

The SQLite preview has its own accounts, posts and tokens. Check [API health](http://127.0.0.1:3002/backend/health) for the active mode. The [walkthrough](docs/SHOWCASE.md#temporary-previews) covers one-hour, invitation-only previews on Windows.

</details>

<details>
<summary>Optional AI features and verification</summary>

Copy `frontend/.env.example` to `frontend/.env.local` on a fresh checkout. Set `OPENAI_API_KEY` on the server and configure `OPENAI_AGENT_MODEL` and `OPENAI_IMAGE_MODEL`. Docker Compose reads these settings from the shell or a root `.env`. Keep credentials out of version control.

Restart the app and sign in with a personal account. **Check OpenAI connection** tests network reachability without sending credentials. Model calls can incur charges. Guest sessions cannot use paid models.

```sh
cd backend
go test ./...
cd ..
node scripts/smoke.mjs
node --test scripts/share/gateway.test.mjs
npm run test:ai --prefix frontend
npm run build --prefix frontend
```

[GitHub Actions](https://github.com/Ke1no/EchoSocial/actions/workflows/verify.yml) runs Go race checks, tests both storage modes locally, builds Next.js and exercises the AI routes with a simulated provider. The [cloud configuration](docs/CLOUD.md) requires separate services.

</details>
