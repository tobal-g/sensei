export const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/gu;

/** Characters that are text by default, such as ㊗, stay. */
export const withoutEmoji = (s: string) => s.replace(EMOJI, '');
