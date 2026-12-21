import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// Explicit lab profile. The normal production dependency and immutable catalogs
// keep their existing versions until the package is released and adopted.
export function websiteCandidateCatalogs(env = process.env) {
  const version = env.RUNLY_WEBSITE_CANDIDATE_VERSION
  if (version === undefined) return null
  if (env.NODE_ENV === 'production') throw new Error('WEBSITE_EDITOR_CANDIDATE_LOCAL_ONLY')
  // Each local candidate keeps its own immutable catalog pair (W3: 0.12.1, W4: 0.13.0, Atlas Next: 0.15.0); 0.14.0 is published and adopted.
  if (!['0.12.1', '0.13.0', '0.15.0'].includes(version)) throw new Error('WEBSITE_EDITOR_CANDIDATE_UNSUPPORTED')
  return { version, canonical: require(`./builder-candidates/${version}.json`), erp: require(`./builder-candidates/${version}-erp.json`) }
}
