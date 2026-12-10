// F03-C: Edge <-> central protocol messages. Fixed formats both sides build byte-for-byte; neither side signs
// caller-chosen bytes. Spec: docs/superpowers/specs/2026-12-09-edge-f03c-central-sync-design.md.
import { createHash } from 'node:crypto'
import { canonicalJson } from '@runly/local-identity'

export const EDGE_SYNC_PROTOCOL = 'runly.edge-sync/v1'
export const EDGE_ENROLL_VERSION = 'runly.edge-enroll/v1'
export const EDGE_SYNC_ACK_VERSION = 'runly.edge-sync-ack/v1'
export const EDGE_BUNDLE_VERSION = 'runly.edge-bundle/v1'
export const EDGE_RELEASE_VERSION = 'runly.edge-stock-release/v1'
/** Max age of a signed Edge request (replay window; every write is idempotent anyway). */
export const REQUEST_SKEW_MS = 5 * 60_000
export const MAX_EVENTS_PER_BATCH = 100

export const sha256 = (v) => createHash('sha256').update(typeof v === 'string' || Buffer.isBuffer(v) ? v : canonicalJson(v)).digest('hex')
export const kidOf = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)

/** Every Edge -> central request: signed by the Edge operational key over the path+query and the body hash. */
export const requestMessage = ({ centralInstanceId, edgeId, timestamp, path, bodyHash }) =>
  [EDGE_SYNC_PROTOCOL, centralInstanceId, edgeId, String(timestamp), path, bodyHash].join('|')

/** Proof of possession of the operational key at enrollment, bound to the one-time registration. */
export const enrollMessage = ({ centralInstanceId, installationId, edgeId, signingKey, identityHash }) =>
  [EDGE_ENROLL_VERSION, centralInstanceId, installationId, edgeId, signingKey, identityHash].join('|')

/** Central acknowledgement of one Edge event. `state` distinguishes reception (WAITING_*) from final application. */
export const syncAckMessage = (a) =>
  [EDGE_SYNC_ACK_VERSION, a.centralInstanceId, a.edgeId, a.eventId, a.opId, a.integrityHash, String(a.generation), a.state, a.centralRef ?? ''].join('|')

export const bundleMessage = ({ centralInstanceId, edgeId, version }) => [EDGE_BUNDLE_VERSION, centralInstanceId, edgeId, version].join('|')
export const releaseMessage = (r) => [EDGE_RELEASE_VERSION, r.centralInstanceId, r.edgeId, r.requestId, r.delegationId, String(r.quantity), r.state].join('|')

/** Final from the Edge's point of view: nothing more will happen to the event without a person. */
export const CONSOLIDATED = Object.freeze(['APPLIED', 'DUPLICATE'])
export const FINAL_NOT_APPLIED = Object.freeze(['REJECTED_INTEGRITY', 'REJECTED_AUTH', 'RESOLVED'])
