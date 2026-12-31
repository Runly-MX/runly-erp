// Point of Sale > Cajeros: which HR employees operate registers. Never changes anyone's HR record or account.
import { createHrService, HrServiceError } from '../../services/hr-service.js';
import { STAFF_CAPABILITIES, WORKING_STATUSES, staffName } from '../../services/pos-people.js';
import { CommerceError } from './pos-contracts.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const invalid = (message) => new CommerceError('VALIDATION_ERROR', message, 400);
const missing = () => new CommerceError('NOT_FOUND', 'Persona no encontrada.', 404);
const needRole = (role) => { if (!Object.hasOwn(STAFF_CAPABILITIES, role ?? '')) throw invalid('Elige Cajero o Supervisor.'); return role; };
const personName = (value, label) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 80) throw invalid(`${label}: escribe entre 1 y 80 caracteres.`);
  return text;
};
const blocked = (employee) => {
  if (!employee.enabled || !WORKING_STATUSES.includes(employee.status)) return 'EMPLOYEE_INACTIVE';
  return employee.userProfile && (!employee.userProfile.enabled || employee.userProfile.isBot) ? 'ACCOUNT_DISABLED' : null;
};
const ACCOUNT = { userProfile: { select: { enabled: true, isBot: true } } };

export function createPosStaffService({ prisma, hr = createHrService({ prisma }) }) {
  const audit = (companyId, actorId, id, action, metadata) =>
    prisma.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType: 'pos_staff', entityId: id, action, metadata } });

  async function list(companyId) {
    const rows = await prisma.posStaff.findMany({ where: { companyId, enabled: true, employee: { companyId } }, include: { employee: { include: ACCOUNT } } });
    return { staff: rows.map((r) => {
      const reason = blocked(r.employee);
      return { id: r.id, employeeId: r.employeeId, name: staffName(r.employee), role: r.role, jobTitle: r.employee.jobTitle ?? null, active: !reason, reason };
    }).sort((a, b) => a.name.localeCompare(b.name, 'es')) };
  }

  async function candidates(companyId, q) {
    const words = String(q ?? '').trim().slice(0, 80).split(/\s+/).filter(Boolean);
    const rows = await prisma.hrEmployee.findMany({
      where: {
        companyId, enabled: true, status: { in: [...WORKING_STATUSES] }, posStaff: { none: { companyId, enabled: true } },
        OR: [{ userProfileId: null }, { userProfile: { enabled: true, isBot: false } }],
        AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' } }, { lastName: { contains: w, mode: 'insensitive' } }] })),
      },
      select: { id: true, firstName: true, lastName: true, jobTitle: true, userProfileId: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 30,
    });
    // canCreate tells an installed register that this instance answers with personId.
    return { employees: rows.map((e) => ({ id: e.id, personId: e.userProfileId ?? e.id, name: staffName(e), jobTitle: e.jobTitle ?? null })), canCreate: true };
  }

  // Adding someone who was taken out enables the same row again: person_id never changes.
  async function enable(companyId, actorId, employee, role) {
    const where = { companyId_employeeId: { companyId, employeeId: employee.id } };
    const again = () => prisma.posStaff.update({ where, data: { enabled: true, role } });
    if (await prisma.posStaff.findUnique({ where })) return again();
    try {
      return await prisma.posStaff.create({ data: { companyId, employeeId: employee.id, personId: employee.userProfileId ?? employee.id, role, createdById: actorId ?? null } });
    } catch (err) {
      if (err?.code !== 'P2002') throw err;
      // Someone else added the same employee at the same moment, or the account already belongs to another staff row.
      if (await prisma.posStaff.findUnique({ where })) return again();
      throw new CommerceError('ACCOUNT_IN_USE', 'La cuenta de este colaborador ya está registrada con otra persona de Punto de venta.', 409);
    }
  }

  async function add({ companyId, actorId, authUserId, body }) {
    const role = needRole(body?.role);
    let employee;
    if (body.employeeId != null) {
      if (!UUID.test(body.employeeId)) throw invalid('Identificador inválido.');
      employee = await prisma.hrEmployee.findFirst({ where: { id: body.employeeId, companyId }, include: ACCOUNT });
      if (!employee) throw missing();
      if (blocked(employee)) throw new CommerceError('EMPLOYEE_INACTIVE', 'Ese colaborador o su cuenta están desactivados.', 409);
    } else {
      const payload = { firstName: personName(body.firstName, 'Nombre'), lastName: personName(body.lastName, 'Apellidos') };
      try { employee = await hr.createEmployee({ authUserId, companyId, payload }); } catch (err) {
        if (err instanceof HrServiceError) throw new CommerceError('HR_REJECTED', err.message, err.status);
        throw err;
      }
    }
    const row = await enable(companyId, actorId, employee, role);
    await audit(companyId, actorId, row.id, 'pos.staff.add', { employeeId: employee.id, role });
    return { ...(await list(companyId)), personId: row.personId };
  }

  async function change(companyId, actorId, id, data, action) {
    if (!UUID.test(id ?? '')) throw missing();
    const { count } = await prisma.posStaff.updateMany({ where: { id, companyId, enabled: true }, data });
    if (!count) throw missing();
    await audit(companyId, actorId, id, action, data);
    return list(companyId);
  }
  const update = ({ companyId, actorId, id, body }) => change(companyId, actorId, id, { role: needRole(body?.role) }, 'pos.staff.update');
  const remove = ({ companyId, actorId, id }) => change(companyId, actorId, id, { enabled: false }, 'pos.staff.remove');

  return { list, candidates, add, update, remove };
}
