# NDJSON pipeline with partition and terminal functions

This Node.js example parses NDJSON from text delivered in 7-character chunks (so lines split across chunk boundaries) using `@web-stream-transforms/helpers`: `line()` from the `./text` subpath reassembles lines, `filter()` drops the blank line, and `map()` parses each record. `partition()` then routes records by level into two outputs, consumed concurrently with the terminal functions `toArray()` (collect the errors) and `reduce()` (total the info records' bytes without collecting them). Short `chunk()` batching, `zip()` / `concat()` multi-input, and `take()` early-termination demos follow (`zip` ends with the shortest input and its tuple type is inferred from the sources; `take` cancels the upstream source instead of reading it to the end).

## Run

```sh
npm install
npm start
```

```text
Errors: disk full, timeout
Info bytes total: 4480
Batches: [[1,2],[3,4],[5]]
Zip pairs: [[1,"a"],[2,"b"]]
Concat: [1,2,3]
Take: [1,2,3] (upstream cancelled: true)
```
