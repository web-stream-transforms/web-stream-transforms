import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Transforms each input chunk into one output chunk. */
export class MapTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates a mapping transform.
   * @param mapper Synchronous or asynchronous function that maps each input chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    mapper: (chunk: Input) => Output | PromiseLike<Output>,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    super({
      async transform(chunk, controller) {
        controller.enqueue(await mapper(chunk));
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link MapTransformStream}. */
export function map<Input, Output>(
  mapper: (chunk: Input) => Output | PromiseLike<Output>,
  options?: TransformStreamOptions<Input, Output>,
): MapTransformStream<Input, Output> {
  return new MapTransformStream(mapper, options);
}
