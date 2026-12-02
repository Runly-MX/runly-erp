// Module Builder SDK domain (No-Code Module Builder MVP). Thin wrapper over
// apps/api/src/routes/builder-routes.js — see that file and
// apps/api/src/services/module-builder-service.js for the full contract.
export function createBuilderDomain({ request, requestBlob, withAuthHeaders }) {
  const projectPath = (id) => `/module-builder/projects/${encodeURIComponent(id)}`;

  return {
    // System entities (Flotilla, Inventario...) a relation field can target.
    // What the company's modules offer each other and its state for this company and module.
    capabilityRegistry: (token, moduleKey) =>
      request(`/module-builder/capability-registry${moduleKey ? `?moduleKey=${encodeURIComponent(moduleKey)}` : ''}`, { headers: withAuthHeaders(token) }),
    listRelationTargets: (token) =>
      request('/relation-targets', { headers: withAuthHeaders(token) }),

    getCapabilities: (token) =>
      request('/module-builder/capabilities', { headers: withAuthHeaders(token) }),

    listProjects: (token) =>
      request('/module-builder/projects', { headers: withAuthHeaders(token) }),

    createProject: (payload, token) =>
      request('/module-builder/projects', {
        method: 'POST',
        headers: withAuthHeaders(token),
        body: JSON.stringify(payload),
      }),

    getProject: (id, token) =>
      request(projectPath(id), { headers: withAuthHeaders(token) }),

    updateDefinition: (id, payload, token) =>
      request(projectPath(id), {
        method: 'PATCH',
        headers: withAuthHeaders(token),
        body: JSON.stringify(payload),
      }),

    deleteDraft: (id, token) =>
      request(projectPath(id), { method: 'DELETE', headers: withAuthHeaders(token) }),

    validateProject: (id, token) =>
      request(`${projectPath(id)}/validate`, { method: 'POST', headers: withAuthHeaders(token) }),

    compileProject: (id, token) =>
      request(`${projectPath(id)}/compile`, { method: 'POST', headers: withAuthHeaders(token) }),

    previewProject: (id, viewKey, token) =>
      request(`${projectPath(id)}/preview${viewKey ? `?view=${encodeURIComponent(viewKey)}` : ''}`, {
        headers: withAuthHeaders(token),
      }),

    exportPackage: (id, token) =>
      requestBlob(`${projectPath(id)}/export`, { headers: withAuthHeaders(token) }),

    // Paquete base (sample module + docs) to start a module in code or with an AI.
    starterPackage: ({ key, name }, token) =>
      requestBlob(`/module-builder/starter-package?key=${encodeURIComponent(key)}&name=${encodeURIComponent(name ?? '')}`, { headers: withAuthHeaders(token) }),

    getPublishImpact: (id, token) =>
      request(`${projectPath(id)}/publish-impact`, { headers: withAuthHeaders(token) }),

    // "Crear con IA": { definition, errors, attempts } to review before creating.
    aiDraft: (description, token) =>
      request('/module-builder/ai-draft', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ description }) }),

    // "Preparar para IA externa": { prompt } for the project's ZIP.
    aiPrompt: (id, token) =>
      request(`${projectPath(id)}/ai-prompt`, { headers: withAuthHeaders(token) }),

    // decisions: schema migration choices ({ [operationId]: { backfill?, onConversionFailure? } }).
    publishProject: (id, token, { decisions } = {}) =>
      request(`${projectPath(id)}/publish`, {
        method: 'POST',
        headers: withAuthHeaders(token),
        ...(decisions ? { body: JSON.stringify({ decisions }) } : {}),
      }),

    listRevisions: (id, token) =>
      request(`${projectPath(id)}/revisions`, { headers: withAuthHeaders(token) }),

    // Lifecycle (phase 5). A 409 BUILDER_DRAFT_CONFLICT carries details.serverDefinition and currentDraftVersion.
    getRevision: (id, revisionId, token, { definition = false } = {}) =>
      request(`${projectPath(id)}/revisions/${encodeURIComponent(revisionId)}${definition ? '?definition=1' : ''}`, { headers: withAuthHeaders(token) }),
    createRevision: (id, { name, description, expectedDraftVersion } , token) =>
      request(`${projectPath(id)}/revisions`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ name, description, expectedDraftVersion }) }),
    restoreRevision: (id, revisionId, { expectedDraftVersion } = {}, token) =>
      request(`${projectPath(id)}/revisions/${encodeURIComponent(revisionId)}/restore`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ expectedDraftVersion }) }),
    // from/to: 'draft' | 'published' | revision id.
    diff: (id, { from = 'published', to = 'draft' } = {}, token) =>
      request(`${projectPath(id)}/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { headers: withAuthHeaders(token) }),
    // Dry run: semantic diff, reversibility and the verified migration plan. Applies nothing.
    updatePlan: (id, { decisions } = {}, token) =>
      request(`${projectPath(id)}/update-plan`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ decisions }) }),
    // Phase 6: immutable artifacts, per-company activation and recalculation jobs.
    listArtifacts: (id, token) => request(`${projectPath(id)}/artifacts`, { headers: withAuthHeaders(token) }),
    verifyArtifact: (id, artifactId, token) => request(`${projectPath(id)}/artifacts/${encodeURIComponent(artifactId)}/verify`, { method: 'POST', headers: withAuthHeaders(token) }),
    revokeArtifact: (id, artifactId, { reason } = {}, token) => request(`${projectPath(id)}/artifacts/${encodeURIComponent(artifactId)}/revoke`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ reason }) }),
    restoreArtifactCode: (id, artifactId, token) => request(`${projectPath(id)}/artifacts/${encodeURIComponent(artifactId)}/restore-code`, { method: 'POST', headers: withAuthHeaders(token) }),
    listActivations: (id, token) => request(`${projectPath(id)}/activations`, { headers: withAuthHeaders(token) }),
    listBackfills: (id, token) => request(`${projectPath(id)}/backfills`, { headers: withAuthHeaders(token) }),
    resumeBackfills: (id, token) => request(`${projectPath(id)}/backfills/resume`, { method: 'POST', headers: withAuthHeaders(token) }),
    listUpdateRuns: (id, token) =>
      request(`${projectPath(id)}/update-runs`, { headers: withAuthHeaders(token) }),

    // "Volver al modo visual"; without confirm the API answers 409 with the
    // code that would be lost (error.details.details.lost).
    reattachProject: (id, { confirm = false } = {}, token) =>
      request(`${projectPath(id)}/reattach`, {
        method: 'POST',
        headers: withAuthHeaders(token),
        body: JSON.stringify({ confirm }),
      }),

    installedPackage: (id, token) =>
      requestBlob(`${projectPath(id)}/installed-package`, { headers: withAuthHeaders(token) }),

    detachProject: (id, token) =>
      request(`${projectPath(id)}/detach`, { method: 'POST', headers: withAuthHeaders(token) }),
  };
}
