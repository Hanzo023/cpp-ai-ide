import type * as monaco from 'monaco-editor';
import type { CompilerDiagnostic, WorkspaceFile } from '@shared/types';

// =============================================================================
// Types for Local C/C++ Context Parsing & Smart IntelliSense
// =============================================================================

export interface ParsedInclude {
  header: string;
  isSystem: boolean;
  line: number;
}

export interface ParsedMember {
  name: string;
  kind: 'field' | 'method';
  typeOrReturn: string;
  signature?: string;
  line: number;
}

export interface ParsedStructOrClass {
  name: string;
  kind: 'struct' | 'class' | 'enum';
  namespaceName?: string;
  members: ParsedMember[];
  enumValues?: string[];
  fileName: string;
  line: number;
}

export interface ParsedFunction {
  name: string;
  returnType: string;
  params: string;
  signature: string;
  namespaceName?: string;
  fileName: string;
  line: number;
}

export interface ParsedVariable {
  name: string;
  type: string;
  baseType: string;
  templateArg?: string;
  isPointer: boolean;
  isLocal: boolean;
  line: number;
  fileName: string;
}

export interface ParsedTypeAlias {
  name: string;
  target: string;
  line: number;
  fileName: string;
}

export interface ParsedCppContext {
  includes: ParsedInclude[];
  structs: ParsedStructOrClass[];
  functions: ParsedFunction[];
  variables: ParsedVariable[];
  namespaces: string[];
  typeAliases: ParsedTypeAlias[];
  allSymbolNames: string[];
}

export type CppCompletionKind =
  | 'method'
  | 'function'
  | 'field'
  | 'variable'
  | 'struct'
  | 'class'
  | 'enum'
  | 'enumMember'
  | 'module'
  | 'snippet'
  | 'keyword'
  | 'file'
  | 'typeParameter';

export interface CppCompletionCandidate {
  label: string;
  kind: CppCompletionKind;
  insertText: string;
  isSnippet?: boolean;
  detail: string;
  documentation?: string;
  sortText: string;
  filterText?: string;
  /** Optional character length before cursor to replace (used e.g. inside #include <...>) */
  replacePrefixLength?: number;
  /** Optional character length after cursor to replace (used e.g. to consume auto-closed '>' or '"') */
  replaceSuffixLength?: number;
}

// =============================================================================
// Standard Headers & STL Knowledge Base
// =============================================================================

export const CPP_STANDARD_HEADERS: ReadonlyArray<{ header: string; summary: string }> = [
  { header: 'iostream', summary: 'Standard input/output streams (std::cin, std::cout, std::cerr)' },
  { header: 'vector', summary: 'Dynamic contiguous array container (std::vector)' },
  { header: 'algorithm', summary: 'Sorting, searching, and range algorithms (std::sort, std::lower_bound)' },
  { header: 'string', summary: 'Mutable string class and string conversions (std::string, std::stoi)' },
  { header: 'string_view', summary: 'Non-owning string view (std::string_view)' },
  { header: 'unordered_map', summary: 'Hash-table key-value map (std::unordered_map)' },
  { header: 'map', summary: 'Ordered balanced-tree map (std::map)' },
  { header: 'unordered_set', summary: 'Hash-table unique set (std::unordered_set)' },
  { header: 'set', summary: 'Ordered unique set (std::set)' },
  { header: 'queue', summary: 'FIFO queue and heap priority_queue (std::queue, std::priority_queue)' },
  { header: 'deque', summary: 'Double-ended queue (std::deque)' },
  { header: 'stack', summary: 'LIFO stack adaptor (std::stack)' },
  { header: 'array', summary: 'Fixed-size compile-time array (std::array)' },
  { header: 'utility', summary: 'std::pair, std::move, std::swap, std::exchange' },
  { header: 'tuple', summary: 'Fixed-size heterogeneous tuple (std::tuple)' },
  { header: 'memory', summary: 'Smart pointers (std::unique_ptr, std::shared_ptr, std::make_unique)' },
  { header: 'cmath', summary: 'Math functions (std::sqrt, std::pow, std::abs, std::floor)' },
  { header: 'numeric', summary: 'Numeric algorithms (std::accumulate, std::iota, std::gcd, std::lcm)' },
  { header: 'limits', summary: 'Numeric limits (std::numeric_limits<T>::max())' },
  { header: 'sstream', summary: 'String-based streams (std::stringstream, std::istringstream)' },
  { header: 'fstream', summary: 'File input/output streams (std::ifstream, std::ofstream)' },
  { header: 'iomanip', summary: 'Stream manipulators (std::setprecision, std::fixed, std::setw)' },
  { header: 'functional', summary: 'Function objects, std::function, std::greater' },
  { header: 'optional', summary: 'Nullable value wrapper (std::optional)' },
  { header: 'variant', summary: 'Type-safe union (std::variant)' },
  { header: 'span', summary: 'Non-owning contiguous view (std::span, C++20)' },
  { header: 'ranges', summary: 'Composable range views and algorithms (std::ranges, C++20)' },
  { header: 'bit', summary: 'Bit manipulation utilities (std::popcount, std::bit_width, C++20)' },
  { header: 'chrono', summary: 'Clocks, durations, and time points (std::chrono)' },
  { header: 'thread', summary: 'Standard threads (std::thread)' },
  { header: 'mutex', summary: 'Mutual exclusion primitives (std::mutex, std::lock_guard)' },
  { header: 'cassert', summary: 'Runtime assertions (assert)' },
  { header: 'cstring', summary: 'C-style string/memory ops (std::memset, std::memcpy, std::strlen)' },
  { header: 'cstdlib', summary: 'General utilities (std::abs, std::exit, std::rand)' },
  { header: 'cstdint', summary: 'Fixed-width integers (int64_t, uint32_t, INT64_MAX)' },
  { header: 'cstdio', summary: 'C-style I/O (printf, scanf, fprintf)' },
  { header: 'bits/stdc++.h', summary: 'GCC precompiled header including the C++ standard library' },
];

export const C_STANDARD_HEADERS: ReadonlyArray<{ header: string; summary: string }> = [
  { header: 'stdio.h', summary: 'Standard C I/O (printf, scanf, fgets, FILE)' },
  { header: 'stdlib.h', summary: 'Memory allocation & utilities (malloc, free, qsort, atoi)' },
  { header: 'string.h', summary: 'String and memory functions (strlen, strcmp, memcpy, memset)' },
  { header: 'math.h', summary: 'Math functions (sqrt, pow, fabs, sin, cos)' },
  { header: 'stdbool.h', summary: 'Boolean type (bool, true, false)' },
  { header: 'stdint.h', summary: 'Fixed-width integer types (int32_t, uint64_t)' },
  { header: 'ctype.h', summary: 'Character classification (isalpha, isdigit, tolower)' },
  { header: 'limits.h', summary: 'Integer type limits (INT_MAX, INT_MIN)' },
  { header: 'time.h', summary: 'Time and date utilities (time, clock)' },
  { header: 'assert.h', summary: 'Diagnostics macro (assert)' },
];

interface StlMemberDef {
  name: string;
  kind: 'method' | 'field';
  insertText: string;
  isSnippet?: boolean;
  detail: string;
  documentation: string;
}

const STL_CONTAINER_MEMBERS: Record<string, StlMemberDef[]> = {
  vector: [
    { name: 'push_back', kind: 'method', insertText: 'push_back(${1:value})', isSnippet: true, detail: 'void push_back(const T& value)', documentation: 'Appends an element to the end of the vector.' },
    { name: 'emplace_back', kind: 'method', insertText: 'emplace_back(${1:args})', isSnippet: true, detail: 'reference emplace_back(Args&&... args)', documentation: 'Constructs an element in-place at the end.' },
    { name: 'pop_back', kind: 'method', insertText: 'pop_back()', detail: 'void pop_back()', documentation: 'Removes the last element.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns the number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether the vector is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Erases all elements.' },
    { name: 'begin', kind: 'method', insertText: 'begin()', detail: 'iterator begin()', documentation: 'Returns iterator to the first element.' },
    { name: 'end', kind: 'method', insertText: 'end()', detail: 'iterator end()', documentation: 'Returns iterator past the last element.' },
    { name: 'rbegin', kind: 'method', insertText: 'rbegin()', detail: 'reverse_iterator rbegin()', documentation: 'Returns reverse iterator to the last element.' },
    { name: 'rend', kind: 'method', insertText: 'rend()', detail: 'reverse_iterator rend()', documentation: 'Returns reverse iterator before the first element.' },
    { name: 'front', kind: 'method', insertText: 'front()', detail: 'reference front()', documentation: 'Accesses the first element.' },
    { name: 'back', kind: 'method', insertText: 'back()', detail: 'reference back()', documentation: 'Accesses the last element.' },
    { name: 'at', kind: 'method', insertText: 'at(${1:index})', isSnippet: true, detail: 'reference at(size_type pos)', documentation: 'Bounds-checked element access.' },
    { name: 'reserve', kind: 'method', insertText: 'reserve(${1:new_cap})', isSnippet: true, detail: 'void reserve(size_type new_cap)', documentation: 'Pre-allocates storage for at least new_cap elements.' },
    { name: 'resize', kind: 'method', insertText: 'resize(${1:count})', isSnippet: true, detail: 'void resize(size_type count)', documentation: 'Resizes the container to contain count elements.' },
    { name: 'assign', kind: 'method', insertText: 'assign(${1:count}, ${2:value})', isSnippet: true, detail: 'void assign(size_type count, const T& value)', documentation: 'Replaces contents with count copies of value.' },
    { name: 'insert', kind: 'method', insertText: 'insert(${1:pos}, ${2:value})', isSnippet: true, detail: 'iterator insert(const_iterator pos, const T& value)', documentation: 'Inserts value before pos.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:pos})', isSnippet: true, detail: 'iterator erase(const_iterator pos)', documentation: 'Removes element at pos.' },
    { name: 'data', kind: 'method', insertText: 'data()', detail: 'T* data()', documentation: 'Direct pointer to the underlying contiguous array.' },
    { name: 'capacity', kind: 'method', insertText: 'capacity()', detail: 'size_type capacity() const', documentation: 'Returns currently allocated storage capacity.' },
  ],
  string: [
    { name: 'length', kind: 'method', insertText: 'length()', detail: 'size_type length() const', documentation: 'Returns the number of characters.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns the number of characters.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether the string is empty.' },
    { name: 'substr', kind: 'method', insertText: 'substr(${1:pos}, ${2:len})', isSnippet: true, detail: 'string substr(size_type pos = 0, size_type len = npos) const', documentation: 'Returns a substring starting at pos.' },
    { name: 'find', kind: 'method', insertText: 'find(${1:str})', isSnippet: true, detail: 'size_type find(const string& str, size_type pos = 0) const', documentation: 'Finds the first occurrence of str (or std::string::npos).' },
    { name: 'rfind', kind: 'method', insertText: 'rfind(${1:str})', isSnippet: true, detail: 'size_type rfind(const string& str) const', documentation: 'Finds the last occurrence of str.' },
    { name: 'push_back', kind: 'method', insertText: 'push_back(${1:ch})', isSnippet: true, detail: 'void push_back(char ch)', documentation: 'Appends a character.' },
    { name: 'pop_back', kind: 'method', insertText: 'pop_back()', detail: 'void pop_back()', documentation: 'Removes the last character.' },
    { name: 'append', kind: 'method', insertText: 'append(${1:str})', isSnippet: true, detail: 'string& append(const string& str)', documentation: 'Appends characters to the end.' },
    { name: 'c_str', kind: 'method', insertText: 'c_str()', detail: 'const char* c_str() const', documentation: 'Returns null-terminated C string pointer.' },
    { name: 'data', kind: 'method', insertText: 'data()', detail: 'char* data()', documentation: 'Returns pointer to the underlying character array.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Clears the contents.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:pos}, ${2:len})', isSnippet: true, detail: 'string& erase(size_type pos = 0, size_type count = npos)', documentation: 'Removes specified characters.' },
    { name: 'replace', kind: 'method', insertText: 'replace(${1:pos}, ${2:count}, ${3:str})', isSnippet: true, detail: 'string& replace(size_type pos, size_type count, const string& str)', documentation: 'Replaces part of the string.' },
    { name: 'starts_with', kind: 'method', insertText: 'starts_with(${1:prefix})', isSnippet: true, detail: 'bool starts_with(string_view sv) const (C++20)', documentation: 'Checks if string begins with given prefix.' },
    { name: 'ends_with', kind: 'method', insertText: 'ends_with(${1:suffix})', isSnippet: true, detail: 'bool ends_with(string_view sv) const (C++20)', documentation: 'Checks if string ends with given suffix.' },
    { name: 'contains', kind: 'method', insertText: 'contains(${1:str})', isSnippet: true, detail: 'bool contains(string_view sv) const (C++23)', documentation: 'Checks if string contains the given substring.' },
    { name: 'begin', kind: 'method', insertText: 'begin()', detail: 'iterator begin()', documentation: 'Iterator to beginning.' },
    { name: 'end', kind: 'method', insertText: 'end()', detail: 'iterator end()', documentation: 'Iterator to end.' },
  ],
  map: [
    { name: 'insert', kind: 'method', insertText: 'insert({${1:key}, ${2:value}})', isSnippet: true, detail: 'pair<iterator, bool> insert(const value_type& value)', documentation: 'Inserts a key-value pair.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:key}, ${2:value})', isSnippet: true, detail: 'pair<iterator, bool> emplace(Args&&... args)', documentation: 'Constructs element in-place.' },
    { name: 'try_emplace', kind: 'method', insertText: 'try_emplace(${1:key}, ${2:value})', isSnippet: true, detail: 'pair<iterator, bool> try_emplace(const Key& k, Args&&... args)', documentation: 'Inserts if key does not already exist.' },
    { name: 'find', kind: 'method', insertText: 'find(${1:key})', isSnippet: true, detail: 'iterator find(const Key& key)', documentation: 'Finds an element with specific key.' },
    { name: 'count', kind: 'method', insertText: 'count(${1:key})', isSnippet: true, detail: 'size_type count(const Key& key) const', documentation: 'Returns 1 if key exists, 0 otherwise.' },
    { name: 'contains', kind: 'method', insertText: 'contains(${1:key})', isSnippet: true, detail: 'bool contains(const Key& key) const (C++20)', documentation: 'Checks if the container has an element with key.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:key})', isSnippet: true, detail: 'size_type erase(const Key& key)', documentation: 'Removes element with key.' },
    { name: 'at', kind: 'method', insertText: 'at(${1:key})', isSnippet: true, detail: 'T& at(const Key& key)', documentation: 'Bounds-checked mapped value access.' },
    { name: 'lower_bound', kind: 'method', insertText: 'lower_bound(${1:key})', isSnippet: true, detail: 'iterator lower_bound(const Key& key)', documentation: 'Iterator to first element not less than key.' },
    { name: 'upper_bound', kind: 'method', insertText: 'upper_bound(${1:key})', isSnippet: true, detail: 'iterator upper_bound(const Key& key)', documentation: 'Iterator to first element greater than key.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of entries.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks if map is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Removes all entries.' },
    { name: 'begin', kind: 'method', insertText: 'begin()', detail: 'iterator begin()', documentation: 'Iterator to first entry.' },
    { name: 'end', kind: 'method', insertText: 'end()', detail: 'iterator end()', documentation: 'Iterator past last entry.' },
  ],
  unordered_map: [
    { name: 'insert', kind: 'method', insertText: 'insert({${1:key}, ${2:value}})', isSnippet: true, detail: 'pair<iterator, bool> insert(const value_type& value)', documentation: 'Inserts a key-value pair.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:key}, ${2:value})', isSnippet: true, detail: 'pair<iterator, bool> emplace(Args&&... args)', documentation: 'Constructs element in-place.' },
    { name: 'try_emplace', kind: 'method', insertText: 'try_emplace(${1:key}, ${2:value})', isSnippet: true, detail: 'pair<iterator, bool> try_emplace(const Key& k, Args&&... args)', documentation: 'Inserts if key does not exist.' },
    { name: 'find', kind: 'method', insertText: 'find(${1:key})', isSnippet: true, detail: 'iterator find(const Key& key)', documentation: 'Average O(1) lookup by key.' },
    { name: 'count', kind: 'method', insertText: 'count(${1:key})', isSnippet: true, detail: 'size_type count(const Key& key) const', documentation: 'Returns 1 if key exists, 0 otherwise.' },
    { name: 'contains', kind: 'method', insertText: 'contains(${1:key})', isSnippet: true, detail: 'bool contains(const Key& key) const (C++20)', documentation: 'Checks if key exists in hash map.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:key})', isSnippet: true, detail: 'size_type erase(const Key& key)', documentation: 'Removes element with key.' },
    { name: 'at', kind: 'method', insertText: 'at(${1:key})', isSnippet: true, detail: 'T& at(const Key& key)', documentation: 'Bounds-checked mapped value access.' },
    { name: 'reserve', kind: 'method', insertText: 'reserve(${1:count})', isSnippet: true, detail: 'void reserve(size_type count)', documentation: 'Reserves buckets for at least count elements.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of entries.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks if hash map is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Removes all entries.' },
    { name: 'begin', kind: 'method', insertText: 'begin()', detail: 'iterator begin()', documentation: 'Iterator to beginning.' },
    { name: 'end', kind: 'method', insertText: 'end()', detail: 'iterator end()', documentation: 'Iterator to end.' },
  ],
  set: [
    { name: 'insert', kind: 'method', insertText: 'insert(${1:value})', isSnippet: true, detail: 'pair<iterator, bool> insert(const T& value)', documentation: 'Inserts unique element.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'pair<iterator, bool> emplace(Args&&... args)', documentation: 'Constructs element in-place.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:key})', isSnippet: true, detail: 'size_type erase(const Key& key)', documentation: 'Removes element.' },
    { name: 'find', kind: 'method', insertText: 'find(${1:key})', isSnippet: true, detail: 'iterator find(const Key& key)', documentation: 'Finds element in O(log N).' },
    { name: 'count', kind: 'method', insertText: 'count(${1:key})', isSnippet: true, detail: 'size_type count(const Key& key) const', documentation: 'Returns 1 if present, 0 otherwise.' },
    { name: 'contains', kind: 'method', insertText: 'contains(${1:key})', isSnippet: true, detail: 'bool contains(const Key& key) const (C++20)', documentation: 'Checks whether key is in set.' },
    { name: 'lower_bound', kind: 'method', insertText: 'lower_bound(${1:key})', isSnippet: true, detail: 'iterator lower_bound(const Key& key)', documentation: 'First element >= key.' },
    { name: 'upper_bound', kind: 'method', insertText: 'upper_bound(${1:key})', isSnippet: true, detail: 'iterator upper_bound(const Key& key)', documentation: 'First element > key.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether set is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Clears all elements.' },
    { name: 'begin', kind: 'method', insertText: 'begin()', detail: 'iterator begin()', documentation: 'Iterator to smallest element.' },
    { name: 'end', kind: 'method', insertText: 'end()', detail: 'iterator end()', documentation: 'Iterator past largest element.' },
  ],
  unordered_set: [
    { name: 'insert', kind: 'method', insertText: 'insert(${1:value})', isSnippet: true, detail: 'pair<iterator, bool> insert(const T& value)', documentation: 'Inserts unique element in average O(1).' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'pair<iterator, bool> emplace(Args&&... args)', documentation: 'Constructs element in-place.' },
    { name: 'erase', kind: 'method', insertText: 'erase(${1:key})', isSnippet: true, detail: 'size_type erase(const Key& key)', documentation: 'Removes element.' },
    { name: 'find', kind: 'method', insertText: 'find(${1:key})', isSnippet: true, detail: 'iterator find(const Key& key)', documentation: 'Finds element in average O(1).' },
    { name: 'count', kind: 'method', insertText: 'count(${1:key})', isSnippet: true, detail: 'size_type count(const Key& key) const', documentation: 'Returns 1 if present, 0 otherwise.' },
    { name: 'contains', kind: 'method', insertText: 'contains(${1:key})', isSnippet: true, detail: 'bool contains(const Key& key) const (C++20)', documentation: 'Checks whether key is in set.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether set is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Clears all elements.' },
  ],
  queue: [
    { name: 'push', kind: 'method', insertText: 'push(${1:value})', isSnippet: true, detail: 'void push(const T& value)', documentation: 'Inserts element at the back.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'void emplace(Args&&... args)', documentation: 'Constructs element at the back.' },
    { name: 'pop', kind: 'method', insertText: 'pop()', detail: 'void pop()', documentation: 'Removes the front element.' },
    { name: 'front', kind: 'method', insertText: 'front()', detail: 'reference front()', documentation: 'Accesses the next element.' },
    { name: 'back', kind: 'method', insertText: 'back()', detail: 'reference back()', documentation: 'Accesses the last element.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether queue is empty.' },
  ],
  priority_queue: [
    { name: 'push', kind: 'method', insertText: 'push(${1:value})', isSnippet: true, detail: 'void push(const T& value)', documentation: 'Inserts element and restores heap property.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'void emplace(Args&&... args)', documentation: 'Constructs element in-place.' },
    { name: 'pop', kind: 'method', insertText: 'pop()', detail: 'void pop()', documentation: 'Removes the top element.' },
    { name: 'top', kind: 'method', insertText: 'top()', detail: 'const_reference top() const', documentation: 'Accesses the top element.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether priority_queue is empty.' },
  ],
  stack: [
    { name: 'push', kind: 'method', insertText: 'push(${1:value})', isSnippet: true, detail: 'void push(const T& value)', documentation: 'Pushes element onto top of stack.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'void emplace(Args&&... args)', documentation: 'Constructs element on top.' },
    { name: 'pop', kind: 'method', insertText: 'pop()', detail: 'void pop()', documentation: 'Removes the top element.' },
    { name: 'top', kind: 'method', insertText: 'top()', detail: 'reference top()', documentation: 'Accesses the top element.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether stack is empty.' },
  ],
  deque: [
    { name: 'push_back', kind: 'method', insertText: 'push_back(${1:value})', isSnippet: true, detail: 'void push_back(const T& value)', documentation: 'Appends element to end.' },
    { name: 'push_front', kind: 'method', insertText: 'push_front(${1:value})', isSnippet: true, detail: 'void push_front(const T& value)', documentation: 'Prepends element to front.' },
    { name: 'pop_back', kind: 'method', insertText: 'pop_back()', detail: 'void pop_back()', documentation: 'Removes last element.' },
    { name: 'pop_front', kind: 'method', insertText: 'pop_front()', detail: 'void pop_front()', documentation: 'Removes first element.' },
    { name: 'front', kind: 'method', insertText: 'front()', detail: 'reference front()', documentation: 'Accesses first element.' },
    { name: 'back', kind: 'method', insertText: 'back()', detail: 'reference back()', documentation: 'Accesses last element.' },
    { name: 'size', kind: 'method', insertText: 'size()', detail: 'size_type size() const', documentation: 'Returns number of elements.' },
    { name: 'empty', kind: 'method', insertText: 'empty()', detail: 'bool empty() const', documentation: 'Checks whether deque is empty.' },
    { name: 'clear', kind: 'method', insertText: 'clear()', detail: 'void clear()', documentation: 'Removes all elements.' },
  ],
  pair: [
    { name: 'first', kind: 'field', insertText: 'first', detail: 'T1 first', documentation: 'First element of the pair.' },
    { name: 'second', kind: 'field', insertText: 'second', detail: 'T2 second', documentation: 'Second element of the pair.' },
  ],
  unique_ptr: [
    { name: 'get', kind: 'method', insertText: 'get()', detail: 'T* get() const noexcept', documentation: 'Returns raw pointer without releasing ownership.' },
    { name: 'reset', kind: 'method', insertText: 'reset(${1:ptr})', isSnippet: true, detail: 'void reset(pointer ptr = pointer()) noexcept', documentation: 'Replaces the managed object.' },
    { name: 'release', kind: 'method', insertText: 'release()', detail: 'T* release() noexcept', documentation: 'Releases ownership and returns raw pointer.' },
    { name: 'swap', kind: 'method', insertText: 'swap(${1:other})', isSnippet: true, detail: 'void swap(unique_ptr& other) noexcept', documentation: 'Swaps managed pointers.' },
  ],
  shared_ptr: [
    { name: 'get', kind: 'method', insertText: 'get()', detail: 'T* get() const noexcept', documentation: 'Returns stored raw pointer.' },
    { name: 'reset', kind: 'method', insertText: 'reset(${1:ptr})', isSnippet: true, detail: 'void reset(T* ptr = nullptr)', documentation: 'Decrements ref count and optionally takes new pointer.' },
    { name: 'use_count', kind: 'method', insertText: 'use_count()', detail: 'long use_count() const noexcept', documentation: 'Returns reference count.' },
    { name: 'swap', kind: 'method', insertText: 'swap(${1:other})', isSnippet: true, detail: 'void swap(shared_ptr& other) noexcept', documentation: 'Swaps managed pointers.' },
  ],
  optional: [
    { name: 'has_value', kind: 'method', insertText: 'has_value()', detail: 'bool has_value() const noexcept', documentation: 'Checks whether optional contains a value.' },
    { name: 'value', kind: 'method', insertText: 'value()', detail: 'T& value()', documentation: 'Returns contained value or throws std::bad_optional_access.' },
    { name: 'value_or', kind: 'method', insertText: 'value_or(${1:default_val})', isSnippet: true, detail: 'T value_or(U&& default_value) const', documentation: 'Returns value if present, otherwise default_value.' },
    { name: 'reset', kind: 'method', insertText: 'reset()', detail: 'void reset() noexcept', documentation: 'Destroys any contained value.' },
    { name: 'emplace', kind: 'method', insertText: 'emplace(${1:args})', isSnippet: true, detail: 'T& emplace(Args&&... args)', documentation: 'Constructs value in-place.' },
  ],
};
STL_CONTAINER_MEMBERS.string_view = STL_CONTAINER_MEMBERS.string;

const STD_NAMESPACE_ITEMS: Array<{
  label: string;
  kind: CppCompletionKind;
  insertText: string;
  isSnippet?: boolean;
  detail: string;
  documentation: string;
}> = [
  { label: 'cout', kind: 'variable', insertText: 'cout << ${1:expr} << ${2:\'\\n\'};', isSnippet: true, detail: 'std::ostream cout', documentation: 'Standard output stream (<iostream>).' },
  { label: 'cin', kind: 'variable', insertText: 'cin >> ${1:var};', isSnippet: true, detail: 'std::istream cin', documentation: 'Standard input stream (<iostream>).' },
  { label: 'cerr', kind: 'variable', insertText: 'cerr << ${1:msg} << \'\\n\';', isSnippet: true, detail: 'std::ostream cerr', documentation: 'Unbuffered standard error stream (<iostream>).' },
  { label: 'endl', kind: 'variable', insertText: 'endl', detail: 'std::ostream& endl', documentation: 'Inserts newline and flushes stream.' },
  { label: 'vector', kind: 'class', insertText: 'vector<${1:int}>', isSnippet: true, detail: 'template <class T> class std::vector', documentation: 'Dynamic contiguous array (<vector>).' },
  { label: 'string', kind: 'class', insertText: 'string', detail: 'std::basic_string<char>', documentation: 'Standard string class (<string>).' },
  { label: 'string_view', kind: 'class', insertText: 'string_view', detail: 'std::basic_string_view<char>', documentation: 'Non-owning string view (<string_view>).' },
  { label: 'unordered_map', kind: 'class', insertText: 'unordered_map<${1:Key}, ${2:Val}>', isSnippet: true, detail: 'template <class Key, class T> class std::unordered_map', documentation: 'Hash map (<unordered_map>).' },
  { label: 'map', kind: 'class', insertText: 'map<${1:Key}, ${2:Val}>', isSnippet: true, detail: 'template <class Key, class T> class std::map', documentation: 'Ordered map (<map>).' },
  { label: 'unordered_set', kind: 'class', insertText: 'unordered_set<${1:T}>', isSnippet: true, detail: 'template <class T> class std::unordered_set', documentation: 'Hash set (<unordered_set>).' },
  { label: 'set', kind: 'class', insertText: 'set<${1:T}>', isSnippet: true, detail: 'template <class T> class std::set', documentation: 'Ordered set (<set>).' },
  { label: 'queue', kind: 'class', insertText: 'queue<${1:T}>', isSnippet: true, detail: 'template <class T> class std::queue', documentation: 'FIFO queue (<queue>).' },
  { label: 'priority_queue', kind: 'class', insertText: 'priority_queue<${1:int}>', isSnippet: true, detail: 'template <class T> class std::priority_queue', documentation: 'Max-heap priority queue (<queue>).' },
  { label: 'stack', kind: 'class', insertText: 'stack<${1:T}>', isSnippet: true, detail: 'template <class T> class std::stack', documentation: 'LIFO stack (<stack>).' },
  { label: 'deque', kind: 'class', insertText: 'deque<${1:T}>', isSnippet: true, detail: 'template <class T> class std::deque', documentation: 'Double-ended queue (<deque>).' },
  { label: 'pair', kind: 'struct', insertText: 'pair<${1:T1}, ${2:T2}>', isSnippet: true, detail: 'template <class T1, class T2> struct std::pair', documentation: 'Two-element tuple (<utility>).' },
  { label: 'array', kind: 'struct', insertText: 'array<${1:int}, ${2:N}>', isSnippet: true, detail: 'template <class T, size_t N> struct std::array', documentation: 'Fixed-size array (<array>).' },
  { label: 'unique_ptr', kind: 'class', insertText: 'unique_ptr<${1:T}>', isSnippet: true, detail: 'template <class T> class std::unique_ptr', documentation: 'Exclusive-ownership smart pointer (<memory>).' },
  { label: 'shared_ptr', kind: 'class', insertText: 'shared_ptr<${1:T}>', isSnippet: true, detail: 'template <class T> class std::shared_ptr', documentation: 'Reference-counted smart pointer (<memory>).' },
  { label: 'make_unique', kind: 'function', insertText: 'make_unique<${1:T}>(${2:args})', isSnippet: true, detail: 'std::unique_ptr<T> make_unique(args...)', documentation: 'Creates a unique_ptr cleanly (<memory>).' },
  { label: 'make_shared', kind: 'function', insertText: 'make_shared<${1:T}>(${2:args})', isSnippet: true, detail: 'std::shared_ptr<T> make_shared(args...)', documentation: 'Creates a shared_ptr cleanly (<memory>).' },
  { label: 'make_pair', kind: 'function', insertText: 'make_pair(${1:first}, ${2:second})', isSnippet: true, detail: 'std::pair<T1, T2> make_pair(a, b)', documentation: 'Constructs a pair deducing types (<utility>).' },
  { label: 'optional', kind: 'class', insertText: 'optional<${1:T}>', isSnippet: true, detail: 'template <class T> class std::optional', documentation: 'Nullable value wrapper (<optional>).' },
  { label: 'sort', kind: 'function', insertText: 'sort(${1:vec}.begin(), ${1:vec}.end());', isSnippet: true, detail: 'void std::sort(RandomIt first, RandomIt last)', documentation: 'Sorts range in ascending order (<algorithm>).' },
  { label: 'reverse', kind: 'function', insertText: 'reverse(${1:vec}.begin(), ${1:vec}.end());', isSnippet: true, detail: 'void std::reverse(BidirIt first, BidirIt last)', documentation: 'Reverses elements in range (<algorithm>).' },
  { label: 'lower_bound', kind: 'function', insertText: 'lower_bound(${1:vec}.begin(), ${1:vec}.end(), ${2:val})', isSnippet: true, detail: 'ForwardIt std::lower_bound(first, last, value)', documentation: 'Binary search for first element >= value (<algorithm>).' },
  { label: 'upper_bound', kind: 'function', insertText: 'upper_bound(${1:vec}.begin(), ${1:vec}.end(), ${2:val})', isSnippet: true, detail: 'ForwardIt std::upper_bound(first, last, value)', documentation: 'Binary search for first element > value (<algorithm>).' },
  { label: 'binary_search', kind: 'function', insertText: 'binary_search(${1:vec}.begin(), ${1:vec}.end(), ${2:val})', isSnippet: true, detail: 'bool std::binary_search(first, last, value)', documentation: 'Checks if value exists in sorted range (<algorithm>).' },
  { label: 'min', kind: 'function', insertText: 'min(${1:a}, ${2:b})', isSnippet: true, detail: 'const T& std::min(const T& a, const T& b)', documentation: 'Returns the smaller value (<algorithm>).' },
  { label: 'max', kind: 'function', insertText: 'max(${1:a}, ${2:b})', isSnippet: true, detail: 'const T& std::max(const T& a, const T& b)', documentation: 'Returns the larger value (<algorithm>).' },
  { label: 'swap', kind: 'function', insertText: 'swap(${1:a}, ${2:b});', isSnippet: true, detail: 'void std::swap(T& a, T& b)', documentation: 'Exchanges values of a and b (<utility>).' },
  { label: 'accumulate', kind: 'function', insertText: 'accumulate(${1:vec}.begin(), ${1:vec}.end(), ${2:0})', isSnippet: true, detail: 'T std::accumulate(first, last, init)', documentation: 'Computes sum/fold over range (<numeric>).' },
  { label: 'iota', kind: 'function', insertText: 'iota(${1:vec}.begin(), ${1:vec}.end(), ${2:0});', isSnippet: true, detail: 'void std::iota(first, last, value)', documentation: 'Fills range with sequentially increasing values (<numeric>).' },
  { label: 'gcd', kind: 'function', insertText: 'gcd(${1:a}, ${2:b})', isSnippet: true, detail: 'common_type_t<M, N> std::gcd(M a, N b)', documentation: 'Greatest common divisor (<numeric>).' },
  { label: 'lcm', kind: 'function', insertText: 'lcm(${1:a}, ${2:b})', isSnippet: true, detail: 'common_type_t<M, N> std::lcm(M a, N b)', documentation: 'Least common multiple (<numeric>).' },
  { label: 'getline', kind: 'function', insertText: 'getline(std::cin, ${1:line});', isSnippet: true, detail: 'istream& std::getline(istream& is, string& str)', documentation: 'Reads an entire line into string (<string>).' },
  { label: 'to_string', kind: 'function', insertText: 'to_string(${1:val})', isSnippet: true, detail: 'std::string std::to_string(val)', documentation: 'Converts numeric value to std::string (<string>).' },
  { label: 'stoi', kind: 'function', insertText: 'stoi(${1:str})', isSnippet: true, detail: 'int std::stoi(const std::string& str)', documentation: 'Parses string into int (<string>).' },
  { label: 'stoll', kind: 'function', insertText: 'stoll(${1:str})', isSnippet: true, detail: 'long long std::stoll(const std::string& str)', documentation: 'Parses string into 64-bit integer (<string>).' },
  { label: 'move', kind: 'function', insertText: 'move(${1:obj})', isSnippet: true, detail: 'remove_reference_t<T>&& std::move(T&& t)', documentation: 'Casts expression to rvalue reference (<utility>).' },
  { label: 'numeric_limits', kind: 'class', insertText: 'numeric_limits<${1:int}>::max()', isSnippet: true, detail: 'template <class T> class std::numeric_limits', documentation: 'Queries properties of arithmetic types (<limits>).' },
];

interface SmartSnippetDef {
  label: string;
  insertText: string;
  detail: string;
  documentation: string;
  cppOnly?: boolean;
}

const SMART_SNIPPETS: SmartSnippetDef[] = [
  {
    label: 'for',
    insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {\n\t${0}\n}',
    detail: 'Indexed for loop',
    documentation: 'Standard index-based for loop: for (int i = 0; i < n; ++i)',
  },
  {
    label: 'forr',
    insertText: 'for (const auto& ${1:item} : ${2:container}) {\n\t${0}\n}',
    detail: 'Range-based for loop (C++11)',
    documentation: 'Iterates over container elements by const reference.',
    cppOnly: true,
  },
  {
    label: 'while',
    insertText: 'while (${1:condition}) {\n\t${0}\n}',
    detail: 'While loop',
    documentation: 'Standard while loop block.',
  },
  {
    label: 'if',
    insertText: 'if (${1:condition}) {\n\t${0}\n}',
    detail: 'If branch',
    documentation: 'Conditional if statement.',
  },
  {
    label: 'ifelse',
    insertText: 'if (${1:condition}) {\n\t${2}\n} else {\n\t${0}\n}',
    detail: 'If-else branch',
    documentation: 'Conditional if/else block.',
  },
  {
    label: 'switch',
    insertText: 'switch (${1:expr}) {\n\tcase ${2:val}:\n\t\t${3}\n\t\tbreak;\n\tdefault:\n\t\t${0}\n\t\tbreak;\n}',
    detail: 'Switch statement',
    documentation: 'Multi-way branch switch statement.',
  },
  {
    label: 'main',
    insertText: 'int main() {\n\t${0}\n\treturn 0;\n}',
    detail: 'int main() entry point',
    documentation: 'Standard C/C++ program entry point.',
  },
  {
    label: 'class',
    insertText: 'class ${1:ClassName} {\npublic:\n\t${1:ClassName}(${2}) {}\n\t${0}\nprivate:\n\t\n};',
    detail: 'C++ class definition',
    documentation: 'Declares a class with public constructor and private section.',
    cppOnly: true,
  },
  {
    label: 'struct',
    insertText: 'struct ${1:Node} {\n\t${2:int val;}\n\t${0}\n};',
    detail: 'struct definition',
    documentation: 'Declares a struct with member fields.',
  },
  {
    label: 'cout',
    insertText: 'std::cout << ${1:expr} << \'\\n\';',
    detail: 'std::cout print line',
    documentation: 'Prints expression to standard output.',
    cppOnly: true,
  },
  {
    label: 'cin',
    insertText: 'std::cin >> ${1:var};',
    detail: 'std::cin read input',
    documentation: 'Reads whitespace-delimited input.',
    cppOnly: true,
  },
  {
    label: 'printf',
    insertText: 'printf("${1:%d}\\n", ${2:val});',
    detail: 'C formatted output',
    documentation: 'Formatted print via <cstdio>/<stdio.h>.',
  },
  {
    label: 'scanf',
    insertText: 'scanf("${1:%d}", &${2:val});',
    detail: 'C formatted input',
    documentation: 'Formatted input via <cstdio>/<stdio.h>.',
  },
  {
    label: 'fastio',
    insertText: 'std::ios::sync_with_stdio(false);\nstd::cin.tie(nullptr);',
    detail: 'Fast C++ competitive I/O',
    documentation: 'Unties cin from stdio for high-throughput input.',
    cppOnly: true,
  },
  {
    label: 'binsearch',
    insertText: [
      'int ${1:binarySearch}(const std::vector<int>& ${2:arr}, int ${3:target}) {',
      '\tint left = 0;',
      '\tint right = static_cast<int>(${2:arr}.size()) - 1;',
      '\twhile (left <= right) {',
      '\t\tint mid = left + (right - left) / 2;',
      '\t\tif (${2:arr}[mid] == ${3:target}) return mid;',
      '\t\tif (${2:arr}[mid] < ${3:target}) left = mid + 1;',
      '\t\telse right = mid - 1;',
      '\t}',
      '\treturn -1;',
      '}',
    ].join('\n'),
    detail: 'Binary search function template',
    documentation: 'O(log N) iterative binary search over sorted std::vector<int>.',
    cppOnly: true,
  },
  {
    label: 'dfs',
    insertText: [
      'void ${1:dfs}(int ${2:u}, const std::vector<std::vector<int>>& ${3:adj}, std::vector<bool>& ${4:visited}) {',
      '\t${4:visited}[${2:u}] = true;',
      '\tfor (int v : ${3:adj}[${2:u}]) {',
      '\t\tif (!${4:visited}[v]) {',
      '\t\t\t${1:dfs}(v, ${3:adj}, ${4:visited});',
      '\t\t}',
      '\t}',
      '}',
    ].join('\n'),
    detail: 'Depth-First Search (DFS) recursion',
    documentation: 'Graph traversal using adjacency list and visited vector.',
    cppOnly: true,
  },
  {
    label: 'bfs',
    insertText: [
      'void ${1:bfs}(int ${2:start}, const std::vector<std::vector<int>>& ${3:adj}) {',
      '\tstd::vector<bool> visited(${3:adj}.size(), false);',
      '\tstd::queue<int> q;',
      '\tvisited[${2:start}] = true;',
      '\tq.push(${2:start});',
      '\twhile (!q.empty()) {',
      '\t\tint u = q.front();',
      '\t\tq.pop();',
      '\t\tfor (int v : ${3:adj}[u]) {',
      '\t\t\tif (!visited[v]) {',
      '\t\t\t\tvisited[v] = true;',
      '\t\t\t\tq.push(v);',
      '\t\t\t}',
      '\t\t}',
      '\t}',
      '}',
    ].join('\n'),
    detail: 'Breadth-First Search (BFS) queue traversal',
    documentation: 'Level-order graph traversal using std::queue.',
    cppOnly: true,
  },
];

const CPP_KEYWORDS = [
  'auto', 'bool', 'break', 'case', 'catch', 'char', 'class', 'const', 'constexpr',
  'consteval', 'continue', 'default', 'delete', 'do', 'double', 'else', 'enum',
  'explicit', 'extern', 'false', 'float', 'for', 'friend', 'if', 'inline', 'int',
  'long', 'namespace', 'new', 'noexcept', 'nullptr', 'operator', 'override',
  'private', 'protected', 'public', 'return', 'short', 'signed', 'sizeof',
  'static', 'static_cast', 'struct', 'switch', 'template', 'this', 'throw',
  'true', 'try', 'typedef', 'typename', 'unsigned', 'using', 'virtual', 'void',
  'volatile', 'while', 'int64_t', 'uint64_t', 'size_t',
];

const NON_FUNCTION_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'sizeof', 'alignof', 'decltype', 'typedef',
]);

// =============================================================================
// Comment & String Stripping (Line-Preserving)
// =============================================================================

export function stripCommentsAndStrings(code: string): string {
  const out: string[] = [];
  let i = 0;
  const len = code.length;
  let state: 'normal' | 'line_comment' | 'block_comment' | 'string' | 'char' | 'raw_string' = 'normal';
  let rawDelim = '';

  while (i < len) {
    const ch = code[i];
    const next = i + 1 < len ? code[i + 1] : '';

    if (state === 'line_comment') {
      if (ch === '\n') {
        out.push('\n');
        state = 'normal';
      } else {
        out.push(' ');
      }
      i += 1;
      continue;
    }

    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        out.push('  ');
        i += 2;
        state = 'normal';
      } else {
        out.push(ch === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    if (state === 'string') {
      if (ch === '\\' && i + 1 < len) {
        out.push(' ', code[i + 1] === '\n' ? '\n' : ' ');
        i += 2;
        continue;
      }
      if (ch === '"') {
        out.push('"');
        state = 'normal';
      } else {
        out.push(ch === '\n' ? '\n' : ' ');
      }
      i += 1;
      continue;
    }

    if (state === 'char') {
      if (ch === '\\' && i + 1 < len) {
        out.push('  ');
        i += 2;
        continue;
      }
      if (ch === '\'') {
        out.push('\'');
        state = 'normal';
      } else {
        out.push(ch === '\n' ? '\n' : ' ');
      }
      i += 1;
      continue;
    }

    if (state === 'raw_string') {
      const closing = `)${rawDelim}"`;
      if (code.startsWith(closing, i)) {
        out.push(' '.repeat(closing.length - 1), '"');
        i += closing.length;
        state = 'normal';
      } else {
        out.push(ch === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    // Normal state
    if (ch === '/' && next === '/') {
      out.push('  ');
      i += 2;
      state = 'line_comment';
      continue;
    }
    if (ch === '/' && next === '*') {
      out.push('  ');
      i += 2;
      state = 'block_comment';
      continue;
    }
    if (ch === 'R' && next === '"') {
      const parenIdx = code.indexOf('(', i + 2);
      if (parenIdx !== -1 && parenIdx - (i + 2) <= 16) {
        rawDelim = code.slice(i + 2, parenIdx);
        out.push('"', ' '.repeat(parenIdx - i - 1));
        i = parenIdx + 1;
        state = 'raw_string';
        continue;
      }
    }
    if (ch === '"') {
      out.push('"');
      state = 'string';
      i += 1;
      continue;
    }
    if (ch === '\'') {
      out.push('\'');
      state = 'char';
      i += 1;
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

// =============================================================================
// C/C++ Source Parser
// =============================================================================

function normalizeTypeString(raw: string): {
  fullType: string;
  baseType: string;
  templateArg?: string;
  isPointer: boolean;
} {
  const cleaned = raw
    .replace(/\b(const|volatile|mutable|static|inline|extern|constexpr)\b/g, '')
    .replace(/[&]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const isPointer = /\*\s*$/.test(cleaned);
  const withoutPtr = cleaned.replace(/\*+/g, '').trim();

  // Extract outer template arg, e.g. std::unique_ptr<Node> -> baseType: unique_ptr, templateArg: Node
  const tplMatch = withoutPtr.match(/^(?:[A-Za-z_]\w*::)*([A-Za-z_]\w*)\s*<(.+)>$/);
  if (tplMatch) {
    return {
      fullType: cleaned,
      baseType: tplMatch[1],
      templateArg: tplMatch[2].trim(),
      isPointer,
    };
  }

  const nsStripped = withoutPtr.replace(/^(?:[A-Za-z_]\w*::)+/, '');
  return {
    fullType: cleaned,
    baseType: nsStripped,
    isPointer,
  };
}

function findMatchingBrace(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function parseClassOrStructBody(body: string, baseLine: number): ParsedMember[] {
  const members: ParsedMember[] = [];
  const seen = new Set<string>();
  let depth = 0;
  let stmtStart = 0;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '{') {
      if (depth === 0) {
        // Method header sits between stmtStart and i
        const header = body.slice(stmtStart, i).trim().replace(/^(?:public|private|protected)\s*:\s*/g, '');
        const fnMatch = header.match(/^(?:template\s*<[^>]*>\s*)?(?:[\w:<>*&\s]+?)\s+([A-Za-z_~]\w*)\s*\(([^)]*)\)(?:\s*(?:const|override|final|noexcept))*\s*(?::[\s\S]*)?$/);
        if (fnMatch) {
          const name = fnMatch[1];
          const params = fnMatch[2].replace(/\s+/g, ' ').trim();
          const returnPart = header.slice(0, header.lastIndexOf(name)).trim() || 'void';
          if (!NON_FUNCTION_KEYWORDS.has(name) && !seen.has(`m:${name}`)) {
            seen.add(`m:${name}`);
            members.push({
              name,
              kind: 'method',
              typeOrReturn: returnPart,
              signature: `${returnPart} ${name}(${params})`,
              line: baseLine + lineNumberAt(body, stmtStart) - 1,
            });
          }
        }
      }
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) depth -= 1;
      if (depth === 0) {
        stmtStart = i + 1;
      }
    } else if (ch === ';' && depth === 0) {
      const rawStmt = body
        .slice(stmtStart, i)
        .replace(/\b(?:public|private|protected)\s*:/g, '')
        .trim();
      const stmtLine = baseLine + lineNumberAt(body, stmtStart) - 1;
      stmtStart = i + 1;
      if (!rawStmt || rawStmt.startsWith('using ') || rawStmt.startsWith('typedef ') || rawStmt.startsWith('friend ')) {
        continue;
      }

      // Check method prototype
      const protoMatch = rawStmt.match(/^(?:virtual\s+|static\s+|inline\s+)?([\w:<>*&\s]+?)\s+([A-Za-z_~]\w*)\s*\(([^)]*)\)(?:\s*(?:const|override|final|noexcept|=\s*0|=\s*default|=\s*delete))*$/);
      if (protoMatch) {
        const returnType = protoMatch[1].replace(/\s+/g, ' ').trim();
        const name = protoMatch[2];
        const params = protoMatch[3].replace(/\s+/g, ' ').trim();
        if (!NON_FUNCTION_KEYWORDS.has(name) && !seen.has(`m:${name}`)) {
          seen.add(`m:${name}`);
          members.push({
            name,
            kind: 'method',
            typeOrReturn: returnType,
            signature: `${returnType} ${name}(${params})`,
            line: stmtLine,
          });
        }
        continue;
      }

      // Field declaration (possibly with default initializer `= ...` or `{...}`)
      const withoutInit = rawStmt.replace(/\s*=[\s\S]*$/, '').trim();
      const fieldMatch = withoutInit.match(/^([A-Za-z_][\w:<>,\s*&]+?)\s+([A-Za-z_]\w*(?:\s*,\s*\*?[A-Za-z_]\w*)*)(?:\[[^\]]*\])?$/);
      if (fieldMatch) {
        const rawType = fieldMatch[1].replace(/\s+/g, ' ').trim();
        const names = fieldMatch[2].split(',').map((n) => n.replace(/^\*+/, '').trim()).filter(Boolean);
        for (const name of names) {
          if (!seen.has(`f:${name}`)) {
            seen.add(`f:${name}`);
            members.push({
              name,
              kind: 'field',
              typeOrReturn: rawType,
              line: stmtLine,
            });
          }
        }
      }
    }
  }

  return members;
}

function extractParamsAsVariables(
  params: string,
  line: number,
  fileName: string,
  out: ParsedVariable[]
): void {
  if (!params.trim() || params.trim() === 'void') return;

  // Split params carefully respecting <...>
  const parts: string[] = [];
  let angleDepth = 0;
  let start = 0;
  for (let i = 0; i < params.length; i += 1) {
    const ch = params[i];
    if (ch === '<') angleDepth += 1;
    else if (ch === '>' && angleDepth > 0) angleDepth -= 1;
    else if (ch === ',' && angleDepth === 0) {
      parts.push(params.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(params.slice(start));

  for (const part of parts) {
    const clean = part.replace(/=.*$/, '').trim();
    const match = clean.match(/^([\s\S]+?[\s*&>])\s*([A-Za-z_]\w*)(?:\[[^\]]*\])?$/);
    if (!match) continue;
    const rawType = match[1].trim();
    const name = match[2];
    const norm = normalizeTypeString(rawType);
    out.push({
      name,
      type: norm.fullType,
      baseType: norm.baseType,
      templateArg: norm.templateArg,
      isPointer: norm.isPointer,
      isLocal: true,
      line,
      fileName,
    });
  }
}

export function parseCppSource(
  code: string,
  fileName = 'main.cpp',
  cursorLine?: number
): ParsedCppContext {
  const includes: ParsedInclude[] = [];
  const structs: ParsedStructOrClass[] = [];
  const functions: ParsedFunction[] = [];
  const variables: ParsedVariable[] = [];
  const namespaces: string[] = [];
  const typeAliases: ParsedTypeAlias[] = [];

  // 1. Parse #include directives from raw source (before string stripping)
  const rawLines = code.split(/\r?\n/);
  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const lineText = rawLines[idx];
    const incMatch = lineText.match(/^\s*#\s*include\s*(?:<([^>]+)>|"([^"]+)")/);
    if (incMatch) {
      includes.push({
        header: (incMatch[1] ?? incMatch[2]).trim(),
        isSystem: Boolean(incMatch[1]),
        line: idx + 1,
      });
    }
  }

  const stripped = stripCommentsAndStrings(code);

  // 2. Parse namespaces
  const nsRegex = /\bnamespace\s+([A-Za-z_]\w*)\s*\{/g;
  let nsMatch: RegExpExecArray | null;
  while ((nsMatch = nsRegex.exec(stripped)) !== null) {
    if (!namespaces.includes(nsMatch[1])) {
      namespaces.push(nsMatch[1]);
    }
  }

  // 3. Parse type aliases (using X = Y; and typedef Y X;)
  const usingAliasRegex = /\busing\s+([A-Za-z_]\w*)\s*=\s*([^;]+);/g;
  let aliasMatch: RegExpExecArray | null;
  while ((aliasMatch = usingAliasRegex.exec(stripped)) !== null) {
    typeAliases.push({
      name: aliasMatch[1],
      target: aliasMatch[2].replace(/\s+/g, ' ').trim(),
      line: lineNumberAt(stripped, aliasMatch.index),
      fileName,
    });
  }

  const typedefRegex = /\btypedef\s+([^;{]+?)\s+([A-Za-z_]\w*)\s*;/g;
  while ((aliasMatch = typedefRegex.exec(stripped)) !== null) {
    typeAliases.push({
      name: aliasMatch[2],
      target: aliasMatch[1].replace(/\s+/g, ' ').trim(),
      line: lineNumberAt(stripped, aliasMatch.index),
      fileName,
    });
  }

  // 4. Parse struct / class / enum definitions
  const structHeaderRegex = /\b(struct|class|enum(?:\s+class)?)\s+([A-Za-z_]\w*)(?:\s*:\s*[^{;]+)?\s*\{/g;
  const structBodyRanges: Array<{ start: number; end: number }> = [];
  let stMatch: RegExpExecArray | null;
  while ((stMatch = structHeaderRegex.exec(stripped)) !== null) {
    const rawKind = stMatch[1];
    const name = stMatch[2];
    const openBraceIdx = stMatch.index + stMatch[0].length - 1;
    const closeBraceIdx = findMatchingBrace(stripped, openBraceIdx);
    if (closeBraceIdx === -1) continue;

    structBodyRanges.push({ start: openBraceIdx, end: closeBraceIdx });
    const startLine = lineNumberAt(stripped, stMatch.index);
    const body = stripped.slice(openBraceIdx + 1, closeBraceIdx);

    if (rawKind.startsWith('enum')) {
      const enumValues = body
        .split(',')
        .map((part) => part.replace(/=.*$/, '').trim())
        .filter((val) => /^[A-Za-z_]\w*$/.test(val));
      structs.push({
        name,
        kind: 'enum',
        members: [],
        enumValues,
        fileName,
        line: startLine,
      });
    } else {
      const members = parseClassOrStructBody(body, lineNumberAt(stripped, openBraceIdx + 1));
      structs.push({
        name,
        kind: rawKind === 'class' ? 'class' : 'struct',
        members,
        fileName,
        line: startLine,
      });
    }
  }

  const isInsideStruct = (idx: number) =>
    structBodyRanges.some((r) => idx > r.start && idx < r.end);

  // 5. Parse top-level / namespace functions and track active function body around cursorLine
  const funcRegex = /(?:^|[;\n}])\s*((?:[\w:*&<>]+\s+)+?)([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:const\s*)?(?:noexcept\s*)?(\{|;)/gm;
  let fnMatch: RegExpExecArray | null;
  while ((fnMatch = funcRegex.exec(stripped)) !== null) {
    const matchStart = fnMatch.index;
    if (isInsideStruct(matchStart)) continue;

    const rawReturn = fnMatch[1].replace(/\s+/g, ' ').trim();
    const fnName = fnMatch[2];
    const params = fnMatch[3].replace(/\s+/g, ' ').trim();
    const tail = fnMatch[4];

    if (NON_FUNCTION_KEYWORDS.has(fnName)) continue;
    if (/^(return|delete|throw|new)\b/.test(rawReturn)) continue;

    const startLine = lineNumberAt(stripped, matchStart + fnMatch[0].indexOf(fnName));
    functions.push({
      name: fnName,
      returnType: rawReturn,
      params,
      signature: `${rawReturn} ${fnName}(${params})`,
      fileName,
      line: startLine,
    });

    if (tail === '{') {
      const braceIdx = matchStart + fnMatch[0].length - 1;
      const closeIdx = findMatchingBrace(stripped, braceIdx);
      const endLine = closeIdx !== -1 ? lineNumberAt(stripped, closeIdx) : rawLines.length;
      const cursorInFn = cursorLine === undefined || (cursorLine >= startLine && cursorLine <= endLine);
      if (cursorInFn) {
        extractParamsAsVariables(params, startLine, fileName, variables);
      }
    }
  }

  // 6. Parse variable declarations (with brace-depth tracking for local vs global scope)
  const varLines = stripped.split(/\r?\n/);
  let braceDepth = 0;
  const seenVarKeys = new Set<string>(variables.map((v) => `${v.name}@${v.line}`));

  const addVar = (rawType: string, varName: string, lineNum: number, local: boolean) => {
    if (!varName || NON_FUNCTION_KEYWORDS.has(varName)) return;
    if (/^(return|typedef|using|struct|class|enum|namespace|public|private|protected|else|case|delete|throw)$/.test(rawType)) {
      return;
    }
    const key = `${varName}@${lineNum}`;
    if (seenVarKeys.has(key)) return;
    seenVarKeys.add(key);
    const norm = normalizeTypeString(rawType);
    if (!norm.baseType) return;
    variables.push({
      name: varName,
      type: norm.fullType,
      baseType: norm.baseType,
      templateArg: norm.templateArg,
      isPointer: norm.isPointer,
      isLocal: local,
      line: lineNum,
      fileName,
    });
  };

  for (let i = 0; i < varLines.length; i += 1) {
    const lineNum = i + 1;
    const lineText = varLines[i];
    const trimmed = lineText.trim();

    if (trimmed && !trimmed.startsWith('#')) {
      // Infer `auto x = std::make_unique<Node>(...)` / `auto x = std::make_shared<Node>(...)`
      const autoMakeMatch = trimmed.match(/^\bauto\b\s*[*&]?\s*([A-Za-z_]\w*)\s*=\s*(?:std::)?(make_unique|make_shared)\s*<([^>]+)>/);
      if (autoMakeMatch) {
        const ptrType = autoMakeMatch[2] === 'make_unique' ? 'unique_ptr' : 'shared_ptr';
        addVar(`std::${ptrType}<${autoMakeMatch[3].trim()}>`, autoMakeMatch[1], lineNum, braceDepth > 0);
      } else {
        // Range-based for loop: for (const auto& item : container) or for (Node* curr : nodes)
        const rangeForMatch = trimmed.match(/^for\s*\(\s*(?:const\s+)?([A-Za-z_][\w:<>,\s*&]*?)\s+([A-Za-z_]\w*)\s*:\s*([^)]+)\)/);
        if (rangeForMatch) {
          addVar(rangeForMatch[1], rangeForMatch[2], lineNum, true);
        } else {
          // Standard declaration: Type var1 = ..., var2; or for (int i = 0; ...)
          const forInitMatch = trimmed.match(/^for\s*\(\s*([A-Za-z_][\w:<>,\s*&]*?)\s+([A-Za-z_]\w*)\s*=/);
          if (forInitMatch) {
            addVar(forInitMatch[1], forInitMatch[2], lineNum, true);
          } else if (!/\b(typedef|using|return|struct|class|enum|namespace)\b/.test(trimmed)) {
            // Avoid matching function calls or declarations ending in (...) {
            const declCandidate = trimmed
              .replace(/;.*$/, '')
              .replace(/\s*=\s*.*$/, '')
              .replace(/\{[^}]*\}\s*$/, '')
              .trim();

            // Skip function prototypes/definitions like `int foo(int a)` while allowing `std::vector<int> v(10, 0)`
            const looksLikeFuncProto = /^[A-Za-z_][\w:<>,\s*&]*?\s+[A-Za-z_]\w*\s*\([^)]*\)\s*$/.test(declCandidate)
              && !trimmed.includes('=')
              && /\b(?:void|int|double|float|bool|char|long|short|auto|string|vector)\b/.test(declCandidate)
              && /,\s*(?:const\s+)?(?:int|double|float|bool|char|std::)/.test(declCandidate);

            if (!looksLikeFuncProto) {
              const declMatch = declCandidate.match(
                /^((?:const\s+|volatile\s+|static\s+|unsigned\s+|signed\s+|long\s+|short\s+)*(?:[A-Za-z_]\w*::)*[A-Za-z_]\w*(?:\s*<[^>]+>)?(?:\s*[*&]+)?)\s+([A-Za-z_]\w*(?:\s*\([^)]*\))?(?:\s*,\s*\*?[A-Za-z_]\w*)*)$/
              );
              if (declMatch) {
                const rawType = declMatch[1].trim();
                const rhsList = declMatch[2];
                // Ensure rawType isn't an expression keyword
                if (!/^(return|if|else|while|for|switch|case|break|continue|throw|delete|cout|cin)$/.test(rawType)) {
                  const items = rhsList.split(',');
                  for (const item of items) {
                    const nameMatch = item.trim().match(/^(\*?)\s*([A-Za-z_]\w*)/);
                    if (nameMatch) {
                      const effectiveType = nameMatch[1] ? `${rawType}*` : rawType;
                      addVar(effectiveType, nameMatch[2], lineNum, braceDepth > 0);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    for (const ch of lineText) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    }
  }

  // Deduplicate symbols
  const symbolSet = new Set<string>();
  for (const s of structs) {
    symbolSet.add(s.name);
    for (const ev of s.enumValues ?? []) symbolSet.add(ev);
  }
  for (const fn of functions) symbolSet.add(fn.name);
  for (const v of variables) symbolSet.add(v.name);
  for (const t of typeAliases) symbolSet.add(t.name);

  return {
    includes,
    structs,
    functions,
    variables,
    namespaces,
    typeAliases,
    allSymbolNames: Array.from(symbolSet),
  };
}

export function isCppOrCHeaderOrSource(fileName: string, language?: string): boolean {
  if (language === 'cpp' || language === 'c') return true;
  return /\.(cpp|cc|cxx|hpp|hh|hxx|h|c)$/i.test(fileName);
}

export function parseWorkspaceCppContext(
  activeCode: string,
  activeFileName: string,
  workspaceFiles: Array<Pick<WorkspaceFile, 'name' | 'path' | 'content' | 'language'>>,
  cursorLine?: number
): ParsedCppContext {
  const activeCtx = parseCppSource(activeCode, activeFileName, cursorLine);
  const includes = [...activeCtx.includes];
  const structs = [...activeCtx.structs];
  const functions = [...activeCtx.functions];
  const variables = [...activeCtx.variables];
  const namespaces = new Set(activeCtx.namespaces);
  const typeAliases = [...activeCtx.typeAliases];
  const symbolSet = new Set(activeCtx.allSymbolNames);

  const seenStructs = new Set(structs.map((s) => `${s.kind}:${s.name}`));
  const seenFuncs = new Set(functions.map((f) => `${f.name}:${f.params}`));
  const seenAliases = new Set(typeAliases.map((a) => a.name));

  for (const wf of workspaceFiles) {
    if (wf.name === activeFileName || wf.path === activeFileName) continue;
    if (!isCppOrCHeaderOrSource(wf.name, wf.language)) continue;

    const otherCtx = parseCppSource(wf.content, wf.name);
    for (const ns of otherCtx.namespaces) namespaces.add(ns);
    for (const st of otherCtx.structs) {
      const key = `${st.kind}:${st.name}`;
      if (!seenStructs.has(key)) {
        seenStructs.add(key);
        structs.push(st);
        symbolSet.add(st.name);
        for (const ev of st.enumValues ?? []) symbolSet.add(ev);
      }
    }
    for (const fn of otherCtx.functions) {
      const key = `${fn.name}:${fn.params}`;
      if (!seenFuncs.has(key)) {
        seenFuncs.add(key);
        functions.push(fn);
        symbolSet.add(fn.name);
      }
    }
    for (const v of otherCtx.variables) {
      if (!v.isLocal) {
        variables.push(v);
        symbolSet.add(v.name);
      }
    }
    for (const al of otherCtx.typeAliases) {
      if (!seenAliases.has(al.name)) {
        seenAliases.add(al.name);
        typeAliases.push(al);
        symbolSet.add(al.name);
      }
    }
  }

  return {
    includes,
    structs,
    functions,
    variables,
    namespaces: Array.from(namespaces),
    typeAliases,
    allSymbolNames: Array.from(symbolSet),
  };
}

// =============================================================================
// Diagnostic Context Hints
// =============================================================================

export interface DiagnosticHintContext {
  missingHeaders: string[];
  undeclaredIdentifiers: string[];
  nearDiagnosticLine: boolean;
}

export function extractDiagnosticHints(
  diagnostics: CompilerDiagnostic[] | undefined,
  cursorLine: number
): DiagnosticHintContext {
  const missingHeaders = new Set<string>();
  const undeclaredIdentifiers = new Set<string>();
  let nearDiagnosticLine = false;

  if (!diagnostics || diagnostics.length === 0) {
    return { missingHeaders: [], undeclaredIdentifiers: [], nearDiagnosticLine: false };
  }

  for (const d of diagnostics) {
    if (Math.abs(d.line - cursorLine) <= 2) {
      nearDiagnosticLine = true;
    }
    const msg = d.message || '';

    const includeHint = msg.match(/#include\s*<([^>]+)>/);
    if (includeHint) {
      missingHeaders.add(includeHint[1]);
    }
    if (/vector.*not a member of 'std'|'vector' was not declared/i.test(msg)) missingHeaders.add('vector');
    if (/string.*not a member of 'std'|'string' was not declared/i.test(msg)) missingHeaders.add('string');
    if (/(cout|cin|cerr|endl).*not a member of 'std'/i.test(msg)) missingHeaders.add('iostream');
    if (/(sort|lower_bound|upper_bound|min|max).*not a member of 'std'/i.test(msg)) missingHeaders.add('algorithm');
    if (/unordered_map.*not a member of 'std'/i.test(msg)) missingHeaders.add('unordered_map');
    if (/\bmap\b.*not a member of 'std'/i.test(msg)) missingHeaders.add('map');
    if (/\bset\b.*not a member of 'std'/i.test(msg)) missingHeaders.add('set');
    if (/(unique_ptr|shared_ptr|make_unique|make_shared).*not a member of 'std'/i.test(msg)) missingHeaders.add('memory');

    const undecl = msg.match(/'([A-Za-z_]\w*)' was not declared in this scope/);
    if (undecl) {
      undeclaredIdentifiers.add(undecl[1]);
    }
  }

  return {
    missingHeaders: Array.from(missingHeaders),
    undeclaredIdentifiers: Array.from(undeclaredIdentifiers),
    nearDiagnosticLine,
  };
}

// =============================================================================
// Smart Completion Resolution Engine (Pure & Unit-Testable)
// =============================================================================

export interface ResolveCppCompletionsParams {
  code: string;
  fileName: string;
  lineNumber: number;
  column: number;
  language: 'cpp' | 'c';
  workspaceFiles?: Array<Pick<WorkspaceFile, 'name' | 'path' | 'content' | 'language'>>;
  diagnostics?: CompilerDiagnostic[];
}

function resolveVariableType(
  expr: string,
  ctx: ParsedCppContext,
  cursorLine: number
): ParsedVariable | null {
  const cleanExpr = expr.trim().replace(/\([^)]*\)$/, '').replace(/\[[^\]]*\]$/, '');
  const matches = ctx.variables
    .filter((v) => v.name === cleanExpr && v.line <= cursorLine)
    .sort((a, b) => b.line - a.line);

  if (matches.length > 0) return matches[0];
  const anyMatch = ctx.variables.find((v) => v.name === cleanExpr);
  return anyMatch ?? null;
}

function resolveTypeMembers(
  typeName: string,
  templateArg: string | undefined,
  accessOperator: '.' | '->',
  ctx: ParsedCppContext
): CppCompletionCandidate[] {
  const candidates: CppCompletionCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (c: CppCompletionCandidate) => {
    if (seen.has(c.label)) return;
    seen.add(c.label);
    candidates.push(c);
  };

  // Smart pointer dereference (`ptr->member` on std::unique_ptr<Node> / std::shared_ptr<Node>)
  if (accessOperator === '->' && (typeName === 'unique_ptr' || typeName === 'shared_ptr') && templateArg) {
    const inner = normalizeTypeString(templateArg);
    const innerStruct = ctx.structs.find((s) => s.name === inner.baseType);
    if (innerStruct) {
      innerStruct.members.forEach((m, idx) => {
        addCandidate({
          label: m.name,
          kind: m.kind === 'method' ? 'method' : 'field',
          insertText: m.kind === 'method' ? `${m.name}($1)` : m.name,
          isSnippet: m.kind === 'method',
          detail: m.signature ?? `${m.typeOrReturn} ${m.name}`,
          documentation: `Member of ${innerStruct.name} (${innerStruct.fileName}:${m.line})`,
          sortText: `0_${String(idx).padStart(3, '0')}_${m.name}`,
        });
      });
    }
  }

  // STL container members (only on '.' for value containers, or '->' for iterator/smart_ptr)
  const stlMembers = STL_CONTAINER_MEMBERS[typeName];
  if (stlMembers && (accessOperator === '.' || typeName === 'unique_ptr' || typeName === 'shared_ptr')) {
    stlMembers.forEach((m, idx) => {
      addCandidate({
        label: m.name,
        kind: m.kind,
        insertText: m.insertText,
        isSnippet: m.isSnippet,
        detail: m.detail,
        documentation: m.documentation,
        sortText: `0_${String(idx).padStart(3, '0')}_${m.name}`,
      });
    });
    return candidates;
  }

  // Resolve type aliases (e.g. `using Vec = std::vector<int>;`)
  const alias = ctx.typeAliases.find((a) => a.name === typeName);
  if (alias) {
    const targetNorm = normalizeTypeString(alias.target);
    return resolveTypeMembers(targetNorm.baseType, targetNorm.templateArg, accessOperator, ctx);
  }

  // User-defined struct / class members
  const userStruct = ctx.structs.find((s) => s.name === typeName);
  if (userStruct) {
    userStruct.members.forEach((m, idx) => {
      addCandidate({
        label: m.name,
        kind: m.kind === 'method' ? 'method' : 'field',
        insertText: m.kind === 'method' ? `${m.name}($1)` : m.name,
        isSnippet: m.kind === 'method',
        detail: m.signature ?? `${m.typeOrReturn} ${m.name}`,
        documentation: `Member of ${userStruct.kind} ${userStruct.name} (${userStruct.fileName}:${m.line})`,
        sortText: `0_${String(idx).padStart(3, '0')}_${m.name}`,
      });
    });
  }

  return candidates;
}

export function resolveCppCompletions(
  params: ResolveCppCompletionsParams
): CppCompletionCandidate[] {
  const { code, fileName, lineNumber, column, language, workspaceFiles = [], diagnostics } = params;
  const lines = code.split(/\r?\n/);
  const currentLine = lines[lineNumber - 1] ?? '';
  const linePrefix = currentLine.slice(0, Math.max(0, column - 1));
  const lineSuffix = currentLine.slice(Math.max(0, column - 1));

  const ctx = parseWorkspaceCppContext(code, fileName, workspaceFiles, lineNumber);
  const diagHints = extractDiagnosticHints(diagnostics, lineNumber);

  // 1. `#include <...>` or `#include "..."` header autocomplete
  const systemIncludeMatch = linePrefix.match(/^\s*#\s*include\s*<([A-Za-z0-9_./+-]*)$/);
  if (systemIncludeMatch) {
    const typed = systemIncludeMatch[1];
    const headers = language === 'c' ? C_STANDARD_HEADERS : [...CPP_STANDARD_HEADERS, ...C_STANDARD_HEADERS];
    return headers.map((h, idx) => {
      const isDiagRecommended = diagHints.missingHeaders.includes(h.header);
      return {
        label: h.header,
        kind: 'file',
        insertText: `${h.header}>`,
        detail: isDiagRecommended ? `Recommended fix — ${h.summary}` : h.summary,
        documentation: `Include <${h.header}>`,
        sortText: `${isDiagRecommended ? '0' : '1'}_${String(idx).padStart(3, '0')}_${h.header}`,
        filterText: h.header,
        replacePrefixLength: typed.length,
        ...(lineSuffix.startsWith('>') ? { replaceSuffixLength: 1 } : {}),
      };
    });
  }

  const localIncludeMatch = linePrefix.match(/^\s*#\s*include\s*"([A-Za-z0-9_./+-]*)$/);
  if (localIncludeMatch) {
    const typed = localIncludeMatch[1];
    const localHeaders = workspaceFiles
      .filter((f) => f.name !== fileName && /\.(h|hpp|hh|hxx)$/i.test(f.name))
      .map((f, idx) => ({
        label: f.name,
        kind: 'file' as const,
        insertText: `${f.name}"`,
        detail: `Workspace header (${f.path || f.name})`,
        documentation: `Include local header "${f.name}"`,
        sortText: `0_${String(idx).padStart(3, '0')}_${f.name}`,
        filterText: f.name,
        replacePrefixLength: typed.length,
        ...(lineSuffix.startsWith('"') ? { replaceSuffixLength: 1 } : {}),
      }));
    return localHeaders;
  }

  // 2. Member access completions (`obj.` or `ptr->`)
  const memberMatch = linePrefix.match(/([A-Za-z_]\w*(?:\[[^\]]*\])?)\s*(->|\.)\s*([A-Za-z_]\w*)?$/);
  if (memberMatch) {
    const rawTarget = memberMatch[1];
    const op = memberMatch[2] as '.' | '->';
    const variable = resolveVariableType(rawTarget, ctx, lineNumber);
    if (variable) {
      const members = resolveTypeMembers(variable.baseType, variable.templateArg, op, ctx);
      if (members.length > 0) {
        return members;
      }
    }
    // Fallback: if `this->` inside a struct/class, resolve enclosing struct members
    if (rawTarget === 'this' && op === '->') {
      const enclosing = ctx.structs
        .filter((s) => s.fileName === fileName && s.line <= lineNumber)
        .sort((a, b) => b.line - a.line)[0];
      if (enclosing) {
        return resolveTypeMembers(enclosing.name, undefined, '->', ctx);
      }
    }
    return [];
  }

  // 3. Scope resolution (`std::` or `UserNamespace::` or `EnumName::`)
  const scopeMatch = linePrefix.match(/([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)?$/);
  if (scopeMatch) {
    const scopeName = scopeMatch[1];
    if (scopeName === 'std' && language === 'cpp') {
      return STD_NAMESPACE_ITEMS.map((item, idx) => ({
        label: item.label,
        kind: item.kind,
        insertText: item.insertText,
        isSnippet: item.isSnippet,
        detail: item.detail,
        documentation: item.documentation,
        sortText: `0_${String(idx).padStart(3, '0')}_${item.label}`,
      }));
    }

    const enumMatch = ctx.structs.find((s) => s.kind === 'enum' && s.name === scopeName);
    if (enumMatch && enumMatch.enumValues) {
      return enumMatch.enumValues.map((val, idx) => ({
        label: val,
        kind: 'enumMember',
        insertText: val,
        detail: `enum ${enumMatch.name}::${val}`,
        documentation: `Enumerator from ${enumMatch.fileName}:${enumMatch.line}`,
        sortText: `0_${String(idx).padStart(3, '0')}_${val}`,
      }));
    }

    const scopedSymbols: CppCompletionCandidate[] = [];
    for (const st of ctx.structs.filter((s) => s.namespaceName === scopeName)) {
      scopedSymbols.push({
        label: st.name,
        kind: st.kind,
        insertText: st.name,
        detail: `${st.kind} ${scopeName}::${st.name}`,
        sortText: `0_${st.name}`,
      });
    }
    for (const fn of ctx.functions.filter((f) => f.namespaceName === scopeName)) {
      scopedSymbols.push({
        label: fn.name,
        kind: 'function',
        insertText: `${fn.name}($1)`,
        isSnippet: true,
        detail: fn.signature,
        sortText: `1_${fn.name}`,
      });
    }
    return scopedSymbols;
  }

  // 4. General identifier + snippet + symbol completion with context-aware ranking
  const results: CppCompletionCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: CppCompletionCandidate) => {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  // 4a. Diagnostic-driven missing #include quick suggestions if near top or diagnostic
  const hashIncludePrefix = linePrefix.match(/#[ \t]*[A-Za-z_]*$/);
  for (const hdr of diagHints.missingHeaders) {
    if (!ctx.includes.some((inc) => inc.header === hdr)) {
      pushUnique({
        label: `#include <${hdr}>`,
        kind: 'snippet',
        insertText: `#include <${hdr}>`,
        detail: `Diagnostic fix: include <${hdr}>`,
        documentation: `Adds missing standard header <${hdr}> flagged by compiler diagnostics.`,
        sortText: `00_diag_${hdr}`,
        ...(hashIncludePrefix ? { replacePrefixLength: hashIncludePrefix[0].length } : {}),
      });
    }
  }

  // 4b. Local variables (highest priority, closer lines ranked higher)
  const localVars = ctx.variables
    .filter((v) => v.isLocal && v.fileName === fileName && v.line <= lineNumber)
    .sort((a, b) => b.line - a.line);

  for (const v of localVars) {
    const distance = Math.max(0, lineNumber - v.line);
    const diagBoost = diagHints.nearDiagnosticLine ? '0' : '1';
    pushUnique({
      label: v.name,
      kind: 'variable',
      insertText: v.name,
      detail: `${v.type} (local, L${v.line})`,
      documentation: `Local variable declared at line ${v.line}`,
      sortText: `0_${diagBoost}_${String(distance).padStart(4, '0')}_${v.name}`,
    });
  }

  // 4c. Global variables
  for (const v of ctx.variables.filter((item) => !item.isLocal)) {
    pushUnique({
      label: v.name,
      kind: 'variable',
      insertText: v.name,
      detail: `${v.type} (global, ${v.fileName}:${v.line})`,
      sortText: `1_${v.name}`,
    });
  }

  // 4d. Workspace functions
  for (const fn of ctx.functions) {
    pushUnique({
      label: fn.name,
      kind: 'function',
      insertText: fn.params ? `${fn.name}($1)` : `${fn.name}()`,
      isSnippet: Boolean(fn.params),
      detail: fn.signature,
      documentation: `Defined in ${fn.fileName}:${fn.line}`,
      sortText: `2_${fn.fileName === fileName ? '0' : '1'}_${fn.name}`,
    });
  }

  // 4e. Structs, classes, enums, type aliases, namespaces
  for (const st of ctx.structs) {
    pushUnique({
      label: st.name,
      kind: st.kind,
      insertText: st.name,
      detail: `${st.kind} ${st.name} (${st.fileName}:${st.line})`,
      sortText: `3_${st.name}`,
    });
    for (const ev of st.enumValues ?? []) {
      pushUnique({
        label: ev,
        kind: 'enumMember',
        insertText: ev,
        detail: `${st.name}::${ev}`,
        sortText: `3_${ev}`,
      });
    }
  }

  for (const al of ctx.typeAliases) {
    pushUnique({
      label: al.name,
      kind: 'typeParameter',
      insertText: al.name,
      detail: `using ${al.name} = ${al.target}`,
      sortText: `3_${al.name}`,
    });
  }

  for (const ns of ctx.namespaces) {
    pushUnique({
      label: ns,
      kind: 'module',
      insertText: `${ns}::`,
      detail: `namespace ${ns}`,
      sortText: `3_${ns}`,
    });
  }

  // 4f. Smart snippets
  const intMainPrefix = linePrefix.match(/\bint[ \t]+[A-Za-z_]*$/);
  for (const snip of SMART_SNIPPETS) {
    if (language === 'c' && snip.cppOnly) continue;
    const isIntMainOverride = snip.label === 'main' && Boolean(intMainPrefix);
    pushUnique({
      label: snip.label,
      kind: 'snippet',
      insertText: snip.insertText,
      isSnippet: true,
      detail: snip.detail,
      documentation: snip.documentation,
      sortText: `4_${snip.label}`,
      ...(isIntMainOverride && intMainPrefix
        ? {
            replacePrefixLength: intMainPrefix[0].length,
            filterText: 'int main',
          }
        : {}),
    });
  }

  // 4g. Keywords
  for (const kw of CPP_KEYWORDS) {
    pushUnique({
      label: kw,
      kind: 'keyword',
      insertText: kw,
      detail: 'C/C++ keyword',
      sortText: `5_${kw}`,
    });
  }

  return results;
}

// =============================================================================
// Monaco CompletionItemProvider Registration
// =============================================================================

function mapKind(
  monacoApi: typeof monaco,
  kind: CppCompletionKind
): monaco.languages.CompletionItemKind {
  const K = monacoApi.languages.CompletionItemKind;
  switch (kind) {
    case 'method':
      return K.Method;
    case 'function':
      return K.Function;
    case 'field':
      return K.Field;
    case 'variable':
      return K.Variable;
    case 'struct':
      return K.Struct;
    case 'class':
      return K.Class;
    case 'enum':
      return K.Enum;
    case 'enumMember':
      return K.EnumMember;
    case 'module':
      return K.Module;
    case 'snippet':
      return K.Snippet;
    case 'keyword':
      return K.Keyword;
    case 'file':
      return K.File;
    case 'typeParameter':
      return K.TypeParameter;
  }
}

export interface IntellisenseProviderContext {
  files: WorkspaceFile[];
  activeFile: WorkspaceFile | null;
  diagnostics: CompilerDiagnostic[];
}

export function registerCppIntellisenseProvider(
  monacoApi: typeof monaco,
  getContext: () => IntellisenseProviderContext
): monaco.IDisposable {
  const provider: monaco.languages.CompletionItemProvider = {
    triggerCharacters: ['.', '>', ':', '<', '"', '/'],
    provideCompletionItems(model, position) {
      const ctx = getContext();
      const langId = model.getLanguageId();
      const language: 'cpp' | 'c' = langId === 'c' ? 'c' : 'cpp';
      const fileName = ctx.activeFile?.name ?? model.uri.path.split('/').pop() ?? 'main.cpp';
      const code = model.getValue();

      const candidates = resolveCppCompletions({
        code,
        fileName,
        lineNumber: position.lineNumber,
        column: position.column,
        language,
        workspaceFiles: ctx.files,
        diagnostics: ctx.diagnostics,
      });

      const word = model.getWordUntilPosition(position);
      const defaultRange: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions: monaco.languages.CompletionItem[] = candidates.map((c) => {
        const range: monaco.IRange =
          c.replacePrefixLength !== undefined || c.replaceSuffixLength !== undefined
            ? {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
                startColumn:
                  c.replacePrefixLength !== undefined
                    ? Math.max(1, position.column - c.replacePrefixLength)
                    : word.startColumn,
                endColumn:
                  (c.replacePrefixLength !== undefined ? position.column : word.endColumn) +
                  (c.replaceSuffixLength ?? 0),
              }
            : defaultRange;

        return {
          label: c.label,
          kind: mapKind(monacoApi, c.kind),
          insertText: c.insertText,
          insertTextRules: c.isSnippet
            ? monacoApi.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          detail: c.detail,
          documentation: c.documentation,
          sortText: c.sortText,
          filterText: c.filterText ?? c.label,
          range,
        };
      });

      return { suggestions };
    },
  };

  const cppDisp = monacoApi.languages.registerCompletionItemProvider('cpp', provider);
  const cDisp = monacoApi.languages.registerCompletionItemProvider('c', provider);

  return {
    dispose() {
      cppDisp.dispose();
      cDisp.dispose();
    },
  };
}
