"""Uploads the extension to the Chrome Web Store and submits it, when main is newer than the store.
Run by .github/workflows/chrome-web-store.yml with TOKEN, PUB (publisher id) and ITEM_ID set."""
import json, os, subprocess, sys, time, urllib.error, urllib.request

TOKEN, PUB, ITEM = os.environ["TOKEN"], os.environ["PUB"], os.environ["ITEM_ID"]
NAME = f"publishers/{PUB}/items/{ITEM}"
API = os.environ.get("CWS_API", "https://chromewebstore.googleapis.com")  # override for tests


def call(method, path, body=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + TOKEN)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        sys.exit(f"::error::{method} {path} failed: {e.code} {e.read().decode(errors='replace')[:2000]}")


def ver(s):
    return tuple(int(x) for x in (s or "0").split("."))


def channel_version(rev):
    vs = [c.get("crxVersion") for c in (rev or {}).get("distributionChannels", []) if c.get("crxVersion")]
    return max(vs, key=ver) if vs else None


repo_v = json.load(open("manifest.json"))["version"]
st = call("GET", f"/v2/{NAME}:fetchStatus")
pub_rev, sub_rev = st.get("publishedItemRevisionStatus"), st.get("submittedItemRevisionStatus")
pub_v, sub_v = channel_version(pub_rev), channel_version(sub_rev)
sub_state = (sub_rev or {}).get("state")
print(f"main: {repo_v}  store published: {pub_v}  submitted: {sub_v} ({sub_state})")

if st.get("takenDown"):
    sys.exit("::error::The item is taken down. Check the Chrome Web Store dashboard.")
store_v = max([v for v in (pub_v, sub_v if sub_state != "REJECTED" else None) if v] or ["0"], key=ver)
if ver(repo_v) <= ver(store_v):
    print("Store is up to date. Nothing to do.")
    sys.exit(0)
if sub_state == "PENDING_REVIEW":
    print(f"::notice::{sub_v} is still in review. {repo_v} will be submitted on a later run.")
    sys.exit(0)

zip_path = "/tmp/store.zip"
subprocess.run(["sh", ".github/scripts/make-store-zip.sh", zip_path], check=True)
up = call("POST", f"/upload/v2/{NAME}:upload", raw=open(zip_path, "rb").read())
state = up.get("uploadState")
for _ in range(30):
    if state != "IN_PROGRESS":
        break
    time.sleep(10)
    state = call("GET", f"/v2/{NAME}:fetchStatus").get("lastAsyncUploadState")
if state != "SUCCEEDED":
    sys.exit(f"::error::Upload ended as {state}: {json.dumps(up)[:2000]}")
print(f"Uploaded {up.get('crxVersion') or repo_v}.")

res = call("POST", f"/v2/{NAME}:publish", body={"publishType": "DEFAULT_PUBLISH"})
print(f"::notice::Submitted {repo_v} to the Chrome Web Store: {res.get('state')}. It goes live after review.")
