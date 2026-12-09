/** Optional queuing strategies for a `TransformStream`. */
export interface TransformStreamOptions<Input = unknown, Output = unknown> {
  /** Queuing strategy for the writable side of the transform. */
  writableStrategy?: QueuingStrategy<Input>
  /** Queuing strategy for the readable side of the transform. */
  readableStrategy?: QueuingStrategy<Output>
}
