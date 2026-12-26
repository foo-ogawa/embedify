<?php

namespace Shop;

/** Logging shared by stores. */
trait Logs
{
    /** Log a receipt of another namespace. */
    public function log(\MyShop\Receipt $receipt): void {}
}
