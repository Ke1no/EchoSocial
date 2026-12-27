# Production considerations

The local course demo is ready for development. Before running a public community, plan the following work.

- Apply shared user quotas and registration throttles at ingress. Add account recovery, session revocation and moderation workflows.
- Paginate the newest 100 results and sync bookmarks if they must persist across devices.
- Introduce thumbnails and streaming for large media. The current service buffers a bounded file and supports HTTP ranges. Long video needs a different delivery path.
- Add scheduled reconciliation for incomplete writes between Elasticsearch and GCS. Test backups and restores using separate staging data.
- Run cloud integration and live-model tests with a dedicated budget. Record response quality separately from deterministic contract checks.
