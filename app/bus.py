"""In-Memory-Eventbus für Live-Updates per Server-Sent Events."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any


class EventBus:
    def __init__(self) -> None:
        self._subs: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def subscribe(self, slug: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        self._subs[slug].add(queue)
        return queue

    def unsubscribe(self, slug: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        queues = self._subs.get(slug)
        if not queues:
            return
        queues.discard(queue)
        if not queues:
            self._subs.pop(slug, None)

    async def publish(self, slug: str, payload: dict[str, Any]) -> None:
        for queue in list(self._subs.get(slug, ())):
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                # Langsamer Client: ältestes Event verwerfen, damit die Wand aktuell bleibt.
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
                try:
                    queue.put_nowait(payload)
                except asyncio.QueueFull:
                    pass

    def subscriber_count(self, slug: str) -> int:
        return len(self._subs.get(slug, ()))


bus = EventBus()
