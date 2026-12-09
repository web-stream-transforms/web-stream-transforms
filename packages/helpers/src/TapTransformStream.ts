import type { TransformStreamOptions } from "./types.js";

export type { TransformStreamOptions } from "./types.js";

/** Observes each input chunk for side effects and forwards it unchanged. */
export class TapTransformStream<Chunk> extends TransformStream<Chunk, Chunk> {
  /** Creates a pass-through observation transform.
   * @param observer Synchronous or asynchronous function invoked for each chunk.
   * @param options Optional queuing strategies for both sides of the transform.
   */
  constructor(
    observer: (chunk: Chunk) => void | PromiseLike<void>,
    options: TransformStreamOptions<Chunk, Chunk> = {},
  ) {
    super({
      async transform(chunk, controller) {
        await observer(chunk);
        controller.enqueue(chunk);
      },
    }, options.writableStrategy, options.readableStrategy);
  }
}

/** Shorthand factory for {@link TapTransformStream}. */
export function tap<Chunk>(
  observer: (chunk: Chunk) => void | PromiseLike<void>,
  options?: TransformStreamOptions<Chunk, Chunk>,
): TapTransformStream<Chunk> {
  return new TapTransformStream(observer, options);
}
