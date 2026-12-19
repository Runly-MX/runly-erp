import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// Explicit lab profile. The normal production dependency and immutable catalogs
// keep their existing versions until the package is released and adopted.
export function websiteCandidateCatalogs(env = process.env) {
  const version = env.RUNLY_WEBSITE_CANDIDATE_VERSION
  if (version === undefined) return null
  if (env.NODE_ENV === 'production') throw new Error('WEBSITE_EDITOR_CANDIDATE_LOCAL_ONLY')
  if (version !== '0.12.1') throw new Error('WEBSITE_EDITOR_CANDIDATE_UNSUPPORTED')
  return { version, canonical: require('./builder-candidates/0.12.1.json'), erp: require('./builder-candidates/0.12.1-erp.json') }
}
