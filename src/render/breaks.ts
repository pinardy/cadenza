/**
 * Breaking bars into systems, a system at a time. Each line takes as many bars as fit at their
 * natural width, so a system depends only on the bars up to the end of the next one: a long score
 * can be broken (and its bars measured) as far as it is drawn, not all at once.
 */

export interface Sys {
  /** Bar structure: the bar number printed at the start of the system (a pickup bar is bar 0). */
  number?: number;
  /** Movements: this system starts a movement after the first. */
  movementStart?: boolean;
  first: number;
  last: number;
  x: number;
  avail: number;
}

export interface BreakRules {
  barCount: number;
  /** The room bar m wants. Asked for only as far as systems are broken, so it may measure the bar when asked. */
  natural: (m: number) => number;
  /** The room for clef, key and time when bar m opens a system. */
  start: (m: number) => number;
  /** The room for a change of key or time at bar m in the middle of a system. */
  inline: (m: number) => number;
  /** Where the first system starts, and the later ones. */
  firstX: number;
  x: number;
  pageW: number;
  margin: number;
  /** Page layout: bar m is part of the multi-bar rest started before it, so no system starts there. */
  joined?: (m: number) => boolean;
  /** Bar repeats: bar m belongs with the bar before it (a sign over both), so no system starts there if it can be helped. */
  together?: (m: number) => boolean;
  /** Page layout: the user asked for a new system after bar m. */
  forced?: (m: number) => boolean;
  /** Movements: a system starting at bar m is indented like the first (it shows the instrument names again). */
  indented?: (m: number) => boolean;
}

export class SystemBreaker {
  /** The systems found so far, in order. Only the first `settled` of them are final. */
  readonly systems: Sys[] = [];
  /** The first bar not in a system yet. */
  nextBar = 0;

  constructor(private readonly rules: BreakRules) {}

  /** Every bar is in a system. */
  get done(): boolean {
    return this.nextBar >= this.rules.barCount;
  }

  /** How many systems are final: all but the last found, which is evened out with the one after it if that is the score's last. */
  get settled(): number {
    return this.done ? this.systems.length : Math.max(0, this.systems.length - 1);
  }

  /** Break on until system `idx` is final; false when the score has no such system. */
  settle(idx: number): boolean {
    while (!this.done && this.settled <= idx) this.add();
    return idx < this.systems.length;
  }

  /** Break the whole score. */
  all(): Sys[] {
    while (!this.done) this.add();
    return this.systems;
  }

  private add(): void {
    const { barCount, natural, start, inline, firstX, x, pageW, margin, joined = () => false, together = () => false, forced = () => false, indented = () => false } = this.rules;
    const m = this.nextBar;
    const sysX = this.systems.length === 0 || indented(m) ? firstX : x;
    const avail = pageW - sysX - margin;
    let used = start(m) + natural(m);
    let last = m;
    while (last + 1 < barCount && !forced(last) && (joined(last + 1) || used + inline(last + 1) + natural(last + 1) <= avail)) {
      last += 1;
      used += inline(last) + natural(last);
    }
    // Bar repeats: a sign over several bars moves to the next system whole, unless it alone is too long for one.
    if (!forced(last)) {
      let cut = last;
      while (cut > m && cut + 1 < barCount && together(cut + 1)) cut -= 1;
      if (cut + 1 < barCount && !together(cut + 1)) last = cut;
    }
    this.systems.push({ first: m, last, x: sysX, avail });
    this.nextBar = last + 1;
    if (this.done) this.evenOut();
  }

  /** Even out the last two systems so the final line is not left with a bar or two. */
  private evenOut(): void {
    const { natural, start, inline, joined = () => false, together = () => false, forced = () => false } = this.rules;
    const systems = this.systems;
    const fullness = (sys: Sys) => {
      let w = start(sys.first) + natural(sys.first);
      for (let i = sys.first + 1; i <= sys.last; i++) w += inline(i) + natural(i);
      return w / sys.avail;
    };
    if (systems.length < 2 || forced(systems[systems.length - 2].last)) return;
    const prev = systems[systems.length - 2];
    const last = systems[systems.length - 1];
    while (prev.last > prev.first) {
      // Page layout: a multi-bar rest moves as one.
      let from = prev.last;
      while (from > prev.first && (joined(from) || together(from))) from -= 1;
      if (from === prev.first) break;
      const before = Math.abs(fullness(prev) - fullness(last));
      const movedPrev = { ...prev, last: from - 1 };
      const movedLast = { ...last, first: from };
      if (fullness(movedLast) > 1 || Math.abs(fullness(movedPrev) - fullness(movedLast)) >= before) break;
      prev.last = from - 1;
      last.first = from;
    }
  }
}

/**
 * The systems not broken yet, guessed: as many bars each as the ones broken so far hold, cut at the
 * breaks asked for. Only for keeping room (the scroll height, the page count) until they are drawn.
 */
export function guessSystems(breaker: SystemBreaker, barCount: number, forced: (m: number) => boolean = () => false): { first: number; last: number }[] {
  const out: { first: number; last: number }[] = [];
  const each = Math.max(1, Math.round(breaker.nextBar / Math.max(1, breaker.systems.length)));
  for (let m = breaker.nextBar; m < barCount; ) {
    let last = Math.min(barCount - 1, m + each - 1);
    for (let i = m; i < last; i++) if (forced(i)) last = i;
    out.push({ first: m, last });
    m = last + 1;
  }
  return out;
}
