/** Queuing strategies for a transform stream's writable and readable sides. */
export interface TransformStreamOptions<Input, Output> {
  /** Queuing strategy for the writable side. */
  writableStrategy?: QueuingStrategy<Input>
  /** Queuing strategy for the readable side. */
  readableStrategy?: QueuingStrategy<Output>
}

/** Processing mode for `BaseNEncoderStream` and `BaseNDecoderStream`. */
export type BaseNStreamMode = "stream" | "record";

/** Stateful incremental encoder created by a `BaseNEncoderCodec`. */
export interface BaseNEncoderState {
  /** Encodes the next binary chunk and returns any immediately available encoded text. */
  encode(chunk: Uint8Array): string | Promise<string>
  /** Finalizes the stream and returns any remaining buffered encoded text (such as padding). */
  flush(): string | Promise<string>
}

/** Stateful incremental decoder created by a `BaseNDecoderCodec`. */
export interface BaseNDecoderState {
  /** Decodes the next text or ASCII binary chunk and returns any immediately available bytes. */
  decode(chunk: string | Uint8Array): Uint8Array | Promise<Uint8Array>
  /** Finalizes the stream, validates any trailing state, and returns remaining decoded bytes. */
  flush(): Uint8Array | Promise<Uint8Array>
}

/** Codec capable of creating stateful Base-N encoders. */
export interface BaseNEncoderCodec {
  /** Human-readable codec identifier (e.g. `"base64"`, `"base58"`). */
  readonly name: string
  /** Creates a fresh incremental encoder state for a stream or record. */
  createEncoder(): BaseNEncoderState
}

/** Codec capable of creating stateful Base-N decoders. */
export interface BaseNDecoderCodec {
  /** Human-readable codec identifier (e.g. `"base64"`, `"base58"`). */
  readonly name: string
  /** Creates a fresh incremental decoder state for a stream or record. */
  createDecoder(): BaseNDecoderState
}

/** Bidirectional Base-N codec supporting both encoding and decoding. */
export interface BaseNCodec extends BaseNEncoderCodec, BaseNDecoderCodec {}

/** Options for `BaseNEncoderStream`. */
export interface BaseNEncoderStreamOptions<Input extends AllowSharedBufferSource = Uint8Array>
  extends TransformStreamOptions<Input, string> {
  /**
   * Processing mode.
   * - `"stream"` (default): treats all chunks as one continuous byte stream.
   * - `"record"`: encodes and flushes each input chunk independently as its own output chunk.
   */
  mode?: BaseNStreamMode
  /**
   * Optional line-wrapping width (positive safe integer).
   * When set, `lineSeparator` is inserted every `lineLength` characters (e.g. `64` for PEM, `76` for MIME).
   */
  lineLength?: number
  /**
   * Line separator inserted when `lineLength` is set. Defaults to `"\n"`.
   */
  lineSeparator?: string
}

/** Options for `BaseNDecoderStream`. */
export interface BaseNDecoderStreamOptions<Input extends string | AllowSharedBufferSource = string>
  extends TransformStreamOptions<Input, Uint8Array> {
  /**
   * Processing mode.
   * - `"stream"` (default): treats all chunks as one continuous encoded stream.
   * - `"record"`: decodes and flushes each input chunk independently as its own output `Uint8Array`.
   */
  mode?: BaseNStreamMode
}
