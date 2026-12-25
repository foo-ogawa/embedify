<?php

namespace Shop;

class Node
{
    public ?self $next = null;

    public function link(#[\SensitiveParameter] self|null $other = null, Node $by = new Node()): static
    {
        return $this;
    }
}

class Leaf extends Node
{
    public function up(parent $node): ?parent
    {
        return $node;
    }
}
