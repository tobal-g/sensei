declare module 'kuromoji' {
  import type { Tokenizer } from './engine/tokenizer';
  const kuromoji: { builder(options: { dicPath: string }): { build(done: (error: Error | null, tokenizer: Tokenizer) => void): void } };
  export default kuromoji;
}
