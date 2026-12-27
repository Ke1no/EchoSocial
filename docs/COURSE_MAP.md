# NetworkAI course map

EchoSocial is the portfolio name of this implementation. The course archive and Coding Pad informed the behavior. The implementation uses original code and artwork.

| Lessons | Implementation | How to check |
| --- | --- | --- |
| 23, 25, 29–30 | Go packages, handlers, validation and retained JSON echo | `backend/handler/post_test.go` and `/upload` |
| 31–32 | Elasticsearch index setup, author and caption search | `backend/cloud/elastic.go` and HTTP adapter tests |
| 33 | Multipart publishing and Cloud Storage | `backend/handler/media.go` and `backend/cloud/gcs.go` |
| 34–35 | Registration, JWT login, CORS, owner deletion, App Engine configuration | `backend/handler/api_test.go` and `backend/app.yaml` |
| 36–37 | Service boundaries, Next.js App Router, responsive gallery | `/about`, `/` and [architecture](ARCHITECTURE.md) |
| 38–40 | Form validation, session restore, cancellation, preview and upload | [Demo steps](SHOWCASE.md) |
| 42 | Delete confirmation and image generation or editing | `/api/image` and `/api/ai/image` use the same handler |
| 43–44 | Personal context, tool calling, retrieval and grounded answers | `frontend/src/lib/server/content-agent.ts` and `frontend/tests/ai.test.ts` |

Lesson 41 covers the separate team project. This repository focuses on NetworkAI. Deployment templates need real cloud configuration.

## Implementation choices

The Next.js proxy preserves the original EchoSocial same-origin setup. Go's standard router replaces the earlier external router. The current API returns 201 for newly created users and posts. The browser checks successful HTTP responses across the 2xx range. The AI routes call the provider's HTTP APIs with native fetch. Mock tests exercise the wire formats. Both image URLs in the notes work, and ownership is enforced even when the client hides the delete button.
