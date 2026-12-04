# Automatic Chrome Web Store uploads

`.github/workflows/chrome-web-store.yml` uploads the extension to the Chrome Web Store and submits it for review whenever `manifest.json` on `main` has a newer version than the store. It also runs once a day, so a version that had to wait for an earlier review gets submitted later on its own.

It uses no stored secrets. GitHub proves to Google that the run comes from `icevita/pr-atlas` on `main` (workload identity federation), and Google lets that run act as one service account that can only use the Chrome Web Store API.

## One-time setup (about 10 minutes)

### 1. Create the Google Cloud side (one paste)

Open [Google Cloud Shell](https://shell.cloud.google.com/?show=terminal) signed in with the Google account that owns the Chrome Web Store item, and paste:

```sh
bash <<'EOF'
P=$(gcloud projects list --filter='name="PR Atlas publishing"' --format='value(projectId)' --limit=1)
if [ -z "$P" ]; then P=pr-atlas-cws-$(date +%s | tail -c 7); gcloud projects create "$P" --name="PR Atlas publishing"; fi
gcloud config set project "$P"
gcloud services enable chromewebstore.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
SA="cws-publisher@$P.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || gcloud iam service-accounts create cws-publisher --display-name="PR Atlas store publisher"
gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 || gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe pr-atlas --location=global --workload-identity-pool=github >/dev/null 2>&1 || gcloud iam workload-identity-pools providers create-oidc pr-atlas --location=global --workload-identity-pool=github --display-name="icevita/pr-atlas" --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" --attribute-condition="assertion.repository=='icevita/pr-atlas' && assertion.ref=='refs/heads/main'"
NUM=$(gcloud projects describe "$P" --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding "$SA" --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/projects/$NUM/locations/global/workloadIdentityPools/github/attribute.repository/icevita/pr-atlas" >/dev/null && echo "binding ok"
echo; echo "CWS_SERVICE_ACCOUNT = $SA"
echo "CWS_WIF_PROVIDER    = projects/$NUM/locations/global/workloadIdentityPools/github/providers/pr-atlas"
EOF
```

Keep the two lines it prints at the end. It is safe to run again: it reuses what an earlier run made, and shows any error.

### 2. Let that service account publish

In the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole/), open **Account**, add the `CWS_SERVICE_ACCOUNT` email as the service account, and save. While you're there, copy your **Publisher ID** (Publisher → Settings).

### 3. Tell the workflow

In the repo, open **Settings → Secrets and variables → Actions → Variables** and add three repository variables:

| Name | Value |
| --- | --- |
| `CWS_PUBLISHER_ID` | the Publisher ID |
| `CWS_SERVICE_ACCOUNT` | from step 1 |
| `CWS_WIF_PROVIDER` | from step 1 |

None of these are secrets.

### 4. Check it

Open **Actions → Chrome Web Store → Run workflow**. With the store already on the newest version, the log ends with "Store is up to date". Until the variables exist, the workflow just skips with a notice.

## What it does on each run

1. Reads the store's published and in-review versions.
2. Stops if the store already has this version, or if an older version is still in review (the next daily run tries again).
3. Builds the store zip with `.github/scripts/make-store-zip.sh` (no helper, tests or docs, and no manifest `key`).
4. Uploads it and submits it with the default publish type, so it goes live as soon as Google approves it.

Store listing text and screenshots are still edited in the dashboard. The API only uploads new versions.
