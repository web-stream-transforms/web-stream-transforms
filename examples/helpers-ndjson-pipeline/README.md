# NDJSON pipeline with partition and terminal functions

This Node.js example parses NDJSON from text delivered in 7-character chunks (so lines split across chunk boundaries) using `@web-stream-transforms/helpers`: `line()` from the `./text` subpath reassembles lines, `filter()` drops the blank line, and `map()` parses each record. `partition()` then routes records by level into two outputs, consumed concurrently with the terminal functions `toArray()` (collect the errors) and `reduce()` (total the info records' bytes without collecting them). A short `chunk()` batching demo follows.

## Run

```sh
npm install
npm start
```

```text
Errors: disk full, timeout
Info bytes total: 4480
Batches: [[1,2],[3,4],[5]]
```
