export const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/gu;

/** Characters that are text by default, such as ㊗, stay. */
export const withoutEmoji = (s: string) => s.replace(EMOJI, '');
/** Some models write in bold although they are told not to. The last star may be the first half of a mark that is still being written. */
export const withoutBold = (s: string) => s.replace(/\*\*|\*$/g, '');
