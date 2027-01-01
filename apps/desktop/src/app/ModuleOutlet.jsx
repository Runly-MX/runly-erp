import { hasBuiltInModule, isPathAllowedByNavigation, resolveScreen } from './module-screen-resolver.js';
import { lazy, Suspense, useEffect, useMemo } from "react";
import { PosOperatingScope } from "../modules/runly.pos/components/PosThemeScope.jsx";
import { useParams, useNavigate, useLocation, Navigate } from "react-router-dom";
import { findModuleByKey, resolveModuleAliasPath } from '@runly/core';
import { Badge, NotFoundState, Skeleton } from "@runly/ui";
import { Compass, Layers } from "lucide-react";
import { BlueprintCrudScreen } from "../shell/BlueprintCrudScreen.jsx";
import { useRuntimeModules } from "./useRuntimeModules";
import { isModuleAvailable } from "../lib/runtimeModules";
import { AA_FOREGROUND_MODULES, applyBrandTheme } from "../lib/brandTheme.js";
import { moduleRootRedirect } from "./moduleRootRedirect.js";
import { useBrandingStore } from "../stores/branding.js";
import { TRASH_SUBPATH } from "../shell/trash/useTrashProviders.js";

const TrashScreen = lazy(() => import("../shell/trash/TrashScreen.jsx").then((m) => ({ default: m.TrashScreen })));

// Caja, Comandero (incl. /mesa/:id) and Cocina: the full-screen POS counter (not Caja's historial).
const POS_OPERATING_PATH = /^\/pos\/(caja|cocina|comandero(\/mesa\/[^/]+)?)\/?$/;

const SCREEN_MAP = {
  'runly.studio:/': lazy(() => import('../modules/runly.studio/screens/StudioScreen.jsx')),
  "runly.core:/modules": lazy(
    () => import("../modules/runly.core/screens/ModuleCatalog.jsx"),
  ),
  "runly.core:/settings": lazy(
    () => import("../modules/runly.core/screens/InstanceSettings.jsx"),
  ),
  "runly.core:/settings/smtp": lazy(
    () => import("../modules/runly.core/screens/SmtpSettingsScreen.jsx"),
  ),
  "runly.core:/settings/webpush": lazy(
    () => import("../modules/runly.core/screens/WebPushSettingsScreen.jsx"),
  ),
  "runly.core:/settings/ai": lazy(
    () => import("../modules/runly.core/screens/AiSettingsScreen.jsx"),
  ),
  "runly.core:/settings/ocr": lazy(
    () => import("../modules/runly.core/screens/OcrSettingsScreen.jsx"),
  ),
  "runly.automations:/": lazy(
    () => import("../modules/runly.automations/screens/AutomationsList.jsx"),
  ),
  "runly.automations:/:key": lazy(
    () => import("../modules/runly.automations/screens/AutomationEditor.jsx"),
  ),
  // Automatizaciones used to live inside Runly Core: old links keep working.
  "runly.core:/automations": lazy(
    () => import("../modules/runly.automations/screens/LegacyAutomationsRedirect.jsx"),
  ),
  "runly.core:/automations/:key": lazy(
    () => import("../modules/runly.automations/screens/LegacyAutomationsRedirect.jsx"),
  ),
  "runly.core:/module-builder": lazy(
    () => import("../modules/runly.core/screens/ModuleBuilder.jsx"),
  ),
  "runly.core:/module-builder/:id": lazy(
    () => import("../modules/runly.core/screens/ModuleBuilderEditor.jsx"),
  ),
  "runly.company:/": lazy(
    () => import("../modules/runly.company/screens/CompanyOverview.jsx"),
  ),
  "runly.company:/company": lazy(
    () => import("../modules/runly.company/screens/CompanyProfile.jsx"),
  ),
  "runly.company:/company/address": lazy(
    () => import("../modules/runly.company/screens/CompanyAddress.jsx"),
  ),
  "runly.company:/company/branding": lazy(
    () => import("../modules/runly.company/screens/CompanyBranding.jsx"),
  ),
  "runly.company:/company/members": lazy(
    () => import("../modules/runly.company/screens/CompanyMembers.jsx"),
  ),
  "runly.identity:/identity/users": lazy(
    () => import("../modules/runly.identity/screens/UsersScreen.jsx"),
  ),
  "runly.identity:/identity/users/new": lazy(
    () => import("../modules/runly.identity/screens/UserCreateScreen.jsx"),
  ),
  "runly.identity:/identity/users/:id": lazy(
    () => import("../modules/runly.identity/screens/UserDetailScreen.jsx"),
  ),
  "runly.identity:/identity/users/:id/edit": lazy(
    () => import("../modules/runly.identity/screens/UserEditScreen.jsx"),
  ),
  // Cajas conectadas and the receipt moved to the POS: old links keep working.
  "runly.identity:/identity/devices": lazy(
    () => import("../modules/runly.identity/screens/LegacyDevicesRedirect.jsx"),
  ),
  "runly.identity:/identity/receipt": lazy(
    () => import("../modules/runly.identity/screens/LegacyDevicesRedirect.jsx"),
  ),
  "runly.identity:/identity/receipt-designs": lazy(
    () => import("../modules/runly.identity/screens/LegacyDevicesRedirect.jsx"),
  ),
  "runly.identity:/identity/receipt-designs/:id": lazy(
    () => import("../modules/runly.identity/screens/LegacyDevicesRedirect.jsx"),
  ),
  "runly.identity:/identity/roles": lazy(
    () => import("../modules/runly.identity/screens/RolesScreen.jsx"),
  ),
  "runly.identity:/identity/roles/:id": lazy(
    () => import("../modules/runly.identity/screens/RoleEditorScreen.jsx"),
  ),
  "runly.identity:/identity/chat-reports": lazy(
    () => import("../modules/runly.identity/screens/ChatReportsScreen.jsx"),
  ),
  "runly.contacts:/": lazy(
    () => import("../modules/runly.contacts/screens/ContactsScreen.jsx"),
  ),
  "runly.contacts:/contacts": lazy(
    () => import("../modules/runly.contacts/screens/ContactsScreen.jsx"),
  ),
  "runly.contacts:/contacts/new": lazy(
    () => import("../modules/runly.contacts/screens/ContactFormScreen.jsx"),
  ),
  "runly.contacts:/contacts/:id": lazy(
    () => import("../modules/runly.contacts/screens/ContactDetailScreen.jsx"),
  ),
  "runly.contacts:/contacts/:id/edit": lazy(
    () => import("../modules/runly.contacts/screens/ContactFormScreen.jsx"),
  ),
  "runly.files:/": lazy(
    () => import("../modules/runly.files/screens/FilesScreen.jsx"),
  ),
  "runly.files:/files": lazy(
    () => import("../modules/runly.files/screens/FilesScreen.jsx"),
  ),
  "runly.files:/files/:id": lazy(
    () => import("../modules/runly.files/screens/FilesScreen.jsx"),
  ),
  "runly.files:/files/:id/edit": lazy(
    () => import("../modules/runly.files/screens/OfficeEditorScreen.jsx"),
  ),
  "runly.hr:/": lazy(() => import("../modules/runly.hr/screens/HrScreen.jsx")),
  "runly.hr:/hr": lazy(
    () => import("../modules/runly.hr/screens/HrScreen.jsx"),
  ),
  "runly.hr:/hr/employees": lazy(
    () => import("../modules/runly.hr/screens/HrScreen.jsx"),
  ),
  "runly.hr:/hr/employees/:id": lazy(
    () => import("../modules/runly.hr/screens/HrScreen.jsx"),
  ),
  "runly.hr:/hr/org-chart": lazy(
    () => import("../modules/runly.hr/screens/HrScreen.jsx"),
  ),
  "runly.hr:/hr/catalogs": lazy(
    () => import("../modules/runly.hr/screens/HrScreen.jsx"),
  ),
  "runly.identity:/": lazy(
    () => import("../modules/runly.identity/screens/IdentityOverview.jsx"),
  ),
  "runly.ledger:/accounts": lazy(
    () => import("../modules/runly.ledger/screens/AccountsScreen.jsx"),
  ),
  "runly.ledger:/accounts/:id": lazy(
    () => import("../modules/runly.ledger/screens/AccountScreen.jsx"),
  ),
  "runly.ledger:/accounts/:id/import": lazy(
    () => import("../modules/runly.ledger/screens/ImportWizard.jsx"),
  ),
  "runly.ledger:/import-ai": lazy(
    () => import("../modules/runly.ledger/screens/AiImportScreen.jsx"),
  ),
  "runly.ledger:/groups": lazy(
    () => import("../modules/runly.ledger/screens/GroupsScreen.jsx"),
  ),
  "runly.ledger:/groups/:id": lazy(
    () => import("../modules/runly.ledger/screens/GroupScreen.jsx"),
  ),
  "runly.ledger:/memberships": lazy(
    () => import("../modules/runly.ledger/screens/MembershipsScreen.jsx"),
  ),
  "runly.ledger:/categories": lazy(
    () => import("../modules/runly.ledger/screens/CategoriesScreen.jsx"),
  ),
  "runly.ledger:/categories/:id": lazy(
    () => import("../modules/runly.ledger/screens/CategoriesScreen.jsx"),
  ),
  "runly.ledger:/types": lazy(
    () => import("../modules/runly.ledger/screens/TypesScreen.jsx"),
  ),
  "runly.ledger:/types/:id": lazy(
    () => import("../modules/runly.ledger/screens/TypesScreen.jsx"),
  ),
  // runly.pfm screens
  "runly.pfm:/overview": lazy(
    () => import("../modules/runly.pfm/screens/OverviewScreen.jsx"),
  ),
  "runly.pfm:/wallets": lazy(
    () => import("../modules/runly.pfm/screens/WalletsScreen.jsx"),
  ),
  "runly.pfm:/wallets/:id": lazy(
    () => import("../modules/runly.pfm/screens/WalletDetailScreen.jsx"),
  ),
  "runly.pfm:/recurring": lazy(
    () => import("../modules/runly.pfm/screens/RecurringScreen.jsx"),
  ),
  "runly.pfm:/receipts": lazy(
    () => import("../modules/runly.pfm/screens/ReceiptsScreen.jsx"),
  ),
  "runly.pfm:/categories": lazy(
    () => import("../modules/runly.pfm/screens/CategoriesScreen.jsx"),
  ),
  "runly.pfm:/budgets": lazy(
    () => import("../modules/runly.pfm/screens/BudgetsScreen.jsx"),
  ),
  // runly.fleet custom screens
  "runly.fleet:/summary": lazy(
    () => import("../modules/runly.fleet/screens/FleetSummaryScreen.jsx"),
  ),
  "runly.fleet:/logbook": lazy(
    () => import("../modules/runly.fleet/screens/LogbookScreen.jsx"),
  ),
  "runly.fleet:/vehicles": lazy(
    () => import("../modules/runly.fleet/screens/VehiclesScreen.jsx"),
  ),
  "runly.fleet:/vehicles/:id": lazy(
    () => import("../modules/runly.fleet/screens/VehiclesScreen.jsx"),
  ),
  "runly.fleet:/drivers": lazy(
    () => import("../modules/runly.fleet/screens/DriversScreen.jsx"),
  ),
  "runly.fleet:/drivers/:id": lazy(
    () => import("../modules/runly.fleet/screens/DriversScreen.jsx"),
  ),
  "runly.fleet:/insurance": lazy(
    () => import("../modules/runly.fleet/screens/InsuranceScreen.jsx"),
  ),
  "runly.fleet:/insurance/:id": lazy(
    () => import("../modules/runly.fleet/screens/InsuranceScreen.jsx"),
  ),
  "runly.fleet:/reports/:type": lazy(
    () => import("../modules/runly.fleet/screens/ReportsScreen.jsx"),
  ),
  "runly.fleet:/reports/:type/new": lazy(
    () => import("../modules/runly.fleet/screens/ReportFormPage.jsx"),
  ),
  "runly.fleet:/reports/:id": lazy(
    () => import("../modules/runly.fleet/screens/ReportDetailScreen.jsx"),
  ),
  "runly.fleet:/catalogs/:section": lazy(
    () => import("../modules/runly.fleet/screens/CatalogsScreen.jsx"),
  ),
  "runly.website:/sites": lazy(
    () => import("../modules/runly.website/screens/sites/SitesRouter.jsx"),
  ),
  "runly.website:/legacy/pages": lazy(
    () => import("../modules/runly.website/screens/sites/SitesRouter.jsx").then((m) => ({ default: m.LegacyPagesRedirect })),
  ),
  "runly.website:/legacy/settings": lazy(
    () => import("../modules/runly.website/screens/sites/SitesRouter.jsx").then((m) => ({ default: m.LegacySettingsRedirect })),
  ),
  "runly.website:/templates": lazy(
    () => import("../modules/runly.website/screens/WebsiteTemplatesScreen.jsx"),
  ),
  "runly.website:/templates/:id/detail": lazy(
    () => import("../modules/runly.website/screens/WebsiteTemplateDetailScreen.jsx"),
  ),
  "runly.website:/templates/:id/preview": lazy(
    () => import("../modules/runly.website/screens/TemplatePreviewScreen.jsx"),
  ),
  // Old editor links redirect to the admin route /sites/:siteId/pages/:id/editor.
  "runly.website:/pages/:id/editor": lazy(
    () => import("../modules/runly.website/screens/sites/SitesRouter.jsx").then((m) => ({ default: m.LegacyEditorRedirect })),
  ),
  "runly.website:/theme": lazy(
    () => import("../modules/runly.website/screens/WebsiteThemeScreen.jsx"),
  ),
  "runly.website:/menus": lazy(
    () => import("../modules/runly.website/screens/WebsiteMenusScreen.jsx"),
  ),
  "runly.website:/blog": lazy(
    () => import("../modules/runly.website/screens/WebsiteBlogScreen.jsx"),
  ),
  "runly.website:/blog/:id/editor": lazy(
    () =>
      import("../modules/runly.website/screens/WebsiteBlogPostEditorScreen.jsx"),
  ),
  "runly.website:/forms": lazy(
    () => import("../modules/runly.website/screens/WebsiteFormsScreen.jsx"),
  ),
  "runly.website:/settings/legacy": lazy(
    () => import("../modules/runly.website/screens/WebsiteSettingsScreen.jsx"),
  ),
  "runly.website:/payments": lazy(
    () => import("../modules/runly.website/screens/WebsitePaymentsScreen.jsx"),
  ),
  "runly.growth:/": lazy(
    () => import("../modules/runly.growth/screens/GrowthAnalyticsScreen.jsx"),
  ),
  "runly.growth:/leads": lazy(
    () => import("../modules/runly.growth/screens/GrowthLeadsScreen.jsx"),
  ),
  "runly.growth:/leads/:id": lazy(
    () => import("../modules/runly.growth/screens/GrowthLeadDetailScreen.jsx"),
  ),
  "runly.growth:/sites": lazy(
    () => import("../modules/runly.growth/screens/GrowthPropertiesScreen.jsx"),
  ),
  "runly.growth:/monitors": lazy(
    () => import("../modules/runly.growth/screens/GrowthMonitorsScreen.jsx"),
  ),
  "runly.growth:/forms": lazy(
    () => import("../modules/runly.growth/screens/GrowthFormsScreen.jsx"),
  ),
  "runly.documents:/templates": lazy(
    () => import("../modules/runly.documents/screens/DocumentTemplatesScreen.jsx"),
  ),
  "runly.documents:/generated": lazy(
    () => import("../modules/runly.documents/screens/GeneratedDocumentsScreen.jsx"),
  ),
  "runly.calendar:/calendar": lazy(
    () => import("../modules/runly.calendar/screens/CalendarScreen.jsx"),
  ),
  "runly.calendar:/": lazy(
    () => import("../modules/runly.calendar/screens/CalendarScreen.jsx"),
  ),
  // runly.projects
  "runly.projects:/": lazy(
    () => import("../modules/runly.projects/screens/ProjectsScreen.jsx"),
  ),
  // runly.attendance
  "runly.attendance:/": lazy(() => import("../modules/runly.attendance/screens/AttendanceSummary.jsx")),
  "runly.attendance:/people": lazy(() => import("../modules/runly.attendance/screens/AttendancePeople.jsx")),
  "runly.attendance:/punches": lazy(() => import("../modules/runly.attendance/screens/AttendancePunches.jsx")),
  "runly.attendance:/kiosks": lazy(() => import("../modules/runly.attendance/screens/AttendanceKiosks.jsx")),
  "runly.attendance:/requests": lazy(() => import("../modules/runly.attendance/screens/AttendanceRequests.jsx")),
  "runly.attendance:/reports": lazy(() => import("../modules/runly.attendance/screens/AttendanceReports.jsx")),
  "runly.attendance:/setup": lazy(() => import("../modules/runly.attendance/screens/AttendanceSetup.jsx")),
  "runly.canvas:/": lazy(
    () => import("../modules/runly.canvas/screens/CanvasHome.jsx"),
  ),
  "runly.canvas:/:boardId": lazy(
    () => import("../modules/runly.canvas/screens/BoardEditor.jsx"),
  ),
  // runly.lms
  "runly.bookings:/": lazy(() => import("../modules/runly.bookings/screens/BookingsHome.jsx")),
  "runly.bookings:/spaces/:spaceId": lazy(() => import("../modules/runly.bookings/screens/BookingsSpace.jsx")),
  "runly.bookings:/agenda": lazy(() => import("../modules/runly.bookings/screens/BookingsAgenda.jsx")),
  "runly.bookings:/reservations": lazy(() => import("../modules/runly.bookings/screens/BookingsReservations.jsx")),
  "runly.bookings:/resources": lazy(() => import("../modules/runly.bookings/screens/BookingsResources.jsx")),
  "runly.bookings:/rooms": lazy(() => import("../modules/runly.bookings/screens/BookingsRooms.jsx")),
  "runly.ticketing:/": lazy(() => import("../modules/runly.ticketing/screens/TicketingEvents.jsx")),
  "runly.ticketing:/events/:eventId": lazy(() => import("../modules/runly.ticketing/screens/TicketingEvent.jsx")),
  "runly.ticketing:/checkin": lazy(() => import("../modules/runly.ticketing/screens/TicketingCheckin.jsx")),
  "runly.lms:/": lazy(() => import("../modules/runly.lms/screens/LmsHome.jsx")),
  "runly.lms:/courses": lazy(() => import("../modules/runly.lms/screens/LmsCourses.jsx")),
  "runly.lms:/courses/:courseId": lazy(() => import("../modules/runly.lms/screens/LmsCourseEditor.jsx")),
  "runly.lms:/courses/:courseId/lessons/:lessonId": lazy(() => import("../modules/runly.lms/screens/LmsLessonEditor.jsx")),
  "runly.lms:/learn/:courseId": lazy(() => import("../modules/runly.lms/screens/LmsPlayer.jsx")),
  "runly.lms:/course/:courseId": lazy(() => import("../modules/runly.lms/screens/LmsCoursePage.jsx")),
  "runly.lms:/assessments": lazy(() => import("../modules/runly.lms/screens/LmsAssessments.jsx")),
  "runly.lms:/assessments/:assessmentId": lazy(() => import("../modules/runly.lms/screens/LmsAssessmentEditor.jsx")),
  "runly.lms:/assessments/:assessmentId/activities/:activityId": lazy(() => import("../modules/runly.lms/screens/LmsAssessmentActivityEditor.jsx")),
  "runly.lms:/evaluate/:assessmentId": lazy(() => import("../modules/runly.lms/screens/LmsAssessmentRunner.jsx")),
  "runly.lms:/review": lazy(() => import("../modules/runly.lms/screens/LmsReview.jsx")),
  "runly.lms:/results": lazy(() => import("../modules/runly.lms/screens/LmsResults.jsx")),
  "runly.lms:/results/:assessmentId": lazy(() => import("../modules/runly.lms/screens/LmsAssessmentResults.jsx")),
  "runly.lms:/results/:assessmentId/sessions/:sessionId": lazy(() => import("../modules/runly.lms/screens/LmsCandidateRecord.jsx")),
  "runly.lms:/certificates": lazy(() => import("../modules/runly.lms/screens/LmsCertificates.jsx")),
  // Office (Collabora) editor for LMS submission files and certificate templates.
  "runly.lms:/files/:id/edit": lazy(() => import("../modules/runly.files/screens/OfficeEditorScreen.jsx")),
  // runly.chat
  "runly.chat:/": lazy(
    () => import("../modules/runly.chat/screens/ChatScreen.jsx").then((m) => ({ default: m.ChatScreen })),
  ),
  "runly.chat:/chat/inbox": lazy(
    () => import("../modules/runly.chat/screens/ChatScreen.jsx").then((m) => ({ default: m.ChatScreen })),
  ),
  "runly.chat:/chat/external": lazy(
    () => import("../modules/runly.chat/screens/ExternalInboxScreen.jsx").then((m) => ({ default: m.ExternalInboxScreen })),
  ),
  "runly.chat:/chat/attachment/:id/edit": lazy(
    () => import("../modules/runly.chat/screens/ChatOfficeEditorScreen.jsx"),
  ),
  "runly.chat:/chat/templates": lazy(
    () => import("../modules/runly.chat/screens/ChatTemplatesScreen.jsx").then((m) => ({ default: m.ChatTemplatesScreen })),
  ),
  "runly.catalog:/": lazy(
    () => import("../modules/runly.catalog/screens/CatalogProductsScreen.jsx"),
  ),
  "runly.catalog:/categories": lazy(
    () =>
      import("../modules/runly.catalog/screens/CatalogCategoriesScreen.jsx"),
  ),
  "runly.pos:/pos/cotizaciones": lazy(
    () => import("../modules/runly.pos/screens/PosQuotesScreen.jsx"),
  ),
  "runly.catalog:/pricing": lazy(
    () => import("../modules/runly.catalog/screens/CatalogPricingScreen.jsx"),
  ),
  "runly.catalog:/inventory": lazy(
    () => import("../modules/runly.catalog/screens/CatalogInventoryScreen.jsx"),
  ),
  "runly.catalog:/:id": lazy(
    () =>
      import("../modules/runly.catalog/screens/CatalogProductDetailScreen.jsx"),
  ),
  "runly.pos:/": lazy(
    () => import("../modules/runly.pos/screens/PosHomeRedirect.jsx"),
  ),
  "runly.pos:/pos/terminal": lazy(
    () => import("../modules/runly.pos/retail/LegacyTerminalEntry.jsx"),
  ),
  "runly.pos:/pos/tables": lazy(
    () => import("../modules/runly.pos/restaurant/RestaurantTablesScreen.jsx"),
  ),
  "runly.pos:/pos/floor-planner": lazy(
    () => import("../modules/runly.pos/screens/PosFloorPlannerScreen.jsx"),
  ),
  "runly.pos:/pos/stations": lazy(
    () => import("../modules/runly.pos/screens/PosStationsScreen.jsx"),
  ),
  "runly.pos:/pos/clientes": lazy(
    () => import("../modules/runly.pos/screens/PosCustomersScreen.jsx"),
  ),
  "runly.pos:/pos/conciliacion": lazy(
    () => import("../modules/runly.pos/screens/PosReconciliationScreen.jsx"),
  ),
  "runly.pos:/pos/analitica": lazy(
    () => import("../modules/runly.pos/screens/PosAnalyticsScreen.jsx"),
  ),
  "runly.pos:/pos/orders": lazy(
    () => import("../modules/runly.pos/screens/PosOrdersScreen.jsx"),
  ),
  "runly.pos:/pos/sessions": lazy(
    () => import("../modules/runly.pos/screens/PosSessionsScreen.jsx"),
  ),
  "runly.pos:/pos/settings": lazy(
    () => import("../modules/runly.pos/screens/PosSettingsScreen.jsx"),
  ),
  "runly.pos:/pos/caja": lazy(
    () => import("../modules/runly.pos/screens/CajaScreen.jsx"),
  ),
  "runly.pos:/pos/caja/historial": lazy(
    () => import("../modules/runly.pos/screens/PosSessionsScreen.jsx"),
  ),
  "runly.pos:/pos/admin/planos": lazy(
    () => import("../modules/runly.pos/screens/PosFloorPlannerScreen.jsx"),
  ),
  "runly.pos:/pos/cajas-conectadas": lazy(
    () => import("../modules/runly.identity/screens/DevicesScreen.jsx"),
  ),
  "runly.pos:/pos/admin/comprobante": lazy(
    () => import("../modules/runly.identity/screens/devices/ReceiptScreen.jsx"),
  ),
  "runly.pos:/pos/admin/comprobante/disenos": lazy(
    () => import("../modules/runly.identity/screens/receipt-designer/ReceiptDesignsScreen.jsx"),
  ),
  "runly.pos:/pos/admin/comprobante/disenos/:id": lazy(
    () => import("../modules/runly.identity/screens/receipt-designer/ReceiptDesignerScreen.jsx"),
  ),
  "runly.pos:/pos/reservas": lazy(
    () => import("../modules/runly.pos/screens/PosReservationsScreen.jsx"),
  ),
  "runly.pos:/pos/citas": lazy(
    () => import("../modules/runly.pos/screens/PosAppointmentsScreen.jsx"),
  ),
  "runly.pos:/pos/comandero": lazy(
    () => import("../modules/runly.pos/screens/ComanderoScreen.jsx"),
  ),
  "runly.pos:/pos/comandero/mesa/:tableId": lazy(
    () => import("../modules/runly.pos/restaurant/RestaurantOrderScreen.jsx"),
  ),
  "runly.pos:/pos/cocina": lazy(
    () => import("../modules/runly.pos/screens/CocinaScreen.jsx"),
  ),
  "runly.pos:/pos/admin": lazy(
    () => import("../modules/runly.pos/screens/PosAdminScreen.jsx"),
  ),
  "runly.activity:/": lazy(
    () => import("../modules/runly.activity/ActivityFeedScreen.jsx"),
  ),
  "runly.notifications:/": lazy(
    () =>
      import(
        "../modules/runly.notifications/NotificationsInboxScreen.jsx"
      ),
  ),
  "runly.notifications:/settings": lazy(
    () =>
      import(
        "../modules/runly.notifications/NotificationSettingsScreen.jsx"
      ),
  ),
  // runly.notes
  "runly.notes:/": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  "runly.notes:/notes": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  "runly.notes:/notes/recent": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  "runly.notes:/notes/shared": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  "runly.notes:/notes/archive": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  "runly.notes:/notes/trash": lazy(() => import("../modules/runly.notes/NotesScreen.jsx")),
  // runly.inventory
  "runly.inventory:/": lazy(
    () => import("../modules/runly.inventory/screens/InventoryScreen.jsx"),
  ),
  "runly.inventory:/inventory": lazy(
    () => import("../modules/runly.inventory/screens/InventoryScreen.jsx"),
  ),
  "runly.inventory:/inventory/new": lazy(
    () => import("../modules/runly.inventory/screens/InventoryItemForm.jsx"),
  ),
  "runly.inventory:/inventory/intake": lazy(
    () => import("../modules/runly.inventory/screens/InventoryIntakeScreen.jsx"),
  ),
  "runly.inventory:/inventory/:id": lazy(
    () => import("../modules/runly.inventory/screens/InventoryItemDetail.jsx"),
  ),
  // Conexiones of connectable core modules (shell/connections/ModuleConnectionsScreen.jsx).
  "runly.inventory:/inventory/connections": lazy(() => import("../shell/connections/ModuleConnectionsScreen.jsx")),
  "runly.contacts:/contacts/connections": lazy(() => import("../shell/connections/ModuleConnectionsScreen.jsx")),
  "runly.hr:/hr/connections": lazy(() => import("../shell/connections/ModuleConnectionsScreen.jsx")),
  "runly.projects:/connections": lazy(() => import("../shell/connections/ModuleConnectionsScreen.jsx")),
  "runly.inventory:/inventory/media": lazy(
    () => import("../modules/runly.inventory/screens/InventoryMediaScreen.jsx"),
  ),
  "runly.inventory:/inventory/map": lazy(
    () => import("../modules/runly.inventory/screens/InventoryMapScreen.jsx"),
  ),
  "runly.inventory:/inventory/catalogs": lazy(
    () => import("../modules/runly.inventory/screens/InventoryCatalogsScreen.jsx"),
  ),
  "runly.inventory:/inventory/assignments": lazy(
    () => import("../modules/runly.inventory/screens/InventoryAssignmentsScreen.jsx"),
  ),
  "runly.inventory:/inventory/custodies": lazy(
    () => import("../modules/runly.inventory/screens/InventoryCustodyScreen.jsx"),
  ),
  "runly.inventory:/inventory/custodies/:id": lazy(
    () => import("../modules/runly.inventory/screens/InventoryCustodyDetailScreen.jsx"),
  ),
  "runly.inventory:/inventory/labels": lazy(
    () => import("../modules/runly.inventory/screens/InventoryLabelsScreen.jsx"),
  ),
  "runly.inventory:/inventory/scan": lazy(
    () => import("../modules/runly.inventory/screens/InventoryScanScreen.jsx"),
  ),
  "runly.inventory:/inventory/areas": lazy(
    () => import("../modules/runly.inventory/screens/InventoryAreasScreen.jsx"),
  ),
  "runly.inventory:/inventory/deregistrations": lazy(
    () => import("../modules/runly.inventory/screens/InventoryDeregistrationsScreen.jsx"),
  ),
  "runly.inventory:/inventory/summary": lazy(
    () => import("../modules/runly.inventory/screens/InventorySummaryScreen.jsx"),
  ),
  // runly.purchases: one screen per role; module-screen-resolver maps each
  // section path (orders, invoices, requests, receipts, cases, payments) to it.
  "runly.purchases:/": lazy(
    () => import("../modules/runly.purchases/screens/PurchasesDashboard.jsx"),
  ),
  "runly.purchases:/purchases": lazy(
    () => import("../modules/runly.purchases/screens/PurchasesDashboard.jsx"),
  ),
  "runly.purchases:/purchases/list": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseDocumentList.jsx"),
  ),
  "runly.purchases:/purchases/new": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseDocumentEditor.jsx"),
  ),
  "runly.purchases:/purchases/:id": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseDocumentDetail.jsx"),
  ),
  "runly.purchases:/purchases/approvals": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseApprovalsScreen.jsx"),
  ),
  "runly.purchases:/purchases/suppliers": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseSuppliersScreen.jsx"),
  ),
  "runly.purchases:/purchases/suppliers/:id": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseSupplierDetail.jsx"),
  ),
  "runly.purchases:/purchases/settings": lazy(
    () => import("../modules/runly.purchases/screens/PurchaseSettingsScreen.jsx"),
  ),
};

function LoadingFallback() {
  return (
    <div className="p-6 space-y-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="h-4 w-64" />
      <div className="grid grid-cols-3 gap-4 mt-8">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}

function ModulePlaceholder({ module }) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60dvh] gap-6 px-6 text-center">
      <div
        className="h-20 w-20 rounded-2xl flex items-center justify-center"
        style={{ backgroundColor: `${module.color}20` }}
      >
        <Layers size={36} style={{ color: module.color }} />
      </div>
      <div className="space-y-2 max-w-sm">
        <h1 className="text-3xl font-semibold text-[hsl(var(--foreground))]">
          {module.name}
        </h1>
        {module.summary && (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {module.summary}
          </p>
        )}
        <div className="pt-1">
          <Badge variant="secondary">Módulo en desarrollo</Badge>
        </div>
      </div>
      {module.navigation && module.navigation.length > 0 && (
        <div className="flex flex-wrap gap-2 justify-center">
          {module.navigation.map((nav) => (
            <span
              key={nav.path}
              className="px-3 py-1 rounded-full text-xs border border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))]"
            >
              {nav.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function unavailableMessage(module) {
  if (!module) return "El módulo no está disponible.";
  if (module.status === "DISABLED") {
    return `El módulo ${module.name} está deshabilitado.`;
  }
  if (module.status === "UNINSTALLED") {
    return `El módulo ${module.name} está desinstalado.`;
  }
  return `El módulo ${module.name} no está disponible.`;
}

export function ModuleOutlet() {
  const { moduleKey: requestedModuleKey, "*": wildcard } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { moduleMap, isLoading, isPending, isError, error } =
    useRuntimeModules();

  const module = findModuleByKey(moduleMap, requestedModuleKey) ?? null;
  const moduleKey = module?.key ?? requestedModuleKey;
  const companyPrimaryColor = useBrandingStore((s) => s.branding?.primaryColor);
  const subPath = useMemo(() => {
    if (!wildcard) return "/";
    return `/${wildcard}`;
  }, [wildcard]);

  useEffect(() => {
    if (isLoading || !module) return;

    const color = module?.color ?? "var(--brand-primary)";
    document.documentElement.style.setProperty("--module-accent", color);

    if (module?.color?.startsWith("#")) {
      applyBrandTheme(module.color, { strictContrast: AA_FOREGROUND_MODULES.has(module.key) });
    }

    return () => {
      document.documentElement.style.removeProperty("--module-accent");
      applyBrandTheme(companyPrimaryColor);
    };
  }, [isLoading, module, companyPrimaryColor]);

  useEffect(() => {
    if (isLoading || !module) return;
    if (isModuleAvailable(module)) return;

    navigate("/app/m/runly.core/modules", {
      replace: true,
      state: { moduleWarning: unavailableMessage(module) },
    });
  }, [isLoading, module, navigate]);

  useEffect(() => {
    if (isLoading || !module) return;
    // Query string and hash travel with the redirect: deep links such as ?note=<id> must survive it.
    const target = moduleRootRedirect(module, subPath, { search: location.search, hash: location.hash });
    if (target) navigate(target, { replace: true });
  }, [isLoading, module, subPath, location.search, location.hash, navigate]);

  if (isLoading || isPending) return <LoadingFallback />;

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60dvh] gap-4 text-center px-6">
        <p className="text-lg font-semibold text-[hsl(var(--foreground))]">
          No se pudo cargar el módulo
        </p>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {error instanceof Error && error.message
            ? error.message
            : "Hubo un problema consultando los módulos en runtime."}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="text-sm hover:underline cursor-pointer"
          style={{ color: "var(--brand-primary)" }}
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!module) {
    if (hasBuiltInModule(SCREEN_MAP, moduleKey)) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60dvh] gap-4 text-center px-6">
          <p className="text-lg font-semibold text-[hsl(var(--foreground))]">
            Acceso restringido
          </p>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            No tienes permisos para acceder a este módulo.
          </p>
          <button
            type="button"
            onClick={() => navigate("/app/home")}
            className="text-sm hover:underline cursor-pointer"
            style={{ color: "var(--brand-primary)" }}
          >
            Volver al inicio
          </button>
        </div>
      );
    }
    return (
      <NotFoundState
        icon={Compass}
        title="Esta página no existe"
        description="La dirección no corresponde a ningún módulo instalado. Puede que el enlace esté incompleto o que el módulo se haya desinstalado."
        detail={moduleKey}
        back={{ label: "Volver", onClick: () => navigate(-1) }}
        home={{ label: "Ir al inicio", onClick: () => navigate("/app/home") }}
      />
    );
  }

  if (!isModuleAvailable(module)) {
    return null;
  }
  // Shell-level "Desactivados" of every module (it is not in the manifest's
  // navigation; the API checks permissions per provider).
  if (subPath === TRASH_SUBPATH && requestedModuleKey === moduleKey) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <TrashScreen moduleKey={moduleKey} moduleName={module.name} />
      </Suspense>
    );
  }
  if (!isPathAllowedByNavigation(module, subPath)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60dvh] gap-4 text-center px-6">
        <p className="text-lg font-semibold text-[hsl(var(--foreground))]">
          Acceso restringido
        </p>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          No tienes permisos para abrir esta sección.
        </p>
        <button
          type="button"
          onClick={() => navigate("/app/home")}
          className="text-sm hover:underline cursor-pointer"
          style={{ color: "var(--brand-primary)" }}
        >
          Volver al inicio
        </button>
      </div>
    );
  }

  if (requestedModuleKey !== moduleKey) {
    return <Navigate replace to={`${resolveModuleAliasPath(moduleMap, location.pathname)}${location.search}${location.hash}`} />;
  }

  const Screen = resolveScreen(SCREEN_MAP, moduleKey, subPath, BlueprintCrudScreen);
  const content = (
    <Suspense fallback={<LoadingFallback />}>
      {Screen ? <Screen /> : <ModulePlaceholder module={module} />}
    </Suspense>
  );
  // The POS operating screens fill the height and offer full screen; the look of every POS section comes with its rail.
  return moduleKey === "runly.pos" && POS_OPERATING_PATH.test(subPath) ? <PosOperatingScope>{content}</PosOperatingScope> : content;
}
