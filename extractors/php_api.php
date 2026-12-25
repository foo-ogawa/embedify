<?php
// List the classes, interfaces, traits, enums and functions declared under source directories.
//
// Usage: php php_api.php <namespace prefix or ""> <dir>...
// Prints JSON ({"symbols": [...]}); file paths are relative to the working directory.

error_reporting(E_ALL);
ini_set('display_errors', 'stderr');

function fail(string $message): never
{
    fwrite(STDERR, $message . "\n");
    exit(1);
}

function phpFiles(string $dir): array
{
    if (!is_dir($dir)) {
        fail("$dir: not a directory");
    }
    $files = [];
    $walker = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
    foreach ($walker as $entry) {
        if ($entry->isFile() && $entry->getExtension() === 'php') {
            $files[] = $entry->getPathname();
        }
    }
    sort($files);
    return $files;
}

/** Names of the classes, interfaces, traits and enums a file declares, and whether it declares functions. */
function declared(string $file): array
{
    $tokens = PhpToken::tokenize(file_get_contents($file));
    $namespace = '';
    $classes = [];
    $functions = false;
    $previous = null;
    for ($i = 0; $i < count($tokens); $i++) {
        $token = $tokens[$i];
        if ($token->isIgnorable()) {
            continue;
        }
        if ($token->is(T_NAMESPACE)) {
            $namespace = '';
            for ($i++; $i < count($tokens) && $tokens[$i]->text !== ';' && $tokens[$i]->text !== '{'; $i++) {
                if (!$tokens[$i]->isIgnorable()) {
                    $namespace .= $tokens[$i]->text;
                }
            }
        } elseif ($token->is([T_CLASS, T_INTERFACE, T_TRAIT, T_ENUM]) && !($previous && $previous->is([T_NEW, T_DOUBLE_COLON]))) {
            for ($j = $i + 1; $j < count($tokens); $j++) {
                if (!$tokens[$j]->isIgnorable()) {
                    if ($tokens[$j]->is(T_STRING)) {
                        $classes[] = ($namespace === '' ? '' : "$namespace\\") . $tokens[$j]->text;
                    }
                    break;
                }
            }
        } elseif ($token->is(T_FUNCTION) && !($previous && $previous->is(T_USE))) {
            // A named function anywhere (also inside `if` or a braced namespace); closures are not named.
            for ($j = $i + 1; $j < count($tokens); $j++) {
                if (!$tokens[$j]->isIgnorable() && $tokens[$j]->text !== '&') {
                    $functions = $functions || $tokens[$j]->text !== '(';
                    break;
                }
            }
        }
        $previous = $token;
    }
    return [$classes, $functions];
}

function relative(string $path): string
{
    $cwd = rtrim(str_replace('\\', '/', getcwd()), '/') . '/';
    $path = str_replace('\\', '/', $path);
    return str_starts_with($path, $cwd) ? substr($path, strlen($cwd)) : $path;
}

/** A value as PHP source, on one line. */
function literal(mixed $value): string
{
    if (is_array($value)) {
        $items = [];
        $list = array_is_list($value);
        foreach ($value as $key => $item) {
            $items[] = ($list ? '' : literal($key) . ' => ') . literal($item);
        }
        return '[' . implode(', ', $items) . ']';
    }
    if ($value === null) {
        return 'null';
    }
    return is_object($value) ? get_class($value) : var_export($value, true);
}

/** `text` without `namespace\` in front of names; a namespace that only contains it is kept. */
function withoutNamespace(string $text, string $namespace): string
{
    return $namespace === '' ? $text : preg_replace('/(?<![\w\x80-\xff\\\\])' . preg_quote($namespace, '/') . '\\\\(?=[\w\x80-\xff])/', '', $text);
}

/** A type without the namespace of the declaration it is in. */
function typeText(?ReflectionType $type, string $namespace): ?string
{
    return $type === null ? null : withoutNamespace((string) $type, $namespace);
}

function parameters(ReflectionFunctionAbstract $function, string $namespace): array
{
    $result = [];
    foreach ($function->getParameters() as $parameter) {
        $default = null;
        if ($parameter->isDefaultValueAvailable()) {
            $default = $parameter->isDefaultValueConstant()
                ? $parameter->getDefaultValueConstantName()
                : literal($parameter->getDefaultValue());
        }
        $result[] = [
            'name' => $parameter->getName(),
            'type' => typeText($parameter->getType(), $namespace) ?? 'mixed',
            'optional' => $parameter->isOptional(),
            'rest' => $parameter->isVariadic(),
            'defaultValue' => $default,
            'byRef' => $parameter->isPassedByReference(),
        ];
    }
    return $result;
}

function signature(ReflectionFunctionAbstract $function, string $namespace, string $prefix): array
{
    $parameters = parameters($function, $namespace);
    $written = [];
    foreach ($parameters as &$parameter) {
        $text = $parameter['type'] === 'mixed' ? '' : $parameter['type'] . ' ';
        $text .= ($parameter['byRef'] ? '&' : '') . ($parameter['rest'] ? '...' : '') . '$' . $parameter['name'];
        if ($parameter['defaultValue'] !== null) {
            $text .= ' = ' . $parameter['defaultValue'];
        }
        $written[] = $text;
        unset($parameter['byRef']);
    }
    unset($parameter);
    $returns = typeText($function->getReturnType(), $namespace);
    return [
        'code' => $prefix . 'function ' . $function->getShortName() . '(' . implode(', ', $written) . ')'
            . ($returns === null ? '' : ": $returns"),
        'doc' => $function->getDocComment() ?: '',
        'parameters' => $parameters,
        'returns' => $returns,
        'file' => relative($function->getFileName()),
        'line' => $function->getStartLine(),
    ];
}

function constantMember(ReflectionClass $class, ReflectionClassConstant $constant): array
{
    $isCase = $class->isEnum() && $constant->isEnumCase();
    $value = $constant->getValue();
    if ($isCase) {
        $value = $value instanceof BackedEnum ? $value->value : null;
    }
    return [
        'name' => $constant->getName(),
        'kind' => $isCase ? 'enum-member' : 'property',
        'static' => true,
        'readonly' => true,
        'protected' => $constant->isProtected(),
        'type' => $isCase && $value === null ? null : literal($value),
        'doc' => $constant->getDocComment() ?: '',
        'file' => relative($class->getFileName()),
        'line' => $class->getStartLine(),
    ];
}

function members(ReflectionClass $class): array
{
    $namespace = $class->getNamespaceName();
    $file = relative($class->getFileName());
    $members = [];
    foreach ($class->getReflectionConstants(ReflectionClassConstant::IS_PUBLIC | ReflectionClassConstant::IS_PROTECTED) as $constant) {
        if ($constant->getDeclaringClass()->getName() === $class->getName()) {
            $members[] = constantMember($class, $constant);
        }
    }
    foreach ($class->getProperties(ReflectionProperty::IS_PUBLIC | ReflectionProperty::IS_PROTECTED) as $property) {
        if ($property->getDeclaringClass()->getName() !== $class->getName() || $class->isEnum()) {
            continue;
        }
        $members[] = [
            'name' => $property->getName(),
            'kind' => 'property',
            'static' => $property->isStatic(),
            'readonly' => $property->isReadOnly(),
            'protected' => $property->isProtected(),
            'type' => typeText($property->getType(), $namespace) ?? 'mixed',
            'doc' => $property->getDocComment() ?: '',
            'file' => $file,
            'line' => $class->getStartLine(),
        ];
    }
    foreach ($class->getMethods(ReflectionMethod::IS_PUBLIC | ReflectionMethod::IS_PROTECTED) as $method) {
        // A trait method counts as the class's own; the built-in methods of an enum do not.
        if ($method->getDeclaringClass()->getName() !== $class->getName() || !$method->isUserDefined()) {
            continue;
        }
        if ($class->isEnum() && in_array($method->getName(), ['cases', 'from', 'tryFrom'], true)) {
            continue;
        }
        $prefix = ($method->isProtected() ? 'protected ' : 'public ') . ($method->isStatic() ? 'static ' : '');
        $sig = signature($method, $namespace, $prefix);
        $constructor = $method->getName() === '__construct';
        $members[] = [
            'name' => $constructor ? 'constructor' : $method->getName(),
            'kind' => $constructor ? 'constructor' : 'method',
            'static' => $method->isStatic(),
            'protected' => $method->isProtected(),
            'abstract' => $method->isAbstract() && !$class->isInterface(),
            'doc' => $sig['doc'],
            'signatures' => [$sig],
            'file' => $sig['file'],
            'line' => $sig['line'],
        ];
    }
    return $members;
}

function classSymbol(ReflectionClass $class): array
{
    $namespace = $class->getNamespaceName();
    $short = fn (string $name) => withoutNamespace($name, $namespace);
    $parent = $class->getParentClass();
    $interfaces = $class->getInterfaceNames();
    if ($parent) {
        $interfaces = array_diff($interfaces, $parent->getInterfaceNames());
    }
    if ($class->isEnum()) {
        $interfaces = array_diff($interfaces, ['UnitEnum', 'BackedEnum']);
    }
    $kind = $class->isEnum() ? 'enum' : ($class->isInterface() || $class->isTrait() ? 'interface' : 'class');
    return [
        'name' => $class->getShortName(),
        'kind' => $kind,
        'label' => $class->isTrait() ? 'Trait' : null,
        'doc' => $class->getDocComment() ?: '',
        'extends' => $parent ? [$short($parent->getName())] : [],
        'implements' => array_values(array_map($short, $interfaces)),
        'abstract' => $kind === 'class' && $class->isAbstract(),
        'members' => members($class),
        'file' => relative($class->getFileName()),
        'line' => $class->getStartLine(),
    ];
}

if ($argc < 3) {
    fail('usage: php_api.php <namespace prefix> <dir>...');
}
$prefix = trim($argv[1], '\\');
$dirs = array_map(fn (string $d) => realpath($d) ?: fail("$d: not found"), array_slice($argv, 2));

$classFiles = [];
$toLoad = [];
foreach ($dirs as $dir) {
    foreach (phpFiles($dir) as $file) {
        [$classes, $functions] = declared($file);
        foreach ($classes as $class) {
            $classFiles[strtolower($class)] = [$class, $file];
        }
        if ($classes || $functions) {
            $toLoad[] = $file;
        }
    }
}
spl_autoload_register(function (string $class) use ($classFiles): void {
    $entry = $classFiles[strtolower($class)] ?? null;
    if ($entry !== null) {
        require_once $entry[1];
    }
});
ob_start();
foreach ($toLoad as $file) {
    require_once $file;
}
ob_end_clean();

$inDirs = function (string|false $file) use ($dirs): bool {
    foreach ($dirs as $dir) {
        if ($file !== false && str_starts_with($file, $dir . DIRECTORY_SEPARATOR)) {
            return true;
        }
    }
    return false;
};
$wanted = fn (string $name) => $prefix === '' || str_starts_with($name, $prefix . '\\');

$symbols = [];
foreach ($classFiles as [$name, $file]) {
    if ($wanted($name) && (class_exists($name) || interface_exists($name) || trait_exists($name))) {
        $symbols[] = classSymbol(new ReflectionClass($name));
    }
}
foreach (get_defined_functions()['user'] as $name) {
    $function = new ReflectionFunction($name);
    if ($inDirs($function->getFileName()) && $wanted($function->getName())) {
        $sig = signature($function, $function->getNamespaceName(), '');
        $symbols[] = [
            'name' => $function->getShortName(),
            'kind' => 'function',
            'doc' => $sig['doc'],
            'signatures' => [$sig],
            'file' => $sig['file'],
            'line' => $sig['line'],
        ];
    }
}
foreach ($symbols as &$symbol) {
    if (array_key_exists('label', $symbol) && $symbol['label'] === null) {
        unset($symbol['label']);
    }
}
unset($symbol);

echo json_encode(['symbols' => $symbols], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), "\n";
