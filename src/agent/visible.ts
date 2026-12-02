/** Controls, direction marks, zero width and tags: they show as nothing, or change how the rest shows. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** Text for a person to judge: what would not be seen is written out. Line breaks and tabs stay. */
export function visible(text: string): string {
  return text.replace(UNSEEN, (char) =>
    /[\n\r\t]/.test(char) ? char : `[U+${char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`,
  );
}
