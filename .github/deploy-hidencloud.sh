#!/usr/bin/env bash
# Sends the code on GitHub to the bot's server on HidenCloud, then restarts the bot.
# Run by .github/workflows/deploy.yml on every push to main.
#
# Needs three repository secrets (Settings > Secrets and variables > Actions):
#   HIDENCLOUD_PANEL_URL   the panel address, e.g. https://panel.example.com
#   HIDENCLOUD_API_KEY     a client API key from the panel (starts with ptlc_)
#   HIDENCLOUD_SERVER_ID   the short server ID from the server's address in the panel
#
# What it never touches: .env, node_modules, uploads, or anything else on the server that is
# not in this repo. Files in the repo overwrite the server's copies; nothing is deleted.
set -euo pipefail

PANEL="${PANEL_URL%/}"
ARCHIVE="bounty-deploy-${GITHUB_SHA:-manual}.tar.gz"

api() { # api METHOD PATH [extra curl args]
    local method=$1 path=$2; shift 2
    curl -fsS --retry 3 --retry-delay 3 -X "$method" "$PANEL/api/client/servers/$SERVER_ID$path" \
        -H "Authorization: Bearer $API_KEY" \
        -H "Accept: Application/vnd.pterodactyl.v1+json" \
        -H "Content-Type: application/json" "$@"
}

echo "1/6 Checking the server is the bot's folder"
listing=$(api GET "/files/list?directory=%2F")
names=$(jq -r '.data[].attributes.name' <<<"$listing")
if ! grep -qx 'package.json' <<<"$names"; then
    echo "::error::No package.json in the server's main folder, so this does not look like the bot. Nothing was changed. Files there: $(tr '\n' ' ' <<<"$names")"
    exit 1
fi

echo "2/6 Packing the repo ($(git rev-parse --short HEAD))"
git ls-files -z | grep -zv '^\.github/' | tar -czf "/tmp/$ARCHIVE" --null -T -
echo "    $(du -h "/tmp/$ARCHIVE" | cut -f1)"

echo "3/6 Uploading"
upload_url=$(api GET "/files/upload" | jq -r '.attributes.url')
curl -fsS --retry 3 --retry-delay 3 -F "files=@/tmp/$ARCHIVE" "${upload_url}&directory=%2F" >/dev/null

echo "4/6 Unpacking over the old files"
api POST "/files/decompress" -d "{\"root\":\"/\",\"file\":\"$ARCHIVE\"}" >/dev/null

echo "5/6 Tidying up"
api POST "/files/delete" -d "{\"root\":\"/\",\"files\":[\"$ARCHIVE\"]}" >/dev/null || echo "    (could not delete $ARCHIVE; harmless)"

echo "6/6 Restarting the bot"
api POST "/power" -d '{"signal":"restart"}' >/dev/null

# Wait for it to come back up (up to 3 minutes; npm install on start can take a while).
# "running" only counts once the old process has been seen going down, or after 30 seconds.
# Some panels (HidenCloud's free one) refuse the status check; then the restart is all we can confirm.
state=unknown; seen_down=0
for i in $(seq 1 36); do
    sleep 5
    code=$(curl -sS -o /tmp/resources.json -w '%{http_code}' "$PANEL/api/client/servers/$SERVER_ID/resources" \
        -H "Authorization: Bearer $API_KEY" -H "Accept: Application/vnd.pterodactyl.v1+json") || code=000
    if [ "$code" = 401 ] || [ "$code" = 403 ]; then
        echo "Done: new code sent and the bot restarted. (This panel does not let the API read the bot's status, so check the console if anything looks off.)"
        exit 0
    fi
    state=$(jq -r '.attributes.current_state' /tmp/resources.json 2>/dev/null) || state=unknown
    [ "$state" != "running" ] && seen_down=1
    if [ "$state" = "running" ] && { [ "$seen_down" = 1 ] || [ "$i" -ge 6 ]; }; then
        echo "Live: the bot is running the new code."
        exit 0
    fi
done
echo "::warning::The code was sent and the bot was restarted, but it did not report 'running' within 3 minutes (last state: $state). Check the console on HidenCloud."
