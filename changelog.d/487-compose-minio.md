Phase 9: optional local MinIO object storage
([issue #487](https://github.com/DocForum/docforum-core/issues/487)).
`infra/docker/docker-compose.storage.yml` is a Compose overlay, behind the
`storage` profile, that adds a pinned `minio` service, a one-shot `minio-init`
bucket-creation step (private bucket, no anonymous policy), and overrides
`backend`'s environment with the matching `OBJECT_STORAGE_*` variables so lab
result and fulfillment-proof uploads can be exercised end to end without
cloud credentials: `docker compose -f infra/docker/docker-compose.yml -f
infra/docker/docker-compose.storage.yml --profile storage up --build -d`.
Plain `docker compose -f infra/docker/docker-compose.yml up` is unaffected.
Documented in `infra/docker/README.md`.
