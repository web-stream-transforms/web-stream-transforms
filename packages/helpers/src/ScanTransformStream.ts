import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Accumulates state across input chunks and emits each intermediate accumulated value. */
export class ScanTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates a stateful scanning transform.
   * @param reducer Synchronous or asynchronous function that combines the accumulator with each input chunk.
   * @param initialValue Initial accumulator value.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    reducer: (accumulator: Output, chunk: Input) => Output | PromiseLike<Output>,
    initialValue: Output,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    let accumulator = initialValue;
    super({
      async transform(chunk, controller) {
        accumulator = await reducer(accumulator, chunk);
        controller.enqueue(accumulator);
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link ScanTransformStream}. */
export function scan<Input, Output>(
  reducer: (accumulator: Output, chunk: Input) => Output | PromiseLike<Output>,
  initialValue: Output,
  options?: TransformStreamOptions<Input, Output>,
): ScanTransformStream<Input, Output> {
  return new ScanTransformStream(reducer, initialValue, options);
}
