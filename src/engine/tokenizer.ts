export interface Token {
  surface_form: string;
  basic_form: string;
  pos: string;
  pos_detail_1: string;
  conjugated_form: string;
  reading?: string;
}

/** The part of kuromoji the engine uses. */
export interface Tokenizer { tokenize(text: string): Token[] }

export const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
