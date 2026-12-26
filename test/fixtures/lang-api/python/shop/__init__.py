"""A small package used by the tests."""

from .store import Color, Store, StoreOptions, open_store as open
from .util import MAX_ITEMS

__all__ = ["Color", "Store", "StoreOptions", "open", "MAX_ITEMS"]
