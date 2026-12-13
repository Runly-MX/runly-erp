# Runly MCP 2.0 ? Inventario M00

Fecha: 2026-12-12. Instant?nea obtenida instanciando el registro real con un cliente vac?o: no consulta datos ni certifica ejecuci?n de servicios. Fuente: [registry.js](../../apps/api/src/mcp/registry.js).

Lectura conjunta: [auditor?a](RUNLY_MCP_2_0_AUDIT.md) y [arquitectura y plan](RUNLY_MCP_2_0_ARCHITECTURE.md).

Registro: **67 herramientas**, **21 adaptadores**; Inventario se registra adem?s como contrato legado especializado. La visibilidad y ejecuci?n efectivas dependen de scopes, empresa, permisos, recursos y configuraci?n.

## Herramientas registradas

| Herramienta | Scope | Aprobaci?n |
| --- | --- | --- |
| `runly_whoami` | `runly:read` | none |
| `runly_companies_list` | `runly:read` | none |
| `runly_modules_list` | `runly:read` | none |
| `runly_module_schema` | `runly:read` | none |
| `runly_inventory_search` | `inventory:read` | none |
| `runly_inventory_get` | `inventory:read` | none |
| `runly_inventory_catalogs` | `inventory:read` | none |
| `runly_inventory_summary` | `inventory:read` | none |
| `runly_inventory_create_prepare` | `inventory:write` | web-session-explicit |
| `runly_inventory_update_prepare` | `inventory:write` | web-session-explicit |
| `runly_inventory_create_commit` | `inventory:write` | web-session-explicit |
| `runly_inventory_update_commit` | `inventory:write` | web-session-explicit |
| `runly_files_import_prepare` | `files:write` | web-session-explicit |
| `runly_files_import_commit` | `files:write` | web-session-explicit |
| `runly_hr_query` | `hr:read` | none |
| `runly_hr_prepare` | `hr:write` | web-session-explicit |
| `runly_hr_commit` | `hr:write` | web-session-explicit |
| `runly_fleet_query` | `fleet:read` | none |
| `runly_fleet_prepare` | `fleet:write` | web-session-explicit |
| `runly_fleet_commit` | `fleet:write` | web-session-explicit |
| `runly_notes_query` | `notes:read` | none |
| `runly_notes_prepare` | `notes:write` | web-session-explicit |
| `runly_notes_commit` | `notes:write` | web-session-explicit |
| `runly_pfm_query` | `pfm:read` | none |
| `runly_pfm_prepare` | `pfm:write` | web-session-explicit |
| `runly_pfm_commit` | `pfm:write` | web-session-explicit |
| `runly_ledger_query` | `ledger:read` | none |
| `runly_ledger_prepare` | `ledger:write` | web-session-explicit |
| `runly_ledger_commit` | `ledger:write` | web-session-explicit |
| `runly_projects_query` | `projects:read` | none |
| `runly_projects_prepare` | `projects:write` | web-session-explicit |
| `runly_projects_commit` | `projects:write` | web-session-explicit |
| `runly_calendar_query` | `calendar:read` | none |
| `runly_calendar_prepare` | `calendar:write` | web-session-explicit |
| `runly_calendar_commit` | `calendar:write` | web-session-explicit |
| `runly_contacts_query` | `contacts:read` | none |
| `runly_contacts_prepare` | `contacts:write` | web-session-explicit |
| `runly_contacts_commit` | `contacts:write` | web-session-explicit |
| `runly_purchases_query` | `purchases:read` | none |
| `runly_purchases_prepare` | `purchases:write` | web-session-explicit |
| `runly_purchases_commit` | `purchases:write` | web-session-explicit |
| `runly_canvas_query` | `canvas:read` | none |
| `runly_canvas_prepare` | `canvas:write` | web-session-explicit |
| `runly_canvas_commit` | `canvas:write` | web-session-explicit |
| `runly_attendance_query` | `attendance:read` | none |
| `runly_files_query` | `files:read` | none |
| `runly_documents_query` | `documents:read` | none |
| `runly_documents_prepare` | `documents:write` | web-session-explicit |
| `runly_documents_commit` | `documents:write` | web-session-explicit |
| `runly_identity_query` | `identity:read` | none |
| `runly_activity_query` | `activity:read` | none |
| `runly_chat_query` | `chat:read` | none |
| `runly_website_query` | `website:read` | none |
| `runly_website_prepare` | `website:write` | web-session-explicit |
| `runly_website_commit` | `website:write` | web-session-explicit |
| `runly_catalog_query` | `catalog:read` | none |
| `runly_catalog_prepare` | `catalog:write` | web-session-explicit |
| `runly_catalog_commit` | `catalog:write` | web-session-explicit |
| `runly_lms_query` | `lms:read` | none |
| `runly_lms_prepare` | `lms:write` | web-session-explicit |
| `runly_lms_commit` | `lms:write` | web-session-explicit |
| `runly_studio_query` | `studio:read` | none |
| `runly_studio_prepare` | `studio:write` | web-session-explicit |
| `runly_studio_commit` | `studio:write` | web-session-explicit |
| `runly_core_query` | `core:read` | none |
| `runly_core_prepare` | `core:write` | web-session-explicit |
| `runly_core_commit` | `core:write` | web-session-explicit |

## runly.hr

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `hr_employees_search` | Consulta | `hr.employee.read` | ? |
| `hr_employee_detail` | Consulta | `hr.employee.read` | ? |
| `hr_headcount_summary` | Consulta | `hr.employee.read` | ? |
| `hr_users_eligible` | Consulta | `hr.employee.read` | ? |
| `hr_departments` | Consulta | `hr.employee.read` | ? |
| `hr_positions` | Consulta | `hr.employee.read` | ? |
| `hr_employees_page` | Consulta | `hr.employee.read` | ? |
| `hr.employee.create` | Propuesta | `hr.employee.create` | `hr.employee.read` |
| `hr.employee.update` | Propuesta | `hr.employee.update` | `hr.employee.read` |

## runly.fleet

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `fleet_vehicles_search` | Consulta | `fleet.vehicles.read` | ? |
| `fleet_vehicle_detail` | Consulta | `fleet.vehicles.read` | ? |
| `fleet_summary` | Consulta | `fleet.vehicles.read` | ? |
| `fleet_drivers_search` | Consulta | `fleet.drivers.read` | ? |
| `fleet_vehicles_page` | Consulta | `fleet.vehicles.read` | ? |
| `fleet_vehicle_documents` | Consulta | `fleet.vehicles.read` | ? |
| `fleet_reports_page` | Consulta | `fleet.reports.read` | ? |
| `fleet.vehicle.create` | Propuesta | `fleet.vehicles.create` | `fleet.vehicles.read` |
| `fleet.vehicle.update` | Propuesta | `fleet.vehicles.update` | `fleet.vehicles.read` |
| `fleet.insurance.create` | Propuesta | `fleet.insurance.create` | `fleet.insurance.read` |
| `fleet.insurance.update` | Propuesta | `fleet.insurance.update` | `fleet.insurance.read` |

## runly.notes

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `notes_search` | Consulta | `notes.notes.read` | ? |
| `notes_get` | Consulta | `notes.notes.read` | ? |
| `notes_folders` | Consulta | `notes.notes.read` | ? |
| `notes_tags` | Consulta | `notes.notes.read` | ? |
| `notes_page` | Consulta | `notes.notes.read` | ? |
| `notes.note.create` | Propuesta | `notes.notes.create` | `notes.notes.read` |
| `notes.note.rename_move` | Propuesta | `notes.notes.update` | `notes.notes.read` |
| `notes.note.append` | Propuesta | `notes.notes.update` | `notes.notes.read` |

## runly.pfm

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `pfm_overview` | Consulta | `pfm.wallets.read` | ? |
| `pfm_list_wallets` | Consulta | `pfm.wallets.read` | ? |
| `pfm_search_movements` | Consulta | `pfm.movements.read` | ? |
| `pfm_spending_summary` | Consulta | `pfm.movements.read` | ? |
| `pfm_budgets` | Consulta | `pfm.movements.read` | ? |
| `pfm_upcoming` | Consulta | `pfm.movements.read` | ? |
| `pfm_categories` | Consulta | `pfm.categories.read` | ? |
| `pfm_native_movements_page` | Consulta | `pfm.movements.read` | ? |
| `pfm.movement.create` | Propuesta | `pfm.movements.create` | `pfm.movements.read` |
| `pfm.movement.update` | Propuesta | `pfm.movements.update` | `pfm.movements.read` |
| `pfm.budget.create` | Propuesta | `pfm.budgets.manage` | `pfm.wallets.read` |
| `pfm.budget.update` | Propuesta | `pfm.budgets.manage` | `pfm.wallets.read` |

## runly.ledger

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `ledger_accounts` | Consulta | `ledger.accounts.read` | ? |
| `ledger_search_transactions` | Consulta | `ledger.transactions.read` | ? |
| `ledger_summary` | Consulta | `ledger.transactions.read` | ? |
| `ledger_categories` | Consulta | `ledger.categories.read` | ? |
| `ledger_transactions_page` | Consulta | `ledger.transactions.read` | ? |
| `ledger_groups` | Consulta | `ledger.accounts.read` | ? |
| `ledger.transaction.create` | Propuesta | `ledger.transactions.create` | `ledger.transactions.read` |
| `ledger.transaction.update` | Propuesta | `ledger.transactions.update` | `ledger.transactions.read` |

## runly.projects

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `projects_list_tasks` | Consulta | `projects.task.read` | ? |
| `projects_task_summary` | Consulta | `projects.task.read` | ? |
| `projects_list_projects` | Consulta | `projects.project.read` | ? |
| `projects_workload` | Consulta | `projects.task.read` | ? |
| `projects_time_summary` | Consulta | `projects.task.read` | ? |
| `projects_detail` | Consulta | `projects.project.read` | ? |
| `projects_page` | Consulta | `projects.project.read` | ? |
| `projects_task_detail` | Consulta | `projects.task.read` | ? |
| `projects.task.create` | Propuesta | `projects.task.create` | `projects.task.read` |
| `projects.task.update` | Propuesta | `projects.task.update` | `projects.task.read` |
| `projects.time.log` | Propuesta | `projects.task.update` | `projects.task.read` |
| `projects.project.create` | Propuesta | `projects.project.create` | `projects.project.read` |
| `projects.project.update` | Propuesta | `projects.project.update` | `projects.project.read` |

## runly.calendar

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `calendar_list_events` | Consulta | `calendar.events.read` | ? |
| `calendar_summary` | Consulta | `calendar.events.read` | ? |
| `calendar_free_slots` | Consulta | `calendar.events.read` | ? |
| `calendar_calendars` | Consulta | `calendar.calendars.read` | ? |
| `calendar_events_page` | Consulta | `calendar.events.read` | ? |
| `calendar.event.create` | Propuesta | `calendar.events.create` | `calendar.events.read` |
| `calendar.event.update` | Propuesta | `calendar.events.update` | `calendar.events.read` |
| `calendar.event.attendees.add` | Propuesta | `calendar.events.update` | `calendar.events.read` |

## runly.contacts

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `contacts_search` | Consulta | `contacts.contacts.read` | ? |
| `contacts_detail` | Consulta | `contacts.contacts.read` | ? |
| `contacts_summary` | Consulta | `contacts.contacts.read` | ? |
| `contacts.contact.create` | Propuesta | `contacts.contacts.create` | `contacts.contacts.read` |
| `contacts.contact.update` | Propuesta | `contacts.contacts.update` | `contacts.contacts.read` |

## runly.purchases

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `purchases_pending` | Consulta | `purchases.read` | ? |
| `purchases_search_documents` | Consulta | `purchases.read` | ? |
| `purchases_list_approvals` | Consulta | `purchases.approval.decide` | ? |
| `purchases_spend_summary` | Consulta | `purchases.read` | ? |
| `purchases.request.create` | Propuesta | `purchases.request.create` | `purchases.request.read` |
| `purchases.approval.decide` | Propuesta | `purchases.approval.decide` | `purchases.approval.decide` |
| `purchases.documents.import` | Propuesta | `purchases.relation.read` | `purchases.relation.read` |

## runly.canvas

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `canvas_board_types` | Consulta | `canvas.view` | ? |
| `canvas_boards` | Consulta | `canvas.view` | ? |
| `canvas_board_summary` | Consulta | `canvas.view` | ? |
| `canvas_hotspots` | Consulta | `canvas.view` | ? |
| `canvas.board.create` | Propuesta | `canvas.create` | `canvas.view` |
| `canvas.hotspot.update` | Propuesta | `canvas.edit` | `canvas.view` |

## runly.attendance

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `attendance_person_status` | Consulta | `attendance.view` | ? |
| `attendance_presence_now` | Consulta | `attendance.view` | ? |
| `attendance_quota_compliance` | Consulta | `attendance.view` | ? |
| `attendance_hours` | Consulta | `attendance.view` | ? |
| `attendance_overtime` | Consulta | `attendance.view` | ? |

## runly.files

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `files_attachment_targets` | Consulta | `files.assets.read` | ? |
| `files_record_attachments` | Consulta | `files.assets.read` | ? |
| `files_search` | Consulta | `files.assets.read` | ? |
| `files_metadata` | Consulta | `files.assets.read` | ? |

## runly.documents

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `documents_search` | Consulta | `files.assets.read` | ? |
| `documents_metadata` | Consulta | `files.assets.read` | ? |
| `documents_kinds` | Consulta | `documents.templates.read` | ? |
| `documents_templates` | Consulta | `documents.templates.read` | ? |
| `documents.document.generate` | Propuesta | `documents.templates.read` | `documents.templates.read` |

## runly.identity

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `identity_candidates` | Consulta | `identity.users.read` | ? |

## runly.activity

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `activity_mine` | Consulta | `activity.read` | ? |

## runly.chat

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `chat_my_conversations` | Consulta | `chat.conversations.read` | ? |
| `chat_recordings` | Consulta | `chat.conversations.read` | ? |
| `chat_transcripts` | Consulta | `chat.conversations.read` | ? |
| `chat_transcript_read` | Consulta | `chat.conversations.read` | ? |
| `chat_transcript_search` | Consulta | `chat.conversations.read` | ? |
| `chat_transcript_documents` | Consulta | `chat.conversations.read` | ? |

## runly.website

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `website_releases` | Consulta | `website.pages.read` | ? |
| `website_overview` | Consulta | `website.site.read` | ? |
| `website_block_catalog` | Consulta | `website.pages.read` | ? |
| `website_page_detail` | Consulta | `website.pages.read` | ? |
| `website_media` | Consulta | `website.pages.read` | ? |
| `website.site.setup` | Propuesta | `website.site.update` | `website.site.read` |
| `website.pages.draft` | Propuesta | `website.pages.update` | `website.pages.read` |
| `website.pages.publish` | Propuesta | `website.pages.publish` | `website.pages.publish` |
| `website.publication.rollback` | Propuesta | `website.pages.publish` | `website.pages.publish` |
| `website.publication.unpublish` | Propuesta | `website.pages.publish` | `website.pages.publish` |

## runly.catalog

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `catalog_products_page` | Consulta | `catalog.products.read` | ? |
| `catalog_product_detail` | Consulta | `catalog.products.read` | ? |
| `catalog_categories` | Consulta | `catalog.categories.read` | ? |
| `catalog.product.create` | Propuesta | `catalog.products.create` | `catalog.products.read` |
| `catalog.product.update` | Propuesta | `catalog.products.update` | `catalog.products.read` |
| `catalog.category.create` | Propuesta | `catalog.categories.create` | `catalog.categories.read` |

## runly.lms

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `lms_courses` | Consulta | `lms.course.manage` | ? |
| `lms_course_detail` | Consulta | `lms.course.manage` | ? |
| `lms_lesson_detail` | Consulta | `lms.course.manage` | ? |
| `lms_quiz_questions` | Consulta | `lms.course.manage` | ? |
| `lms_enrollments` | Consulta | `lms.enrollment.manage` | ? |
| `lms_certificate_templates` | Consulta | `lms.course.manage` | ? |
| `lms_assessments` | Consulta | `lms.course.manage` | ? |
| `lms_assessment_detail` | Consulta | `lms.course.manage` | ? |
| `lms_assessment_activity_detail` | Consulta | `lms.course.manage` | ? |
| `lms_assessment_questions` | Consulta | `lms.course.manage` | ? |
| `lms_assessment_participants` | Consulta | `lms.enrollment.manage` | ? |
| `lms_assessment_results` | Consulta | `lms.assessment.results` | ? |
| `lms_assessment_review` | Consulta | `lms.assessment.results` | ? |
| `lms_assessment_graders` | Consulta | `lms.course.manage` | ? |
| `lms_assessment_share` | Consulta | `lms.course.manage` | ? |
| `lms.course.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.course.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.course.status` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.section.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.section.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.section.delete` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.course.reorder` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.section.build` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.lesson.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.lesson.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.lesson.disable` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.question.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.question.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.question.delete` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.question.reorder` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.certificate_template.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.status` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.build` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.activity.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.activity.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.activity.delete` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.activity.reorder` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.rubric.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.question.create` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.question.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.question.delete` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.question.reorder` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.material.attach` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.material.remove` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.share.update` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.share.rotate` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.grader.assign` | Propuesta | `lms.course.manage` | `lms.course.manage` |
| `lms.assessment.grader.remove` | Propuesta | `lms.course.manage` | `lms.course.manage` |

## runly.studio

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `studio_overview` | Consulta | `studio.view` | ? |
| `studio_designs` | Consulta | `studio.view` | ? |
| `studio_design_detail` | Consulta | `studio.view` | ? |
| `studio_templates` | Consulta | `studio.view` | ? |
| `studio_template_detail` | Consulta | `studio.view` | ? |
| `studio_icon_search` | Consulta | `studio.view` | ? |
| `studio_media` | Consulta | `studio.view` | ? |
| `studio_composition_guide` | Consulta | `studio.view` | ? |
| `studio_review_design` | Consulta | `studio.view` | ? |
| `studio_create_design` | Propuesta | `studio.create` | `studio.view` |
| `studio_update_design` | Propuesta | `studio.edit` | `studio.view` |
| `studio_apply_changes` | Propuesta | `studio.edit` | `studio.view` |
| `studio_template_save` | Propuesta | `studio.view` | `studio.view` |
| `studio_template_update` | Propuesta | `studio.view` | `studio.view` |
| `studio_template_publish` | Propuesta | `studio.templates.publish` | `studio.view` |

## runly.core

| Operaci?n | Modo | Permiso | Lectura adicional |
| --- | --- | --- | --- |
| `module_actions_list` | Consulta | `core.access` | ? |
| `module_action_eligible` | Consulta | `core.access` | ? |
| `module_action_run` | Propuesta | `core.access` | `core.access` |

## Destinos de originales

| Tipo | M?dulo | Asociaci?n | Permiso de lectura | Permiso de escritura |
| --- | --- | --- | --- | --- |
| `inventory.item` | `runly.inventory` | native | `inventory.item.read` | `inventory.item.update` |
| `hr.employee` | `runly.hr` | native | `hr.employee.read` | `hr.employee.update` |
| `fleet.vehicle` | `runly.fleet` | native | `fleet.vehicles.read` | `fleet.vehicles.update` |
| `fleet.driver` | `runly.fleet` | native | `fleet.drivers.read` | `fleet.drivers.update` |
| `fleet.report` | `runly.fleet` | native | `fleet.reports.read` | `fleet.reports.update` |
| `contacts.contact` | `runly.contacts` | native | `contacts.contacts.read` | `contacts.contacts.update` |
| `purchases.request` | `runly.purchases` | native | `purchases.request.read` | `purchases.request.update` |
| `purchases.quote` | `runly.purchases` | native | `purchases.quote.read` | `purchases.quote.manage` |
| `purchases.order` | `runly.purchases` | native | `purchases.order.read` | `purchases.order.update` |
| `purchases.invoice` | `runly.purchases` | native | `purchases.invoice.read` | `purchases.invoice.update` |
| `purchases.receipt` | `runly.purchases` | native | `purchases.receipt.read` | `purchases.receipt.create` |
| `projects.task` | `runly.projects` | native | `projects.task.read` | `projects.task.update` |
| `canvas.board` | `runly.canvas` | native | `canvas.view` | `canvas.comment` |
| `canvas.hotspot` | `runly.canvas` | native | `canvas.view` | `canvas.comment` |
| `website.site` | `runly.website` | native | `website.site.read` | `website.pages.update` |
| `catalog.product` | `runly.catalog` | native | `catalog.products.read` | `catalog.products.update` |
| `projects.project` | `runly.projects` | private-reference | `projects.project.read` | ? |
| `notes.note` | `runly.notes` | private-reference | `notes.notes.read` | ? |
| `studio.design` | `runly.studio` | private-reference | `studio.view` | ? |
| `pfm.wallet` | `runly.pfm` | private-reference | `pfm.wallets.read` | ? |
| `pfm.movement` | `runly.pfm` | private-reference | `pfm.movements.read` | ? |
| `ledger.account` | `runly.ledger` | private-reference | `ledger.accounts.read` | ? |
| `ledger.transaction` | `runly.ledger` | private-reference | `ledger.transactions.read` | ? |
| `calendar.event` | `runly.calendar` | private-reference | `calendar.events.read` | ? |
| `attendance.person` | `runly.attendance` | private-reference | `attendance.view` | ? |
| `identity.profile` | `runly.identity` | private-reference | `identity.users.read` | ? |
| `activity.entry` | `runly.activity` | private-reference | `activity.read` | ? |
| `chat.conversation` | `runly.chat` | private-reference | `chat.conversations.read` | ? |
| `documents.file` | `runly.documents` | private-reference | `files.assets.read` | ? |
| `files.file` | `runly.files` | private-reference | `files.assets.read` | ? |
| `lms.course` | `runly.lms` | private-reference | `lms.course.manage` | ? |

`native` usa el panel/servicio del destino; `private-reference` solo conserva una referencia privada en Archivos. No son efectos equivalentes. Fuente: [attachment-targets.js](../../apps/api/src/mcp/attachment-targets.js).

## Alcance de esta instant?nea

Los adaptadores contienen 112 definiciones de consulta y 81 de acci?n; no sumar estos n?meros como herramientas MCP independientes. Hay 31 tipos de destino.

Inventario conserva cuatro consultas y cuatro herramientas prepare/commit; su plan de creaci?n admite hasta 20 acciones (incluye cat?logos), y la edici?n admite un activo. Descubrimiento aporta cuatro herramientas base. Importaci?n aporta dos herramientas.

Automatizaciones tiene un archivo adaptador importado pero no agregado al mapa de factories: no figura como dominio ejecutable en este registro. Los proveedores de b?squeda global y MirAI no implican herramientas MCP registradas.

Esta instant?nea registra definiciones, no permisos efectivos de una cuenta ni soporte exhaustivo de todos los campos de un m?dulo. Las definiciones de acciones pueden tener guardas adicionales y restricciones de negocio.
