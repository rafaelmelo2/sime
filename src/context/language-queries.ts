/**
 * Consultas Tree-sitter por linguagem. Convenção de capturas:
 * - definições: `@function|@method|@class|@interface|@type|@enum|@module` no nó inteiro,
 *   `@name` no identificador e `@owner` quando o dono do método vem de fora do corpo (Go, Rust);
 * - chamadas: `@callee` no último segmento do nome chamado;
 * - imports: `@module` no caminho do módulo.
 */

export type LanguageQueries = Readonly<{
  definitions: string;
  calls: string;
  imports: string;
}>;

const TYPESCRIPT_COMMON_DEFINITIONS = `
(function_declaration name: (identifier) @name) @function
(generator_function_declaration name: (identifier) @name) @function
(method_definition name: (_) @name) @method
(lexical_declaration
  (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @function
`;

const TYPESCRIPT_ONLY_DEFINITIONS = `
(class_declaration name: (type_identifier) @name) @class
(abstract_class_declaration name: (type_identifier) @name) @class
(interface_declaration name: (type_identifier) @name) @interface
(type_alias_declaration name: (type_identifier) @name) @type
(enum_declaration name: (identifier) @name) @enum
`;

const JAVASCRIPT_ONLY_DEFINITIONS = `
(class_declaration name: (identifier) @name) @class
`;

const ECMASCRIPT_CALLS = `
(call_expression function: (identifier) @callee)
(call_expression function: (member_expression property: (property_identifier) @callee))
(new_expression constructor: (identifier) @callee)
`;

const ECMASCRIPT_IMPORTS = `
(import_statement source: (string (string_fragment) @module))
(export_statement source: (string (string_fragment) @module))
(call_expression function: (import) arguments: (arguments (string (string_fragment) @module)))
(call_expression
  function: (identifier) @required
  arguments: (arguments (string (string_fragment) @module))
  (#eq? @required "require"))
`;

export const TYPESCRIPT_QUERIES: LanguageQueries = {
  definitions: TYPESCRIPT_COMMON_DEFINITIONS + TYPESCRIPT_ONLY_DEFINITIONS,
  calls: ECMASCRIPT_CALLS,
  imports: ECMASCRIPT_IMPORTS,
};

export const JAVASCRIPT_QUERIES: LanguageQueries = {
  definitions: TYPESCRIPT_COMMON_DEFINITIONS + JAVASCRIPT_ONLY_DEFINITIONS,
  calls: ECMASCRIPT_CALLS,
  imports: ECMASCRIPT_IMPORTS,
};

export const PYTHON_QUERIES: LanguageQueries = {
  definitions: `
(function_definition name: (identifier) @name) @function
(class_definition name: (identifier) @name) @class
`,
  calls: `
(call function: (identifier) @callee)
(call function: (attribute attribute: (identifier) @callee))
`,
  imports: `
(import_statement name: (dotted_name) @module)
(import_statement name: (aliased_import name: (dotted_name) @module))
(import_from_statement module_name: [(dotted_name) (relative_import)] @module)
`,
};

export const GO_QUERIES: LanguageQueries = {
  definitions: `
(function_declaration name: (identifier) @name) @function
(method_declaration
  receiver: (parameter_list
    (parameter_declaration type: [(type_identifier) @owner (pointer_type (type_identifier) @owner)]))
  name: (field_identifier) @name) @method
(type_spec name: (type_identifier) @name type: (struct_type)) @class
(type_spec name: (type_identifier) @name type: (interface_type)) @interface
(type_spec name: (type_identifier) @name type: [(type_identifier) (qualified_type) (pointer_type) (slice_type) (map_type) (array_type) (function_type)]) @type
`,
  calls: `
(call_expression function: (identifier) @callee)
(call_expression function: (selector_expression field: (field_identifier) @callee))
`,
  imports: `
(import_spec path: (interpreted_string_literal) @module)
(import_spec path: (raw_string_literal) @module)
`,
};

export const RUST_QUERIES: LanguageQueries = {
  definitions: `
(function_item name: (identifier) @name) @function
(function_signature_item name: (identifier) @name) @function
(impl_item
  type: (type_identifier) @owner
  body: (declaration_list (function_item name: (identifier) @name) @method))
(impl_item
  type: (generic_type type: (type_identifier) @owner)
  body: (declaration_list (function_item name: (identifier) @name) @method))
(struct_item name: (type_identifier) @name) @class
(enum_item name: (type_identifier) @name) @enum
(trait_item name: (type_identifier) @name) @interface
(type_item name: (type_identifier) @name) @type
(mod_item name: (identifier) @name body: (declaration_list)) @module
`,
  calls: `
(call_expression function: (identifier) @callee)
(call_expression function: (field_expression field: (field_identifier) @callee))
(call_expression function: (scoped_identifier name: (identifier) @callee))
`,
  imports: `
(use_declaration argument: (identifier) @module)
(use_declaration argument: (scoped_identifier) @module)
(use_declaration argument: (scoped_use_list path: (_) @module))
(use_declaration argument: (use_as_clause path: (_) @module))
`,
};

export const JAVA_QUERIES: LanguageQueries = {
  definitions: `
(class_declaration name: (identifier) @name) @class
(record_declaration name: (identifier) @name) @class
(interface_declaration name: (identifier) @name) @interface
(enum_declaration name: (identifier) @name) @enum
(method_declaration name: (identifier) @name) @function
(constructor_declaration name: (identifier) @name) @function
`,
  calls: `
(method_invocation name: (identifier) @callee)
(object_creation_expression type: (type_identifier) @callee)
`,
  imports: `
(import_declaration (scoped_identifier) @module)
`,
};
