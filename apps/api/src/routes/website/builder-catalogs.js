import {createRequire} from 'node:module'
import {websiteCandidateCatalogs} from './candidate-catalogs.js'
import {createHash} from 'node:crypto'

const require=createRequire(import.meta.url)
const candidate=websiteCandidateCatalogs()
const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value
const digest=value=>createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex')
// ZIP digests are immutable: retain the legacy snapshot separately from the
// current editing catalog so installing a newer renderer never rewrites history.
export const WEBSITE_BUILDER_CATALOGS=Object.freeze({
  ...(candidate && {[candidate.version]:candidate.canonical}),
  '0.15.0':require('./builder-catalogs/0.15.0.json'),
  '0.14.0':require('./builder-catalogs/0.14.0.json'),
  '0.11.1':require('./builder-catalogs/0.11.1.json'),
  '0.11.0':require('./builder-catalogs/0.11.0.json'),
  '0.10.0':require('./builder-catalogs/0.10.0.json'),
  '0.9.3':require('./builder-catalogs/0.9.3.json'),
  '0.9.2':require('./builder-catalogs/0.9.2.json'),
  '0.9.1':require('./builder-catalogs/0.9.1.json'),
  '0.9.0':require('./builder-catalogs/0.9.0.json'),
  '0.3.5':require('./builder-catalogs/0.3.5.json'),
  '0.6.0':require('./builder-catalogs/0.6.0.json'),
  '0.6.1':require('./builder-catalogs/0.6.1.json'),
  '0.6.2':require('./builder-catalogs/0.6.2.json'),
  '0.6.3':require('./builder-catalogs/0.6.3.json'),
  '0.7.0':require('./builder-catalogs/0.7.0.json'),
  '0.8.0':require('./builder-catalogs/0.8.0.json'),
  '0.8.1':require('./builder-catalogs/0.8.1.json'),
  '0.8.2':require('./builder-catalogs/0.8.2-erp.json'),
})

export const WEBSITE_BUILDER_CATALOG_IDENTITIES=Object.freeze({
  ...(candidate && {[candidate.version]:Object.freeze({[digest(candidate.canonical)]:candidate.canonical,[digest(candidate.erp)]:candidate.erp})}),
  '0.15.0': Object.freeze({
    '693d0ade45c5ddb066b35c4818b6be3dcf83e1b0896c40f987ee792d577aea96':require('./builder-catalogs/0.15.0.json'),
    '6652dcfac2f3e6c323d1faca0dbd0af459bb15cfa5aebdfdc54f931ee74c2c8e':require('./builder-catalogs/0.15.0-erp.json'),
    // Same Atlas 0.15.0 renderer; the ERP store blocks gain «Solo productos en oferta» on the product collection and the
    // catalog search field (Mercado Next). The earlier digests stay valid, so existing packages keep opening.
    'ff0229b599bf6c8e795743b3be30fd95ff9d2d5bd47a4e1d6f8e6b41adff6ec4':require('./builder-catalogs/0.15.0-erp-commerce.json'),
  }),
  '0.14.0': Object.freeze({
    '54ba76096c5027ad9c8583020bfd9315ae36d9a7befd18e012ed6125b84592d6':require('./builder-catalogs/0.14.0.json'),
    '1cdc0de742386e6f30c85546a735ccac3ffafa903e07384181e1cfead7c25af5':require('./builder-catalogs/0.14.0-erp.json'),
  }),
  '0.11.1': Object.freeze({
    '5dc92e13716fc3a0decc8ad3ab28ce3db4a86ad283fab9644dc7486e24d80b4b':require('./builder-catalogs/0.11.1.json'),
    'e6ba38a1610df8be187880e6cb0a6c545845b178b78bbe176c92996da8ee1082':require('./builder-catalogs/0.11.1-erp.json'),
  }),
  '0.11.0': Object.freeze({
    '5dc92e13716fc3a0decc8ad3ab28ce3db4a86ad283fab9644dc7486e24d80b4b':require('./builder-catalogs/0.11.0.json'),
    'e6ba38a1610df8be187880e6cb0a6c545845b178b78bbe176c92996da8ee1082':require('./builder-catalogs/0.11.0-erp.json'),
  }),
  '0.10.0': Object.freeze({
    'e1fab8bba0ee7c34b53ba9c50dabc97fc1bfdfe7630e17ed216e800a24541672':require('./builder-catalogs/0.10.0.json'),
    'accc3b87704f9bc9559db1dcf601924e6cedd6954f54ccb25c91db99d0ff8334':require('./builder-catalogs/0.10.0-erp.json'),
  }),
  '0.9.3': Object.freeze({
    'bef1f8ef8e59918550911f2f98e078c36d576375359e2b6f2ee96f8595d092fd':require('./builder-catalogs/0.9.3.json'),
    'b1a09aee08578047cc2a7f8c1f5f902379e8057c55a6b0d3559417457042c0ca':require('./builder-catalogs/0.9.3-erp.json'),
  }),
  '0.9.2': Object.freeze({
    'bef1f8ef8e59918550911f2f98e078c36d576375359e2b6f2ee96f8595d092fd':require('./builder-catalogs/0.9.2.json'),
    'b1a09aee08578047cc2a7f8c1f5f902379e8057c55a6b0d3559417457042c0ca':require('./builder-catalogs/0.9.2-erp.json'),
  }),
  '0.9.1': Object.freeze({
    '5f0999d527a5dc4c6d3e93e430d6053da348e8b316e620673cd8788e7869c848':require('./builder-catalogs/0.9.1.json'),
    '2e6570493f7016886277a35c1567a5acc5f97daf5ae6cc34d4f0b2a7698c36ca':require('./builder-catalogs/0.9.1-erp.json'),
  }),
  '0.9.0': Object.freeze({
    'f5b5d67e4ddbffeedbc8e33e934a19b2973cae42ea7892192ca7849984d5a5b2':require('./builder-catalogs/0.9.0.json'),
    'bf50cd9eb4aeb731c2f35e21af7603f303f9c5c8626b4542b9594ea5f9bb8da1':require('./builder-catalogs/0.9.0-erp.json'),
  }),
  '0.8.2': Object.freeze({
    '2d7c84c46d74164981abb6028d6d278f5a9774a9eef32fb86a639cbe18c5d318':require('./builder-catalogs/0.8.2-hub.json'),
    'cdb67dabfee8e546f4fb453935ac7a791bebba294ace9035e3159e3fb84126d1':require('./builder-catalogs/0.8.2-erp.json'),
  }),
})
