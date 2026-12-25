// List the exported declarations of Go packages with go/build and go/doc.
//
// Usage: go run go_api.go <package_dir>...
// Prints JSON ({"symbols": [...]}); file paths are relative to EMBEDOC_CWD (or the working directory).
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/build"
	"go/doc"
	"go/parser"
	"go/printer"
	"go/token"
	"os"
	"path/filepath"
	"strings"
)

type parameter struct {
	Name         string  `json:"name"`
	Type         string  `json:"type"`
	Optional     bool    `json:"optional"`
	Rest         bool    `json:"rest"`
	DefaultValue *string `json:"defaultValue"`
}

type signature struct {
	Code           string      `json:"code"`
	Doc            string      `json:"doc"`
	Parameters     []parameter `json:"parameters"`
	Returns        *string     `json:"returns"`
	TypeParameters []string    `json:"typeParameters,omitempty"`
	File           string      `json:"file"`
	Line           int         `json:"line"`
}

type member struct {
	Name       string      `json:"name"`
	Kind       string      `json:"kind"`
	Type       *string     `json:"type"`
	Doc        string      `json:"doc"`
	Signatures []signature `json:"signatures,omitempty"`
	File       string      `json:"file"`
	Line       int         `json:"line"`
}

type symbol struct {
	Name           string      `json:"name"`
	Kind           string      `json:"kind"`
	Label          string      `json:"label,omitempty"`
	Doc            string      `json:"doc"`
	Code           *string     `json:"code"`
	TypeParameters []string    `json:"typeParameters,omitempty"`
	Extends        []string    `json:"extends"`
	Signatures     []signature `json:"signatures,omitempty"`
	Members        []member    `json:"members,omitempty"`
	File           string      `json:"file"`
	Line           int         `json:"line"`
}

var (
	fset    = token.NewFileSet()
	cwd     string
	symbols = []symbol{}
)

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}

func position(pos token.Pos) (string, int) {
	p := fset.Position(pos)
	rel, err := filepath.Rel(cwd, p.Filename)
	if err != nil {
		rel = p.Filename
	}
	return filepath.ToSlash(rel), p.Line
}

func print(node any) string {
	var buffer bytes.Buffer
	if err := printer.Fprint(&buffer, fset, node); err != nil {
		fail("cannot print a declaration: %v", err)
	}
	return buffer.String()
}

func ptr(s string) *string { return &s }

func parameters(fields *ast.FieldList) []parameter {
	result := []parameter{}
	if fields == nil {
		return result
	}
	for _, field := range fields.List {
		typ := print(field.Type)
		_, rest := field.Type.(*ast.Ellipsis)
		if len(field.Names) == 0 {
			result = append(result, parameter{Name: "_", Type: typ, Rest: rest})
		}
		for _, name := range field.Names {
			result = append(result, parameter{Name: name.Name, Type: typ, Rest: rest})
		}
	}
	return result
}

func returns(fields *ast.FieldList) *string {
	if fields == nil || len(fields.List) == 0 {
		return nil
	}
	types := []string{}
	for _, field := range fields.List {
		for i := 0; i < max(1, len(field.Names)); i++ {
			types = append(types, print(field.Type))
		}
	}
	if len(types) == 1 {
		return ptr(types[0])
	}
	return ptr("(" + strings.Join(types, ", ") + ")")
}

func typeParameters(fields *ast.FieldList) []string {
	names := []string{}
	if fields != nil {
		for _, field := range fields.List {
			for _, name := range field.Names {
				names = append(names, name.Name)
			}
		}
	}
	return names
}

func funcSignature(f *doc.Func) signature {
	decl := *f.Decl
	decl.Body, decl.Doc = nil, nil
	file, line := position(f.Decl.Name.Pos())
	return signature{
		Code:           print(&decl),
		Doc:            f.Doc,
		Parameters:     parameters(f.Decl.Type.Params),
		Returns:        returns(f.Decl.Type.Results),
		TypeParameters: typeParameters(f.Decl.Type.TypeParams),
		File:           file,
		Line:           line,
	}
}

func function(f *doc.Func) {
	sig := funcSignature(f)
	symbols = append(symbols, symbol{Name: f.Name, Kind: "function", Doc: f.Doc, Signatures: []signature{sig}, File: sig.File, Line: sig.Line})
}

func values(list []*doc.Value) {
	for _, value := range list {
		for _, spec := range value.Decl.Specs {
			vs := spec.(*ast.ValueSpec)
			for _, name := range vs.Names {
				if !name.IsExported() {
					continue
				}
				text := value.Decl.Tok.String() + " " + name.Name
				if vs.Type != nil {
					text += " " + print(vs.Type)
				}
				comment := value.Doc
				if vs.Doc.Text() != "" {
					comment = vs.Doc.Text()
				} else if vs.Comment.Text() != "" {
					comment = vs.Comment.Text()
				}
				file, line := position(name.Pos())
				symbols = append(symbols, symbol{Name: name.Name, Kind: "variable", Doc: comment, Code: ptr(text), File: file, Line: line})
			}
		}
	}
}

func fieldDoc(field *ast.Field) string {
	if field.Doc.Text() != "" {
		return field.Doc.Text()
	}
	return field.Comment.Text()
}

func typeSymbol(t *doc.Type) {
	var spec *ast.TypeSpec
	for _, s := range t.Decl.Specs {
		if ts := s.(*ast.TypeSpec); ts.Name.Name == t.Name {
			spec = ts
		}
	}
	file, line := position(spec.Name.Pos())
	s := symbol{Name: t.Name, Kind: "type", Doc: t.Doc, Extends: []string{}, TypeParameters: typeParameters(spec.TypeParams), File: file, Line: line}
	switch kind := spec.Type.(type) {
	case *ast.StructType:
		s.Kind, s.Label = "class", "Struct"
		for _, field := range kind.Fields.List {
			if len(field.Names) == 0 {
				s.Extends = append(s.Extends, print(field.Type))
			}
			for _, name := range field.Names {
				if !name.IsExported() {
					continue
				}
				f, l := position(name.Pos())
				s.Members = append(s.Members, member{Name: name.Name, Kind: "property", Type: ptr(print(field.Type)), Doc: fieldDoc(field), File: f, Line: l})
			}
		}
	case *ast.InterfaceType:
		s.Kind = "interface"
		for _, field := range kind.Methods.List {
			fn, ok := field.Type.(*ast.FuncType)
			if !ok {
				s.Extends = append(s.Extends, print(field.Type))
				continue
			}
			for _, name := range field.Names {
				if !name.IsExported() {
					continue
				}
				f, l := position(name.Pos())
				sig := signature{
					Code:       name.Name + strings.TrimPrefix(print(fn), "func"),
					Doc:        fieldDoc(field),
					Parameters: parameters(fn.Params),
					Returns:    returns(fn.Results),
					File:       f,
					Line:       l,
				}
				s.Members = append(s.Members, member{Name: name.Name, Kind: "method", Doc: sig.Doc, Signatures: []signature{sig}, File: f, Line: l})
			}
		}
	default:
		assign := ""
		if spec.Assign.IsValid() {
			assign = "= "
		}
		s.Code = ptr("type " + t.Name + " " + assign + print(spec.Type))
	}
	for _, method := range t.Methods {
		sig := funcSignature(method)
		s.Members = append(s.Members, member{Name: method.Name, Kind: "method", Doc: method.Doc, Signatures: []signature{sig}, File: sig.File, Line: sig.Line})
	}
	symbols = append(symbols, s)
	for _, f := range t.Funcs {
		function(f)
	}
	values(t.Consts)
	values(t.Vars)
}

func load(dir string) {
	pkg, err := build.ImportDir(dir, 0)
	if err != nil {
		fail("%s: %v", dir, err)
	}
	files := []*ast.File{}
	for _, name := range append(append([]string{}, pkg.GoFiles...), pkg.CgoFiles...) {
		file, err := parser.ParseFile(fset, filepath.Join(dir, name), nil, parser.ParseComments)
		if err != nil {
			fail("%v", err)
		}
		files = append(files, file)
	}
	documented, err := doc.NewFromFiles(fset, files, "package/"+pkg.Name)
	if err != nil {
		fail("%s: %v", dir, err)
	}
	for _, t := range documented.Types {
		typeSymbol(t)
	}
	for _, f := range documented.Funcs {
		function(f)
	}
	values(documented.Consts)
	values(documented.Vars)
}

func main() {
	cwd = os.Getenv("EMBEDOC_CWD")
	if cwd == "" {
		var err error
		if cwd, err = os.Getwd(); err != nil {
			fail("%v", err)
		}
	}
	for _, dir := range os.Args[1:] {
		abs := dir
		if !filepath.IsAbs(abs) {
			abs = filepath.Join(cwd, dir)
		}
		load(abs)
	}
	out := json.NewEncoder(os.Stdout)
	out.SetEscapeHTML(false)
	out.SetIndent("", " ")
	if err := out.Encode(map[string]any{"symbols": symbols}); err != nil {
		fail("%v", err)
	}
}
