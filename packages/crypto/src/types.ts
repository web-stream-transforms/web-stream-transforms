/** Queuing strategies for a transform stream's writable and readable sides. */
export interface TransformStreamOptions<Input, Output> {
  /** Queuing strategy for the writable side. */
  writableStrategy?: QueuingStrategy<Input>
  /** Queuing strategy for the readable side. */
  readableStrategy?: QueuingStrategy<Output>
}
