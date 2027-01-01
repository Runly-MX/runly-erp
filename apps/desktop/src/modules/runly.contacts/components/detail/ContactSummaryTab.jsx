import { Badge, Button, CopyableValue, EmptyState, MarkdownViewer, SectionCard, cn } from "@runly/ui";
import {
  REGIMEN_FISCAL,
  USO_CFDI,
  formatCatalogEntry,
  rfcPersonType,
} from "@runly/validators";
import { Building2, ExternalLink, Landmark, Mail, MapPin, MessageCircle, Phone, StickyNote, Users } from "lucide-react";
import { TYPE_LABEL } from "../../constants";
import {
  ADDRESS_KIND_LABELS,
  CHANNEL_LABELS,
  formatAddressLines,
  initials,
  mailtoHref,
  mapsHref,
  telHref,
  whatsappHref,
} from "../../lib/contactLinks";

const PERSON_TYPE_LABEL = { moral: "Persona moral", fisica: "Persona física" };

function formatDate(value) {
  return value ? new Date(value).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) : null;
}

export function ChannelList({ channels = [] }) {
  if (!channels.length) {
    return <p className="text-sm text-[hsl(var(--muted-foreground))]">Sin medios de contacto.</p>;
  }
  return (
    <ul className="divide-y divide-[hsl(var(--border))]">
      {channels.map((channel, index) => {
        const isPhone = channel.kind === "phone";
        const Icon = isPhone ? Phone : Mail;
        const href = isPhone ? telHref(channel.value, channel.countryCode) : mailtoHref(channel.value);
        return (
          <li
            key={channel.id ?? `${channel.kind}-${index}`}
            className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            <Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {CHANNEL_LABELS[channel.label] ?? "Otro"}
                {channel.isPrimary && " · Principal"}
              </p>
              <p className="truncate text-sm font-medium tabular-nums">
                {isPhone && channel.countryCode ? `${channel.countryCode} ` : ""}
                {channel.value}
              </p>
            </div>
            {isPhone && (
              <a
                href={whatsappHref(channel.value, channel.countryCode)}
                target="_blank"
                rel="noreferrer"
                aria-label="Abrir WhatsApp"
                className="rounded-md p-1.5 text-[hsl(var(--muted-foreground))] hover:text-[var(--brand-primary)]"
              >
                <MessageCircle className="h-4 w-4" />
              </a>
            )}
            {href && (
              <a
                href={href}
                aria-label={isPhone ? "Llamar" : "Enviar correo"}
                className="rounded-md p-1.5 text-[hsl(var(--muted-foreground))] hover:text-[var(--brand-primary)]"
              >
                <Icon className="h-4 w-4" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PeopleList({ persons = [], emptyText = "Sin personas registradas." }) {
  if (!persons.length) {
    return <p className="text-sm text-[hsl(var(--muted-foreground))]">{emptyText}</p>;
  }
  return (
    <ul className="divide-y divide-[hsl(var(--border))]">
      {persons.map((person) => (
        <li key={person.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--brand-primary)]/10 text-xs font-semibold text-[var(--brand-primary)]">
            {initials(person.name)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="truncate text-sm font-semibold">{person.name}</p>
              {person.isPrimary && <Badge variant="glass">Principal</Badge>}
            </div>
            {person.role && <p className="text-xs text-[hsl(var(--muted-foreground))]">{person.role}</p>}
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {person.phone && (
                <a href={telHref(person.phone)} className="inline-flex items-center gap-1 hover:text-[var(--brand-primary)]">
                  <Phone className="h-3 w-3" /> {person.phone}
                </a>
              )}
              {person.email && (
                <a href={mailtoHref(person.email)} className="inline-flex min-w-0 items-center gap-1 truncate hover:text-[var(--brand-primary)]">
                  <Mail className="h-3 w-3" /> {person.email}
                </a>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AddressRow({ address }) {
  const lines = formatAddressLines(address);
  const href = mapsHref(address);
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={address.kind === "fiscal" ? "glass" : "outline"}>{ADDRESS_KIND_LABELS[address.kind] ?? "Otra"}</Badge>
        {address.label && <span className="text-xs text-[hsl(var(--muted-foreground))]">{address.label}</span>}
        {address.isDefault && <span className="text-xs text-[hsl(var(--muted-foreground))]">· Predeterminada</span>}
      </div>
      <div className="text-sm leading-relaxed">
        {lines.map((line) => <p key={line}>{line}</p>)}
      </div>
      {href && (
        <a href={href} target="_blank" rel="noreferrer" className="mt-auto inline-flex items-center gap-1 self-start text-xs font-medium text-[var(--brand-primary)] hover:underline">
          <ExternalLink className="h-3 w-3" /> Ver en mapa
        </a>
      )}
    </li>
  );
}

// Fields with a value are shown; the missing ones are named in one quiet line.
function FieldList({ fields }) {
  const missing = fields.filter((field) => !field.value).map((field) => field.label);
  return (
    <>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {fields.filter((field) => field.value).map((field) => <CopyableValue key={field.label} {...field} />)}
      </dl>
      {missing.length > 0 && (
        <p className="mt-4 text-xs text-[hsl(var(--muted-foreground))]">Falta: {missing.join(", ")}</p>
      )}
    </>
  );
}

export function ContactSummaryTab({ contact, onEdit }) {
  const personType = rfcPersonType(contact.taxId);
  const general = [
    { label: "Tipo", value: TYPE_LABEL[contact.type] ?? contact.type, copyable: false },
    { label: "Giro", value: contact.industry, copyable: false },
    {
      label: "Sitio web",
      value: contact.website,
      display: contact.website && (
        <a href={contact.website} target="_blank" rel="noreferrer" className="text-[var(--brand-primary)] hover:underline">
          {contact.website.replace(/^https?:\/\//, "")}
        </a>
      ),
    },
    { label: "Razón social", value: contact.legalName },
  ];
  const fiscal = [
    { label: "RFC", value: contact.taxId, mono: true },
    { label: "Régimen fiscal", value: contact.taxRegime && formatCatalogEntry(REGIMEN_FISCAL, contact.taxRegime) },
    { label: "Código postal fiscal", value: contact.fiscalPostalCode, mono: true },
    { label: "Uso de CFDI", value: contact.cfdiUse && formatCatalogEntry(USO_CFDI, contact.cfdiUse) },
  ];
  const hasFiscal = fiscal.some((field) => field.value);
  const hasAddresses = Boolean(contact.addresses?.length);
  const hasNotes = Boolean(contact.notesMarkdown?.trim());
  const hasChannels = Boolean(contact.channels?.length);
  const showPeople = contact.type !== "person";
  const hasPeople = Boolean(contact.persons?.length);
  const empty = [
    !hasFiscal && "Datos fiscales",
    !hasAddresses && "Direcciones",
    !hasNotes && "Notas",
    !hasChannels && "Medios de contacto",
    showPeople && !hasPeople && "Personas clave",
  ].filter(Boolean);

  const hasSide = hasChannels || (showPeople && hasPeople);

  return (
    <div className={cn("grid gap-5", hasSide && "xl:grid-cols-3")}>
      <div className={cn("space-y-5", hasSide && "xl:col-span-2")}>
        <SectionCard title="Datos generales" icon={Building2}>
          <FieldList fields={general} />
        </SectionCard>

        {hasFiscal && (
          <SectionCard
            title="Datos fiscales"
            icon={Landmark}
            action={personType && <Badge variant="outline">{PERSON_TYPE_LABEL[personType]}</Badge>}
          >
            <FieldList fields={fiscal} />
          </SectionCard>
        )}

        {hasAddresses && (
          <SectionCard title="Direcciones" icon={MapPin}>
            <ul className="divide-y divide-[hsl(var(--border))]">
              {contact.addresses.map((address) => <AddressRow key={address.id} address={address} />)}
            </ul>
          </SectionCard>
        )}

        {hasNotes && (
          <SectionCard title="Notas" icon={StickyNote}>
            <MarkdownViewer value={contact.notesMarkdown} />
          </SectionCard>
        )}

        {empty.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-[hsl(var(--border))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
            <span className="min-w-0 flex-1">Sin capturar: {empty.join(", ")}</span>
            {onEdit && <Button variant="outline" size="sm" onClick={onEdit}>Completar</Button>}
          </div>
        )}
        <p className="px-1 text-xs text-[hsl(var(--muted-foreground))]">
          Creado {formatDate(contact.createdAt)} · Actualizado {formatDate(contact.updatedAt)}
        </p>
      </div>

      {hasSide && <div className="space-y-5">
        {hasChannels && (
          <SectionCard title="Medios de contacto" icon={Phone}>
            <ChannelList channels={contact.channels} />
          </SectionCard>
        )}
        {showPeople && hasPeople && (
          <SectionCard title="Personas clave" icon={Users}>
            <PeopleList persons={contact.persons} />
          </SectionCard>
        )}
      </div>}
    </div>
  );
}

export function ContactPeopleTab({ contact }) {
  if (!contact.persons?.length) {
    return <EmptyState title="Sin personas clave" description="Agrega personas de contacto desde Editar contacto." />;
  }
  return (
    <SectionCard>
      <PeopleList persons={contact.persons} />
    </SectionCard>
  );
}
