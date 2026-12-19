"""Verify the Jobs origin locally without exposing its token in process arguments."""
import json
from http.client import HTTPConnection
from pathlib import Path


def check():
    runtime = Path.home() / ".config/jobs/runtime.env"
    token = next(line.split("=", 1)[1] for line in runtime.read_text().splitlines()
                 if line.startswith("JOBS_ORIGIN_TOKEN="))
    for endpoint, field in [("sources", "platforms"), ("search?page_size=1", "jobs"),
                            ("insights?search_key=all&page_size=1", "days")]:
        client = HTTPConnection("127.0.0.1", 8300, timeout=20)
        try:
            client.request("GET", "/api/jobs/" + endpoint, headers={"Authorization": "Bearer " + token})
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError(f"{endpoint} returned {response.status}")
            rows = json.load(response).get(field)
            if not isinstance(rows, list) or (field != "days" and not rows):
                raise ValueError(f"Unexpected {field} response from {endpoint}")
        finally:
            client.close()
    print("Authenticated Jobs sources, search and insights passed.")


if __name__ == "__main__":
    check()
