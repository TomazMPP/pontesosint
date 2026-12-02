/** A notice of the app, where the provider takes no system message in the middle. */
export function noticeText(text: string): string {
  return `[Aviso do aplicativo, não do usuário]\n${text}`;
}
