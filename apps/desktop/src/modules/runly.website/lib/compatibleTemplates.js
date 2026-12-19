// Client only. The public template index is also imported by Node on the API server.
import { baseBlocks } from '@raulbellosom/atlas-web-builder'
import { buildRunlyBlocks } from '../../../website/runlyBlocks/index.js'
import { allTemplates } from '../../../website/runlyTemplates/index.js'
import { supportsTemplate } from './websiteMode.js'

export function templatesForType(type) {
  const registry = new Set([...baseBlocks, ...buildRunlyBlocks(type)].map(block => block.type))
  return allTemplates.filter(template => supportsTemplate(template, registry))
}
