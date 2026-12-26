<?php

namespace Shop;

/** A named store. */
interface Named
{
    public function name(): string;
}

enum Color: string
{
    case Red = 'red';
    case Green = 'green';
}

/**
 * A store of items.
 */
final class Store implements Named
{
    use Logs;

    public const MAX_ITEMS = 100;

    private array $items = [];

    public function __construct(public readonly string $label = 'main') {}

    public function name(): string
    {
        return $this->label;
    }

    /**
     * Add an item.
     *
     * @param string $item The item to add
     * @param int ...$times How often
     * @return self The same store
     */
    public function add(string $item, int ...$times): self
    {
        $this->items[] = $item;
        return $this;
    }

    public static function empty(): Store
    {
        return new self('empty');
    }

    /** @internal */
    public function raw(): array
    {
        return $this->items;
    }
}

/**
 * Open a store by name.
 *
 * @param Color|null $color Its color
 */
function openStore(?Color $color = null, array $tags = ['a', 'b']): Store
{
    return new Store();
}

/** @internal */
function hidden(): void {}
