"""List the public API of a Python package: the names of __all__ in its __init__.py.

Usage: python3 python_api.py <package_dir>
Prints JSON ({"symbols": [...]}); file paths are relative to the working directory.
"""

import ast
import json
import os
import sys


def fail(message):
    sys.stderr.write(message + "\n")
    sys.exit(1)


class Module:
    def __init__(self, path):
        self.path = path
        with open(path, encoding="utf-8") as handle:
            self.tree = ast.parse(handle.read(), path)

    def statements(self, body=None):
        """Top-level statements, including those inside if/try blocks."""
        for node in self.tree.body if body is None else body:
            yield node
            if isinstance(node, ast.If):
                yield from self.statements(node.body)
                yield from self.statements(node.orelse)
            elif isinstance(node, ast.Try):
                yield from self.statements(node.body)


MODULES = {}


def load(path):
    if path not in MODULES:
        MODULES[path] = Module(path)
    return MODULES[path]


def module_file(base):
    for candidate in (base + ".py", os.path.join(base, "__init__.py")):
        if os.path.isfile(candidate):
            return candidate
    return None


def imported_from(module, node, package_dir):
    """The file an `from x import y` statement reads, when it is inside the package."""
    if node.level:
        base = os.path.dirname(module.path)
        for _ in range(node.level - 1):
            base = os.path.dirname(base)
    elif node.module and node.module.split(".")[0] == os.path.basename(package_dir):
        base = os.path.dirname(package_dir)
    else:
        return None
    if node.module:
        base = os.path.join(base, *node.module.split("."))
    return module_file(base)


def resolve(module, name, package_dir, seen):
    """The statement that defines `name`, following imports inside the package."""
    if (module.path, name) in seen:
        return None
    seen.add((module.path, name))
    found = None
    for node in module.statements():
        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            found = (module, node)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if any(isinstance(t, ast.Name) and t.id == name for t in targets):
                found = (module, node)
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if (alias.asname or alias.name) != name:
                    continue
                path = imported_from(module, node, package_dir)
                if path:
                    resolved = resolve(load(path), alias.name, package_dir, seen)
                    if resolved:
                        found = resolved
    return found


def all_names(module):
    names = []
    for node in module.statements():
        value = None
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets):
            value, names = node.value, []
        elif isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name) and node.target.id == "__all__":
            value = node.value
        elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
            call = node.value
            func = call.func
            if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) and func.value.id == "__all__":
                if func.attr == "extend" and len(call.args) == 1:
                    value = call.args[0]
                elif func.attr == "append" and len(call.args) == 1:
                    value = ast.List(elts=call.args)
                elif func.attr not in ("sort", "reverse"):  # the order of the names does not change them
                    fail(f"{module.path}:{node.lineno}: cannot read {ast.unparse(node)}")
        if value is not None:
            try:
                names.extend(ast.literal_eval(value))
            except ValueError:
                fail(f"{module.path}:{node.lineno}: __all__ must list the names literally: {ast.unparse(node)}")
    if not names:
        fail(f"{module.path}: no __all__ (the public names of the package)")
    return names


def text(node):
    return None if node is None else ast.unparse(node)


def relative(path):
    return os.path.relpath(path).replace(os.sep, "/")


def parameters(args, skip_first):
    result = []
    positional = args.posonlyargs + args.args
    defaults = [None] * (len(positional) - len(args.defaults)) + list(args.defaults)
    entries = [(a, d, False, "") for a, d in zip(positional, defaults)]
    if skip_first and entries:
        entries = entries[1:]
    if args.vararg:
        entries.append((args.vararg, None, True, "*"))
    entries += [(a, d, False, "") for a, d in zip(args.kwonlyargs, args.kw_defaults)]
    if args.kwarg:
        entries.append((args.kwarg, None, True, "**"))
    for arg, default, rest, prefix in entries:
        result.append(
            {
                "name": prefix + arg.arg,
                "type": text(arg.annotation) or "Any",
                "optional": default is not None or rest,
                "rest": rest,
                "defaultValue": text(default),
            }
        )
    return result


def signature(module, node, skip_first):
    prefix = "async def " if isinstance(node, ast.AsyncFunctionDef) else "def "
    code = f"{prefix}{node.name}({ast.unparse(node.args)})"
    if node.returns is not None:
        code += f" -> {text(node.returns)}"
    return {
        "code": code,
        "doc": ast.get_docstring(node) or "",
        "parameters": parameters(node.args, skip_first),
        "returns": text(node.returns),
        "file": relative(module.path),
        "line": node.lineno,
    }


def decorators(node):
    return [ast.unparse(d).split("(")[0].split(".")[-1] for d in node.decorator_list]


def base_names(node):
    return [ast.unparse(b).split("[")[0].split(".")[-1] for b in node.bases]


def member(module, name, kind, node, **extra):
    base = {"name": name, "kind": kind, "file": relative(module.path), "line": node.lineno}
    base.update(extra)
    return base


def class_members(module, node, is_enum):
    members = []
    body = node.body
    for index, item in enumerate(body):
        following = body[index + 1] if index + 1 < len(body) else None
        attribute_doc = ""
        if isinstance(following, ast.Expr) and isinstance(following.value, ast.Constant) and isinstance(following.value.value, str):
            attribute_doc = following.value.value
        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names = decorators(item)
            if item.name == "__init__":
                sig = signature(module, item, True)
                members.append(member(module, "constructor", "constructor", item, doc=sig["doc"], signatures=[sig]))
                continue
            if item.name.startswith("_") or "setter" in names or "overload" in names:
                continue
            if "property" in names or "cached_property" in names:
                members.append(member(module, item.name, "accessor", item, type=text(item.returns), doc=ast.get_docstring(item) or ""))
                continue
            static = "staticmethod" in names or "classmethod" in names
            sig = signature(module, item, "staticmethod" not in names)
            members.append(member(module, item.name, "method", item, static=static, doc=sig["doc"], signatures=[sig]))
        elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name) and not item.target.id.startswith("_"):
            members.append(
                member(module, item.target.id, "property", item, type=text(item.annotation), optional=item.value is not None, doc=attribute_doc)
            )
        elif isinstance(item, ast.Assign):
            for target in item.targets:
                if isinstance(target, ast.Name) and not target.id.startswith("_"):
                    kind = "enum-member" if is_enum else "property"
                    members.append(member(module, target.id, kind, item, type=text(item.value), static=True, doc=attribute_doc))
    return members


def symbol(name, module, node):
    base = {"name": name, "file": relative(module.path), "line": node.lineno}
    if isinstance(node, ast.ClassDef):
        bases = base_names(node)
        is_enum = any(b.endswith("Enum") or b in ("IntFlag", "Flag") for b in bases)
        kind = "enum" if is_enum else "interface" if "Protocol" in bases else "class"
        base.update(
            kind=kind,
            doc=ast.get_docstring(node) or "",
            extends=[text(b) for b in node.bases],
            members=class_members(module, node, is_enum),
        )
    elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        sig = signature(module, node, False)
        base.update(kind="function", doc=sig["doc"], signatures=[sig])
    else:
        base.update(kind="variable", doc="", code=ast.unparse(node).split("\n")[0])
    return base


def main():
    if len(sys.argv) != 2:
        fail("usage: python_api.py <package_dir>")
    package_dir = os.path.abspath(sys.argv[1])
    init = os.path.join(package_dir, "__init__.py")
    if not os.path.isfile(init):
        fail(f"{init}: not found")
    module = load(init)
    symbols = []
    missing = []
    for name in all_names(module):
        if name.startswith("__"):
            continue
        found = resolve(module, name, package_dir, set())
        if found is None:
            missing.append(name)
        else:
            symbols.append(symbol(name, *found))
    if missing:
        fail(f"{init}: __all__ names without a definition in the package: {', '.join(missing)}")
    json.dump({"symbols": symbols}, sys.stdout, ensure_ascii=False, indent=1)
    sys.stdout.write("\n")


main()
