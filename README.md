# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/Saripudin7/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/rank.svg)](https://make.fun/)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/Saripudin7/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/reward.svg)](https://make.fun/)

Entry for the [make.fun](https://make.fun/) bounty
`u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce`.

`main.ts` (which imports `main.mjs`) reads a JSON array of nested objects
from `/input/<id>.in` and writes a CSV table to `/output/<id>.out`: nested
plain objects are flattened into dotted column names, arrays stay compact
JSON, null and missing fields are empty cells, columns are sorted in
JavaScript's default string order, and fields are quoted only when they
hold a comma, a double quote, an LF or a CR. Pure Node.js standard library.

The flattener walks each row against a trie of key paths, so a path's
dotted column name and id are built once and reused by every later row,
then scatters each row's cells into sorted column positions and joins.
