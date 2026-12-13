export const EVIDENCE_POLICY = Object.freeze({
  ocrLiteral: 'literal_in_recognized_text', normalized: 'normalized_match_preserves_original', approximate: 'candidate_requires_confirmation',
  corroboration: 'distinct_known_source_hashes_only', visualVerification: 'not_performed', physicalVerification: false,
  absence: 'no_match_in_processed_sources_only', incomplete: 'coverage_warning_applies_to_all_views',
});

export function evidenceQuality(matches, { exhaustive = false } = {}) {
  const literal = matches.filter(m => ['exact', 'normalized_exact'].includes(m.matchType));
  const hashes = new Set(literal.map(m => m.sha256).filter(value => /^[a-f0-9]{64}$/i.test(value ?? '')));
  return {
    state: literal.length ? hashes.size > 1 ? 'corroborated_sources' : literal.some(m => m.source === 'ocr') ? 'ocr_literal' : 'extracted_literal'
      : matches.length ? 'candidate_requires_confirmation' : exhaustive ? 'no_match_in_processed_sources' : 'insufficient_evidence',
    coverageComplete: exhaustive, independentKnownSources: hashes.size,
    literalObserved: literal.some(m => m.matchType === 'exact'), normalizationApplied: literal.some(m => m.matchType === 'normalized_exact'),
    visualVerification: 'not_performed', physicalVerification: false,
  };
}
