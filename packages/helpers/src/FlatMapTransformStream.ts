import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Expands each input chunk into chunks from a synchronous or asynchronous iterable. */
export class FlatMapTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates an asynchronous flat-mapping transform.
   * @param mapper Function that creates output chunks for each input chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    mapper: (chunk: Input) => Iterable<Output> | AsyncIterable<Output> | PromiseLike<Iterable<Output> | AsyncIterable<Output>>,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    super({
      async transform(chunk, controller) {
        const values = await mapper(chunk);
        for await (const value of values) {
          controller.enqueue(value);
        }
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link FlatMapTransformStream}. */
export function flatMap<Input, Output>(
  mapper: (chunk: Input) => Iterable<Output> | AsyncIterable<Output> | PromiseLike<Iterable<Output> | AsyncIterable<Output>>,
  options?: TransformStreamOptions<Input, Output>,
): FlatMapTransformStream<Input, Output> {
  return new FlatMapTransformStream(mapper, options);
}
