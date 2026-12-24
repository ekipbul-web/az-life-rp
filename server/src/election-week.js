// Pure election-week calculation; intentionally has no database dependency.
export const electionWeek = (now = Date.now()) => Math.floor(now / 604_800_000);
