/** Thrown before a lookup that would leave people too few of the week's. */
export class TooFewLookupsError extends Error {
  constructor() {
    super('Too few lookups are left this week.');
  }
}

/** What a check may still take of the week's lookups at API Cinéma. */
export class LookupBudget {
  /** How many this check has made. */
  used = 0;
  /** What an answer last said is left this week. Null when none did. */
  lastAnswer: number | null = null;

  /**
   * `kept` is how many must stay for people. `left` is how many the week still has, or
   * null when that isn't known: only an answer tells, so one lookup is then allowed.
   */
  constructor(private readonly kept: number, private leftThisWeek: number | null = null) {}

  get left(): number | null {
    return this.leftThisWeek;
  }

  assertRoomFor(lookups: number): void {
    if (this.leftThisWeek !== null && !(this.leftThisWeek - lookups >= this.kept)) {
      throw new TooFewLookupsError();
    }
  }

  /** Call before each lookup. One that then fails still counts. */
  spend(): void {
    this.assertRoomFor(1);
    this.used += 1;
    this.leftThisWeek = this.leftThisWeek === null ? 0 : this.leftThisWeek - 1;
  }

  /** What an answer says is left. It says nothing on a plan without a weekly limit. */
  update(left: number | null): void {
    this.leftThisWeek = left ?? Infinity;
    this.lastAnswer = left;
  }
}
