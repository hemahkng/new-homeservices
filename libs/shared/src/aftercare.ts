/** What a customer can complain about. Urgent ones are about safety and go to the top of the office's list. */
export const COMPLAINT_KINDS = ['NOT_FIXED', 'LATE', 'OVERCHARGED', 'WRONG_FEE', 'DAMAGE', 'BEHAVIOUR', 'THEFT', 'OTHER'] as const;
export type ComplaintKind = (typeof COMPLAINT_KINDS)[number];
export const URGENT_COMPLAINTS: ComplaintKind[] = ['BEHAVIOUR', 'THEFT'];

export const RATING_TAGS = { good: ['ON_TIME', 'GOOD_WORK', 'POLITE', 'CLEAN'], bad: ['LATE', 'BAD_WORK', 'RUDE', 'LEFT_MESS'] } as const;
