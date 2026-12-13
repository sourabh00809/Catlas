from __future__ import annotations

import json
import queue
import threading
from collections import defaultdict
from typing import Any


class EventBroker:
    def __init__(self) -> None:
        self._subscribers: dict[str, set[queue.Queue]] = defaultdict(set)
        self._lock = threading.Lock()

    def subscribe(self, project_id: str) -> queue.Queue:
        channel: queue.Queue = queue.Queue(maxsize=256)
        with self._lock:
            self._subscribers[project_id].add(channel)
        return channel

    def unsubscribe(self, project_id: str, channel: queue.Queue) -> None:
        with self._lock:
            self._subscribers[project_id].discard(channel)
            if not self._subscribers[project_id]:
                self._subscribers.pop(project_id, None)

    def publish(self, project_id: str, event: dict[str, Any]) -> None:
        payload = json.dumps(event, default=str)
        with self._lock:
            channels = list(self._subscribers.get(project_id, set()))
        for channel in channels:
            try:
                channel.put_nowait(payload)
            except queue.Full:
                # Slow client: drop the oldest queued event and retry once.
                try:
                    channel.get_nowait()
                    channel.put_nowait(payload)
                except (queue.Empty, queue.Full):
                    continue


broker = EventBroker()
