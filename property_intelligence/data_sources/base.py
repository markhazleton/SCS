from __future__ import annotations

from dataclasses import dataclass, field
import time
from typing import Any

import requests


@dataclass(slots=True)
class HttpClient:
    timeout: int = 60
    max_retries: int = 3
    backoff_seconds: float = 1.5
    session: requests.Session = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self.session = requests.Session()

    def get_json(self, url: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        last_error: Exception | None = None
        for attempt in range(1, self.max_retries + 1):
            try:
                response = self.session.get(url, params=params, timeout=self.timeout)
                response.raise_for_status()
                return response.json()
            except Exception as error:
                last_error = error
                if attempt == self.max_retries:
                    break
                time.sleep(self.backoff_seconds * attempt)
        raise RuntimeError(f"Request failed for {url}: {last_error}") from last_error
