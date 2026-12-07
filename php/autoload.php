<?php

// Without Composer: require __DIR__ . '/ucitem-php/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'Ucitem\\')) {
        $file = __DIR__ . '/src/' . str_replace('\\', '/', substr($class, 7)) . '.php';
        if (is_file($file)) {
            require $file;
        }
    }
});
