# POS staff: cashiers and supervisors are HR employees

Status: approved by the owner 2026-12-30 (spec and plan in one document).

## Problem

Every cashier had to be a Runly user: an email, a password and a role with nine permissions, although a cashier only needs a
name and a PIN on a register. A cashier is an employee, and HR only requires first and last name.

## Decision

- A cashier is an `HrEmployee` with a row in the new table `pos_staff` and a role: `CASHIER` or `SUPERVISOR`.
- Point of Sale lists only people with an active row. From there an administrator adds someone who is already in HR or creates
  a new employee (first and last name). Taking someone out of Point of Sale never touches their HR record.
- No email, password, `UserProfile` or access to Runly is created. Staff never appear in user lists.
- Existing users with permission to sell keep selling as before.
- The installed register does not change: it receives staff through the same signed grant (0.11.0-rc.17 and later can add them
  to a connected register).

## Data

`pos_staff`: `id` (uuidv7), `company_id`, `employee_id` (FK `hr_employee`, cascade), `person_id`, `role`, `enabled`,
`created_by_id`, `created_at`, `updated_at`. Unique `(company_id, employee_id)` and `(company_id, person_id)`.

`person_id` is what a register and a sale store as operator. It is fixed when the row is created and never changes: the linked
`userProfileId` when the employee has one, otherwise the employee id. Linking an account later must not change it, because the
PIN and the pending sales of a register are tied to it. New table only: a normal forward migration.

## Who may operate

A staff person is active when the row is enabled, the employee is `enabled` with status `active` or `vacation`, and the linked
account, if any, is enabled and not a bot. Capabilities by role (only those the device declares):

- CASHIER: `pos.catalog.read`, `pos.sale.create`, `pos.session.open`, `pos.session.close`, `pos.cash.movement`,
  `pos.receipt.read`, `pos.receipt.reprint`, `pos.return.create` (the register still asks a different supervisor to approve).
- SUPERVISOR: all of CASHIER plus `device.recover`, `pos.discount.apply`, `pos.print.exception`, `pos.printer.manage`,
  `pos.receipt.designTest`.

A person who is both staff and a user with permissions gets the union. `apps/api/src/services/pos-people.js` is the only place
that knows this; the device service and the online register routes (charge, quote, card refund) ask it.

People offered when connecting a register: if the company has active staff, staff plus the administrator who is connecting it;
otherwise every eligible user, as before. A renewal keeps accepting any eligible person already listed.

## Audit and names

`audit_log.actor_id` is a foreign key to `user_profile`. Where a register operator can be the actor, the id goes to `actor_id`
only when it is a real user; otherwise `actor_id` is null and `metadata.operatorId` carries it. Reports and reconciliation
resolve names from `user_profile` first and `pos_staff` + `hr_employee` second.

## API (`{ data }` envelope, active company)

- `GET /pos/staff` (`pos.admin.read` or `pos.settings.manage`): `{ staff: [{ id, employeeId, name, role, jobTitle, active, reason }] }`.
  Only enabled rows. `active: false` with `reason` `EMPLOYEE_INACTIVE` or `ACCOUNT_DISABLED` when HR or Identity stopped them.
- `GET /pos/staff/candidates?q=` (`pos.settings.manage`): up to 30 active employees who are not staff,
  `{ employees: [{ id, name, jobTitle }] }`. No contact data.
- `POST /pos/staff` (`pos.settings.manage`): `{ role, employeeId }` or `{ role, firstName, lastName }`. The second creates the
  employee through the HR service. Adding someone who was taken out enables the same row again.
- `PATCH /pos/staff/:id` `{ role }`; `DELETE /pos/staff/:id` disables the row. Mutations return the same body as `GET /pos/staff`.
- SDK: `runly.posStaff.{list,candidates,add,update,remove}`.

## Out of scope

- "Cajas por enlace" and the web register still need a user: their session is a Runly session.
- A store with a local Edge server keeps using users; staff are not in its bundle, so they simply do not show there.
- Creating an employee from the installed register.

## Verification

Database tests for grants, union, deactivation, stable `person_id`, audit without a user and names; the commerce import with a
staff operator; lint, privacy, web build; a browser pass of the section on desktop and phone; the people lab.
