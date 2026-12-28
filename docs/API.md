# HTTP contract

The launcher listens on `http://127.0.0.1:8092`. Next.js proxies the same paths under `/backend`. For a direct `go run .` the default API port is 8080. Import [the Postman collection](EchoSocial.postman_collection.json) for a local walkthrough.

| Method | Path | Request and response |
| --- | --- | --- |
| GET | `/health` | 200 with `status` and `mode` |
| POST | `/users` | JSON username and password. 201 with username, 409 if taken. |
| POST | `/auth/login` | Same JSON. 200 with a raw JWT, 401 for a rejected login. |
| POST | `/auth/demo` | Local only. 200 with a two-hour guest JWT. |
| GET | `/auth/me` | Bearer token. 200 with username and demo flag. |
| GET | `/posts/featured` | Local sample posts only. No credentials. |
| GET | `/posts/search` | Bearer token. Optional `keywords` substring or exact `user`, which takes priority. Up to 100 newest posts. |
| POST | `/posts` | Bearer token. Multipart `message` (1–2,000 characters) and `media_file` (up to 20 MiB). 201 with the saved post. |
| GET | `/media/{id}` | Media by URL, with byte ranges. Treat published files as public. |
| DELETE | `/posts/{id}` | Bearer token of the author. 204 on success, 403 for a different author, 404 for a missing post. |
| POST | `/upload` | Legacy Lesson 30 JSON acknowledgment. No persistent write. |

Post fields are `id`, `user`, `message`, `url`, `type`, `contentType` and `createdAt`. Registration accepts 3–32 characters matching `[a-z0-9_.-]` after normalization and a password of 8–128 characters. The `guest-` prefix and sample account handles are reserved. A regular JWT lasts 24 hours.

## Next.js server routes

Use the web origin for these routes. POST requests require a matching Origin and a personal bearer token. A guest receives 403. An authenticated request without server credentials returns 503. Errors use a JSON `error` message.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/agent` | Reports whether the server has a key without returning it. |
| GET | `/api/ai/connection` | Checks network access to the OpenAI model catalog without sending credentials or user content. Returns `reachable`, `unreachable` or `unexpected_response` in `network`. Results are reused for 15 seconds. This does not validate the key, credit balance or model permissions. |
| POST | `/api/agent` | JSON `goal` up to 2,000 characters and optional `interests` up to 200. Returns `reply`, `searches` and `posts`. |
| POST | `/api/ai/image` or `/api/image` | Multipart `prompt` up to 4,000 characters, optional `image` (JPEG, PNG or WebP up to 10 MiB), optional `size`. Returns a PNG data URL in `image` plus `model`. |

Image dimensions are 1024×1024, 1536×1024 or 1024×1536. Send a lowercase ASCII x in the size value.

Each server process allows three image attempts and eight assistant attempts per account per minute, with shared limits of 15 and 40. Image generation and editing share a counter. Each 60-second window starts with the first accepted attempt. Failed provider calls count toward the limit. Blocked retries do not extend the window.

A local 429 returns `code: "local_rate_limit"` and a `Retry-After` header in seconds. OpenAI throttling uses `provider_rate_limit` and includes a delay when one is available. For `provider_quota`, check API billing and usage limits. A `provider_network` error means the server could not connect to OpenAI. The browser never resubmits automatically.
