# EchoSocial cloud setup

The default local build needs no cloud account. This optional setup switches the Go API to Elasticsearch for accounts and post records, and to a private Google Cloud Storage bucket for media. It starts with an empty feed. Existing local files stay on your machine.

## 1. Prepare the services

Use a dedicated test project with billing enabled. Set budget alerts before provisioning. Alerts and the App Engine instance limit do not cap spending. Compute Engine, persistent disks, VPC connectors, hosted search, object storage, build artifacts and network traffic can all generate charges.

1. Enable the Cloud Storage, App Engine, Cloud Build, Artifact Registry and Secret Manager APIs. Select the App Engine region carefully when creating the application. Create a dedicated runtime service account in the project.
2. Create a bucket with uniform bucket-level access and public access prevention. Bind [Storage Object User](https://docs.cloud.google.com/storage/docs/access-control/iam-roles) to that account on this bucket only. Keep object ACLs disabled. The API proxies media through `/media/{id}` and validates that the post still exists. Anyone who knows a valid media URL can view it.
3. Provision Elasticsearch 8 or 9 over HTTPS. For Compute Engine, install Elasticsearch with security enabled on a private VM, restrict TCP 9200 to the application network, and connect App Engine with a [Serverless VPC Access connector](https://docs.cloud.google.com/appengine/docs/standard/connecting-vpc). Set the URL to a hostname covered by the certificate. For a private CA, place only its public PEM certificate at `backend/es-public-ca.crt` and enable `ELASTICSEARCH_CA_FILE` in the deploy descriptor. A hosted endpoint with a trusted certificate can skip those private-network settings.
4. Issue an encoded Elasticsearch API key with the following [index privileges](https://www.elastic.co/docs/reference/elasticsearch/security-privileges). The API checks and creates the two indices on startup. You can drop `create_index` from the runtime key after provisioning.
5. Store the encoded API key as `echosocial-es` and a separate, randomly generated signing secret (at least 32 random bytes, base64 encoded) as `echosocial-jwt` in [Secret Manager](https://docs.cloud.google.com/secret-manager/docs/access-secret-version). Grant `roles/secretmanager.secretAccessor` to the runtime account only on those secrets. Use numbered versions so replicas read the same signing secret.

| Index | Privileges |
| --- | --- |
| `echosocial-users-v1` | `view_index_metadata`, `create_index`, `read`, `create_doc` |
| `echosocial-posts-v1` | Same privileges plus `delete` |

## 2. Test the adapters

Run `go test ./cloud` from `backend`. The HTTP tests use loopback servers and dummy credentials. For a live test from PowerShell, first sign in to the intended test project with the Google Cloud CLI. The signed-in principal needs the bucket and secret permissions described above. Replace example values before running.

```powershell
$env:STORAGE_MODE = "cloud"
$env:ELASTICSEARCH_URL = "https://search.example.invalid:9200"
$env:GCS_BUCKET = "my-test-bucket"
$env:JWT_SECRET_RESOURCE = "projects/PROJECT_ID/secrets/echosocial-jwt/versions/1"
$env:ELASTICSEARCH_API_KEY_RESOURCE = "projects/PROJECT_ID/secrets/echosocial-es/versions/1"
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud auth print-access-token
try { go run . } finally { Remove-Item Env:GOOGLE_OAUTH_ACCESS_TOKEN }
```

This token expires. Restart with a fresh token if needed. Close the test terminal to return to local settings. The runtime accepts `JWT_SECRET` and `ELASTICSEARCH_API_KEY` directly from a secure environment as well. A configured `*_RESOURCE` overrides the corresponding value at startup. For Basic authentication, omit both API key settings and supply `ELASTICSEARCH_USERNAME` with `ELASTICSEARCH_PASSWORD` or `ELASTICSEARCH_PASSWORD_RESOURCE`.

## 3. Stage the Go service on App Engine

In `backend`, copy `app.yaml` to `app.private.yaml`. Replace the sample URLs, project, bucket and secret versions. Set `ALLOWED_ORIGINS` to the exact HTTPS frontend origin, without a trailing slash. Enable the connector block for a private endpoint. The service reads the assigned port and uses [the attached service account](https://docs.cloud.google.com/docs/authentication/rest) for Google access. Keep access tokens and private keys out of deployment files.

```powershell
go test ./...
gcloud meta list-files-for-upload
gcloud app deploy app.private.yaml --project=PROJECT_ID --service-account=SERVICE_ACCOUNT_EMAIL --no-promote
```

Inspect the file list before deploying. Exclude any custom local data directories from upload. Limit access to the test service while validating it. A staged URL may be publicly reachable. Before public use, set up request quotas, abuse controls, monitoring, backups and an appropriate media moderation policy.

Use the assigned HTTPS API origin for the Next.js backend configuration. Create two disposable accounts, publish a small image, search by caption and author, and verify only its owner can delete it. After deletion, check the media URL returns 404 and the live object has been removed. Inspect the index and the bucket if a write times out. The two stores do not share a transaction. The API logs ambiguous creates and unsuccessful cleanup attempts for reconciliation.

## 4. End the exercise

Stop unused versions and VMs. Check disks, retained objects, snapshots, build artifacts, connectors and external search subscriptions separately. Revoke test keys and review billing. Preserve data that needs to survive the exercise.
