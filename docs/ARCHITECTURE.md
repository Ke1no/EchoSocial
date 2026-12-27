# Architecture

```mermaid
flowchart TD
  Browser[Next.js client] -->|/backend| Proxy[Next.js rewrite]
  Proxy --> API[Go HTTP API]
  API -->|local| Disk[Snapshot and media directory]
  API -->|cloud| Search[Elasticsearch]
  API -->|cloud| Objects[Private GCS bucket]
  Browser -->|/api/ai/image| Studio[Image handler]
  Browser -->|/api/agent| Agent[Networking assistant]
  Studio -->|Verify session| API
  Agent -->|Verify and search| API
  Studio --> Images[OpenAI Images]
  Agent --> Responses[OpenAI Responses]
```

## Decision points

- The browser uses the same origin for all requests. Next.js forwards account, search and media calls to the configured backend. The two AI handlers verify sessions server-side. The provider key is confined to the server.
- Go uses the method-aware standard HTTP router. A signed HS256 JWT identifies the author. The token contains no password. Password hashes use salted PBKDF2. The browser checks `/auth/me` before restoring a tab session.
- The local Go store serializes writes and atomically replaces its JSON snapshot. It is intended for one process. Media files are served only for existing post IDs. The optional SQLite preview uses the same HTTP routes with a separate database and signing key.
- In cloud mode the API writes the object before the index record, waits for index refresh, and cleans up on definite rejection. Uncertain results require reconciliation. Deletion checks the author and Elasticsearch version before removing metadata and then the object.
- The assistant has one read-only search tool. Each request permits three model turns, at most two sequential searches and six short records per search. The app deduplicates IDs and records errors separately from empty results.
- The frontend uses React state and a debounced request with cancellation for rapid queries. No deletion is reflected until the server confirms it. The browser saves bookmarks locally.

## Frontend container

The Dockerfile builds the standalone Next.js server. For a server container on AWS, supply a reachable HTTPS Go origin at build time and set the same value at runtime. The rewrite destination is baked into the build. The AI handlers read the runtime setting. The container listens on port 3000.

```sh
docker build --build-arg NETWORKAI_BACKEND_URL=https://api.example.invalid -t echosocial-web ./frontend
```

Replace the example origin. Use a private image repository and a managed container service with HTTPS. Inject the provider key at runtime through secret management, configure `NETWORKAI_APP_ORIGIN` and allow that exact frontend origin in Go. Check upload and request-timeout limits before exposing media or image generation. See [cloud setup](CLOUD.md) for the API and storage side. No deployment is triggered by a push.
