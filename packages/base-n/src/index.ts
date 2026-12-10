export type {
  BaseNCodec,
  BaseNDecoderCodec,
  BaseNDecoderState,
  BaseNDecoderStreamOptions,
  BaseNEncoderCodec,
  BaseNEncoderState,
  BaseNEncoderStreamOptions,
  BaseNStreamMode,
  TransformStreamOptions,
} from "./types.js";

export { BaseNEncoderStream, encode } from "./BaseNEncoderStream.js";
export { BaseNDecoderStream, decode } from "./BaseNDecoderStream.js";

export { base16, hex } from "./codecs/hex.js";
export type { HexCase, HexCodecOptions, HexDecodeOptions, HexEncodeOptions } from "./codecs/hex.js";

export { BASE32_ALPHABETS, base32 } from "./codecs/base32.js";
export type {
  Base32AlphabetPreset,
  Base32CodecOptions,
  Base32DecodeOptions,
  Base32EncodeOptions,
  Base32LastChunkHandling,
} from "./codecs/base32.js";

export { BASE58_ALPHABETS, base58, DEFAULT_BASE58_MAX_BYTES } from "./codecs/base58.js";
export type {
  Base58AlphabetPreset,
  Base58CodecOptions,
  Base58DecodeOptions,
  Base58EncodeOptions,
} from "./codecs/base58.js";

export { BASE64_ALPHABETS, base64 } from "./codecs/base64.js";
export type {
  Base64AlphabetPreset,
  Base64CodecOptions,
  Base64DecodeOptions,
  Base64EncodeOptions,
  Base64LastChunkHandling,
} from "./codecs/base64.js";

export { BASE85_ALPHABETS, base85 } from "./codecs/base85.js";
export type { Base85CodecOptions, Base85DecodeOptions, Base85EncodeOptions, Base85Variant } from "./codecs/base85.js";
