type ClickSequence = { startedAt: number; count: number };
type LogoClick = Pick<
  MouseEvent,
  | "button" | "detail" | "isTrusted" | "defaultPrevented"
  | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>;

const ADMIN_CLICK_COUNT = 5;
const ADMIN_WINDOW_MS = 3000;

export function advanceAdminLogoClicks(
  previous: ClickSequence | null,
  click: LogoClick,
  now: number,
  intentionalEnter = false,
): { sequence: ClickSequence | null; openMenu: boolean } {
  if (
    !click.isTrusted || click.defaultPrevented || click.button !== 0 ||
    (click.detail < 1 && !intentionalEnter) ||
    click.altKey || click.ctrlKey || click.metaKey || click.shiftKey
  ) {
    return { sequence: null, openMenu: false };
  }

  const sequence = previous && now - previous.startedAt <= ADMIN_WINDOW_MS
    ? { startedAt: previous.startedAt, count: previous.count + 1 }
    : { startedAt: now, count: 1 };

  return sequence.count === ADMIN_CLICK_COUNT
    ? { sequence: null, openMenu: true }
    : { sequence, openMenu: false };
}
