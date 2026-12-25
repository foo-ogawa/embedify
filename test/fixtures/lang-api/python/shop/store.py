from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Optional


class Color(Enum):
    RED = 1
    GREEN = 2


@dataclass
class StoreOptions:
    """Options of a store."""

    name: str
    color: Optional[Color] = None


class Store:
    """A store of items.

    Items are kept in the order they were added.
    """

    def __init__(self, options: StoreOptions) -> None:
        self.options = options
        self._items: list[str] = []

    @property
    def size(self) -> int:
        """Number of items."""
        return len(self._items)

    def add(self, item: str, *, times: int = 1) -> None:
        """Add an item."""
        self._items.extend([item] * times)

    @staticmethod
    def empty() -> Store:
        return Store(StoreOptions("empty"))

    def _hidden(self) -> None:
        pass


def open_store(name: str = "main", *tags: str) -> Store:
    """Open a store by name."""
    return Store(StoreOptions(name))
