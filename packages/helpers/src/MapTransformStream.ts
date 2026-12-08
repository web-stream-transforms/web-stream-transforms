import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Transforms each input chunk into one output chunk. */
export class MapTransformStream<Input, Output> extends TransformStream<Input, Output> {
  /** Creates a mapping transform.
   * @param mapper Function that maps each input chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    mapper: (chunk: Input) => Output,
    options: TransformStreamOptions<Input, Output> = {},
  ) {
    super({
      transform(chunk, controller) {
        controller.enqueue(mapper(chunk));
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}
