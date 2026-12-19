"""Check Caddy, the SPA, protected paths and the SQLite API through one hostname."""
import json
import sys
import time
from urllib.request import urlopen, Request
from urllib.error import HTTPError

site = "https://jobs.chan179.com" if "--public" in sys.argv else "http://127.0.0.1:3400"


def check():
    for path in ("/", "/saved"):
        with urlopen(site + path, timeout=10) as response:
            assert response.headers.get("X-Jobs-Host") == "vps", path
            assert b"<title>Jobs</title>" in response.read(), path
    with urlopen(site + "/jobs-bookmark.svg", timeout=10) as response:
        assert response.headers.get_content_type() == "image/svg+xml"
    for query, key in (("sources", "platforms"), ("search?page_size=1", "jobs"),
                       ("insights?search_key=all&page_size=1", "days")):
        request = Request(site + "/api/jobs/" + query, headers={"Authorization": "Bearer client"})
        with urlopen(request, timeout=20) as response:
            assert response.headers.get("X-Jobs-Backend") == "vps-sqlite", query
            rows = json.load(response)[key]
            assert isinstance(rows, list) and (key == "days" or rows), query
    for path, method in (("/api/unknown", "GET"), ("/ready", "GET"), ("/api/jobs/search", "POST")):
        try:
            with urlopen(Request(site + path, method=method), timeout=10):
                raise AssertionError(path)
        except HTTPError as error:
            if error.code != 404:
                raise
    print(site, "passed dashboard, SPA, favicon, three SQLite queries and route restrictions")


for attempt in range(10):
    try:
        check()
        break
    except (OSError, AssertionError, ValueError, KeyError) as error:
        if attempt == 9:
            raise
        print("Waiting for Jobs web", error, flush=True)
        time.sleep(3)
