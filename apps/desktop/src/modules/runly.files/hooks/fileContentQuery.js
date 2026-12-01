// Pure query policy for recognized-text results, kept apart from React so it is testable with node --test.
export const fileContentKey = (userId, companyId, file, unit = null) => ['file-content', userId, companyId, file?.id, file?.contentRevision, unit];

const ACTIVE = ['pending', 'processing'];
// Polls while work is active; otherwise revalidates slowly so a revoked grant stops showing text in an open viewer.
export const fileContentRefetchInterval = query => ACTIVE.includes(query.state.data?.data?.state) || ACTIVE.includes(query.state.data?.data?.searchablePdf?.state) ? 4000 : query.state.data ? 30000 : false;

// Access errors are final: retrying them only delays hiding the text.
export const fileContentRetry = (count, error) => ![401, 403, 404].includes(error?.status) && count < 2;
