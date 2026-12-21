import './runlySite.css'

/**
 * Wraps rendered site content (public page, template preview) so it gets the
 * runly theme bridge and the link/button interaction states from runlySite.css.
 * `headingWeight` is the theme's global heading weight (see siteTheme.js).
 */
export function RunlySiteFrame({ children, headingWeight = null }) {
  return <div className="runly-site" style={headingWeight ? { '--runly-heading-weight': headingWeight } : undefined}>{children}</div>
}
