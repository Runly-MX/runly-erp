import { useCallback, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

export function crudPath(basePath, mode, recordId) {
  if (mode === 'create') return `${basePath}/new`
  if (mode === 'detail' && recordId) return `${basePath}/${recordId}`
  if (mode === 'edit' && recordId) return `${basePath}/${recordId}/edit`
  return basePath
}

// null = stay. Push so Back returns to the list; leaving a form replaces it so Back never reopens a saved one.
export function crudNavigation(currentPath, targetPath) {
  if (!targetPath || targetPath === currentPath) return null
  return { replace: /\/(new|edit)\/?$/.test(currentPath) }
}

export function useCrudNavigate() {
  const navigate = useNavigate()
  const pathnameRef = useRef('')
  pathnameRef.current = useLocation().pathname
  return useCallback((targetPath, { replace = false } = {}) => {
    const options = crudNavigation(pathnameRef.current, targetPath)
    if (options) navigate(targetPath, { replace: replace || options.replace })
  }, [navigate])
}

export function useCrudRoute(basePath) {
  const go = useCrudNavigate()
  const handleNavigate = useCallback(({ mode, recordId, replace }) => go(crudPath(basePath, mode, recordId), { replace }), [basePath, go])
  const recordHref = useCallback((id) => `${basePath}/${id}`, [basePath])
  return { handleNavigate, recordHref }
}
