import { chunk, concat, filter, map, partition, reduce, take, toArray, zip } from "@web-stream-transforms/helpers";
import { line } from "@web-stream-transforms/helpers/text";

// Parse NDJSON from arbitrarily chunked text, split records by level with
// partition(), and consume both outputs with terminal functions.
interface LogRecord {
  level: "info" | "error"
  message: string
  bytes: number
}

const ndjson = [
  { level: "info", message: "started", bytes: 128 },
  { level: "error", message: "disk full", bytes: 0 },
  { level: "info", message: "uploaded", bytes: 4096 },
  { level: "info", message: "finished", bytes: 256 },
  { level: "error", message: "timeout", bytes: 0 },
].map(record => JSON.stringify(record)).join("\n") + "\n\n";

// Deliver the text in 7-character chunks so lines split across boundaries.
let offset = 0;
const textSource = new ReadableStream<string>({
  pull(controller) {
    if (offset >= ndjson.length) {
      controller.close();
      return;
    }
    controller.enqueue(ndjson.slice(offset, offset + 7));
    offset += 7;
  },
});

const records = textSource
  .pipeThrough(line({ maxLineLength: 64 * 1024 }))
  .pipeThrough(filter(text => text.length > 0))
  .pipeThrough(map(text => JSON.parse(text) as LogRecord));

// partition() routes each record to exactly one of the two outputs.
const [errors, infos] = partition(records, record => record.level === "error");

// Consume both outputs concurrently: toArray() collects the errors, while
// reduce() totals the info records' bytes without collecting them.
const [errorRecords, infoBytes] = await Promise.all([
  toArray(errors),
  reduce(infos, (total, record) => total + record.bytes, 0),
]);
console.log(`Errors: ${errorRecords.map(record => record.message).join(", ")}`);
console.log(`Info bytes total: ${infoBytes}`);

// chunk() batches a stream into fixed-size arrays.
const batches = await toArray(
  new ReadableStream<number>({
    start(controller) {
      for (const value of [1, 2, 3, 4, 5]) {
        controller.enqueue(value);
      }
      controller.close();
    },
  }).pipeThrough(chunk(2)),
);
console.log(`Batches: ${JSON.stringify(batches)}`);

// zip() combines several inputs into tuples (shortest semantics: it ends
// when the first input ends); concat() emits each input in order. Both take
// the sources as a single array, and zip's tuple type is inferred.
function from<T>(values: T[]): ReadableStream<T> {
  return new ReadableStream({
    start(controller) {
      for (const value of values) {
        controller.enqueue(value);
      }
      controller.close();
    },
  });
}
const pairs = await toArray(zip([from([1, 2, 3]), from(["a", "b"])]));
console.log(`Zip pairs: ${JSON.stringify(pairs)}`);
const sequential = await toArray(concat([from([1, 2]), from([3])]));
console.log(`Concat: ${JSON.stringify(sequential)}`);

// take() terminates early and cancels the upstream source instead of
// reading it to the end.
let produced = 0;
let cancelled = false;
const infinite = new ReadableStream<number>({
  pull(controller) {
    produced += 1;
    controller.enqueue(produced);
  },
  cancel() {
    cancelled = true;
  },
});
const firstThree = await toArray(infinite.pipeThrough(take(3)));
console.log(`Take: ${JSON.stringify(firstThree)} (upstream cancelled: ${cancelled})`);
