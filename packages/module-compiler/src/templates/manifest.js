import { customEventNames } from '../custom-events.js'
import { requiredFeatures } from '../features.js'
import { toPascal, moduleSlug, entityRouteBase, permKey, toKebab } from './helpers.js'
import { dashboardFileName } from './dashboard.js'
import { kanbanFileName } from './kanban.js'
import { composedFileName } from '../pages.js'
import { recordsViewFileName } from './records-view.js'
import { isRecordsViewKind } from '../records-views.js'
import { generatePublicResources, publicLinkViewFile } from '../public-links.js'
import { manifestConnections } from '../connections.js'
import { manifestDocumentKinds } from '../document-kinds.js'
import { manifestHomeWidgets } from '../home-widgets.js'
import { automationConsumes, automationEventKeys, automationSchedules } from '../automations.js'

export function generateManifest(config) {
  const slug = moduleSlug(config.key)
  const version = config.version || '0.1.0'
  const description = config.description || ''
  const entities = config.entities

  const modelPaths = entities
    .map((e) => `  './models/${e.name}.model.js',`)
    .join('\n')

  const viewPaths = entities
    .flatMap((e) => [
      `  './views/${e.name}.table.js',`,
      `  './views/${e.name}.form.js',`,
      `  './views/${e.name}.detail.js',`,
      `  './views/${e.name}.page.js',`,
    ])
    .concat(config.preset === 'crud-custom' ? [`  './views/dashboard.custom.js',`] : [])
    .concat((config.views ?? []).filter((view) => view.kind === 'DASHBOARD').map((view) => `  './${dashboardFileName(view)}',`))
    .concat((config.views ?? []).filter((view) => view.kind === 'COMPOSED').map((view) => `  './${composedFileName(view)}',`))
    .concat((config.views ?? []).filter((view) => view.kind === 'KANBAN').map((view) => `  './${kanbanFileName(view)}',`))
    .concat((config.views ?? []).filter((view) => isRecordsViewKind(view.kind)).map((view) => `  './${recordsViewFileName(view)}',`))
    .concat((config.publicLinks ?? []).map((link) => `  './${publicLinkViewFile(link)}',`))
    // Hand-written CUSTOM views kept by the Builder (extensions.js).
    .concat((config.extensions?.views ?? []).map((view) => `  ${JSON.stringify(`./${view.file}`)},`))
    .join('\n')

  const permissions = (config.permissions ?? entities.flatMap((e) => [
      { key: permKey(slug, e.name, 'read'), name: buildPermLabel('Ver', e.label) },
      { key: permKey(slug, e.name, 'create'), name: buildPermLabel('Crear', e.label) },
      { key: permKey(slug, e.name, 'update'), name: buildPermLabel('Editar', e.label) },
      { key: permKey(slug, e.name, 'delete'), name: buildPermLabel('Desactivar', e.label) },
    ]))
    .map((permission) => `  { key: '${permission.key}', name: '${permission.name ?? permission.key}' },`)
    .join('\n')

  const navigation = (config.navigation ?? entities.map((e) => ({
      label: e.labelPlural || e.label + 's',
      path: `/app/m/${config.key}/${slug}-${toKebab(e.name)}s`,
      icon: config.icon,
      permission: permKey(slug, e.name, 'read'),
    })))
    .map((item) => {
      return [
        `  {`,
        `    label: '${item.label}',`,
        `    path: '${item.path}',`,
        `    icon: '${item.icon ?? config.icon}',`,
        `    layout: 'main',`,
        `    permissionKey: '${item.permission ?? item.permissionKey}',`,
        `  },`,
      ].join('\n')
    })
    .concat(
      config.preset === 'crud-custom'
        ? [[
            `  {`,
            `    label: 'Dashboard',`,
            `    path: '/app/m/${config.key}/dashboard',`,
            `    icon: '${config.icon}',`,
            `    layout: 'main',`,
            `    permissionKey: '${permKey(slug, entities[0].name, 'read')}',`,
            `  },`,
          ].join('\n')]
        : []
    )
    .concat((config.extensions?.navigation ?? []).map((item) => [
      `  {`,
      `    label: ${JSON.stringify(item.label)},`,
      `    path: ${JSON.stringify(item.path)},`,
      `    icon: ${JSON.stringify(item.icon ?? config.icon)},`,
      `    layout: 'main',`,
      ...(item.permissionKey ? [`    permissionKey: ${JSON.stringify(item.permissionKey)},`] : []),
      `  },`,
    ].join('\n')))
    .join('\n')

  const ownedModels = entities
    .map((e) => `  '${slug}.${e.name}',`)
    .join('\n')

  const ownedTables = entities
    .map((e) => `  '${slug}_${e.name}',`)
    .join('\n')

  return `import { defineRunlyModule } from '@runly/module-engine'

export default defineRunlyModule({
  key: '${config.key}',
  name: ${JSON.stringify(config.name)},
  version: '${version}',
  kind: 'FEATURE',
  description: ${JSON.stringify(description)},
  icon: '${config.icon}',
  color: '${config.color}',
  pwa: {
    shortName: ${JSON.stringify(config.pwa.shortName)},
    startPath: '${config.pwa.startPath}',
  },
  dependencies: ${JSON.stringify(config.dependencies ?? [{ key: 'runly.core' }])},${requiresBlock(config)}${routePermissionsBlock(config)}
  models: [
${modelPaths}
  ],
  views: [
${viewPaths}
  ],
  lifecycle: {
    installable: true,
    uninstallable: true,
    resettable: true,
    supportsDataPurge: true,
    defaultUninstallPolicy: 'purge-owned-tables',
    ownedModels: [
${ownedModels}
    ],
    ownedTables: [
${ownedTables}
    ],
  },
  permissions: [
${permissions}
  ],
  navigation: [
${navigation}
  ],${config.connections?.length ? `
  connections: ${JSON.stringify(manifestConnections(config), null, 2).replace(/\n/g, '\n  ')},` : ''}${config.documentKinds?.length ? `
  documentKinds: ${JSON.stringify(manifestDocumentKinds(config), null, 2).replace(/\n/g, '\n  ')},` : ''}${config.homeSearch ? `
  homeSearch: ${JSON.stringify(config.homeSearch, null, 2).replace(/\n/g, '\n  ')},` : ''}${config.homeQueries?.length ? `
  homeQueries: ${JSON.stringify(config.homeQueries, null, 2).replace(/\n/g, '\n  ')},` : ''}${config.homeWidgets?.length ? `
  homeWidgets: ${JSON.stringify(manifestHomeWidgets(config), null, 2).replace(/\n/g, '\n  ')},` : ''}${config.publicLinks?.length ? `
  publicResources: ${JSON.stringify(generatePublicResources(config), null, 2).replace(/\n/g, '\n  ')},` : ''}${config.automations?.length ? `
  // Derived from the Builder automations (api/automations.js).
  consumes: ${JSON.stringify(automationConsumes(config))},${automationSchedules(config).length ? `
  schedules: ${JSON.stringify(automationSchedules(config))},` : ''}` : ''}${manifestEvents(config)}
})
`
}

function buildPermLabel(verb, label) {
  return `${verb} ${label.toLowerCase()}`
}

// A runtime without these engine features must refuse the module instead of half-installing it.
function requiresBlock(config) {
  const features = {}
  for (const need of requiredFeatures(config)) features[need.feature] = Math.max(features[need.feature] ?? 0, need.version)
  return Object.keys(features).length ? `
  requires: { engineFeatures: ${JSON.stringify(features)} },` : ''
}

// Composed pages that are not menu entries (route parameters, or reached only from buttons and links) are
// authorized by the shell through routePermissions (the API filters them per person into authorizedRoutes).
function routePermissionsBlock(config) {
  const first = (config.entities ?? [])[0]
  const prefix = `/app/m/${config.key}`
  const inMenu = new Set((config.navigation ?? []).map((item) => item.path))
  const routes = (config.views ?? []).filter((view) => view.kind === 'COMPOSED' && (String(view.schema?.path ?? '').includes('/:') || !inMenu.has(view.schema?.path))).map((view) => ({
    path: view.schema.path.slice(prefix.length) || '/',
    permissions: [view.schema.permissionKey ?? (first ? permKey(moduleSlug(config.key), first.name, 'read') : null)].filter(Boolean),
  }))
  return routes.length ? `
  routePermissions: ${JSON.stringify(routes)},` : ''
}

// Events this module listens to (from its automations) and the ones it declares and emits.
function manifestEvents(config) {
  const subscribes = config.automations?.length ? automationEventKeys(config) : []
  const emits = customEventNames(config)
  if (!subscribes.length && !emits.length) return ''
  return `
  events: { ${[subscribes.length ? `subscribes: ${JSON.stringify(subscribes)}` : '', emits.length ? `emits: ${JSON.stringify(emits)}` : ''].filter(Boolean).join(', ')} },`
}
