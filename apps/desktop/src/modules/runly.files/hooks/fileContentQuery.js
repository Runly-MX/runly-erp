// Pure query policy for recognized-text results, kept apart from React so it is testable with node --test.
export const fileContentKey = (userId, companyId, file, unit = null, publication = null) => ['file-content', userId, companyId, file?.id, file?.contentRevision, unit, ...(unit == null ? [] : [publication])];

export function mergeFileContentUnit(current, incoming, unit) {
  if (!current?.data?.publishedAt || current.data.publishedAt !== incoming?.data?.publishedAt) return current;
  const loaded = incoming.data.pages?.find(page => page.unit === unit && !page.wordsOmitted);
  if (!loaded) return current;
  return { ...current, data: { ...current.data, pages: current.data.pages.map(page => page.unit === unit ? loaded : page) } };
}

export function retainLoadedContentWords(previous, incoming) {
  if (!previous?.data?.publishedAt || previous.data.publishedAt !== incoming?.data?.publishedAt) return incoming;
  const loaded = new Map(previous.data.pages.filter(page => !page.wordsOmitted).map(page => [page.unit, page.words]));
  return { ...incoming, data: { ...incoming.data, pages: incoming.data.pages.map(page => page.wordsOmitted && loaded.has(page.unit)
    ? { ...page, words: loaded.get(page.unit), wordsOmitted: false } : page) } };
}

const ACTIVE = ['pending', 'processing'];
// Polls while work is active; otherwise revalidates slowly so a revoked grant stops showing text in an open viewer.
export const fileContentRefetchInterval = query => ACTIVE.includes(query.state.data?.data?.state) || ACTIVE.includes(query.state.data?.data?.searchablePdf?.state) ? 4000 : query.state.data ? 30000 : false;

// Access errors are final: retrying them only delays hiding the text.
export const fileContentRetry = (count, error) => ![401, 403, 404].includes(error?.status) && count < 2;
