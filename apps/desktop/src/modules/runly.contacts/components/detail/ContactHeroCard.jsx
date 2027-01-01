import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  DetailActionBar,
  StatStrip,
  StatusPill,
  cn,
} from "@runly/ui";
import {
  IdCard,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  PowerOff,
} from "lucide-react";
import { toast } from "sonner";
import { TYPE_AVATAR_COLORS, TYPE_COLOR, TYPE_LABEL } from "../../constants";
import {
  initials,
  mailtoHref,
  primaryChannel,
  relativeTime,
  telHref,
  whatsappHref,
} from "../../lib/contactLinks";

function QuickAction({ icon: Icon, label, href, onClick }) {
  // Phones drop the icons so the four actions fit in one row.
  const className = "max-sm:h-11 max-sm:[&_svg]:hidden";
  if (!href) {
    return (
      <Button variant="outline" size="sm" className={className} onClick={onClick}>
        <Icon />
        {label}
      </Button>
    );
  }
  const external = href.startsWith("http");
  return (
    <Button asChild variant="outline" size="sm" className={className}>
      <a href={href} target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined}>
        <Icon />
        {label}
      </a>
    </Button>
  );
}

// The contact's identity (avatar + name) is the title of the screen's
// collapsing PageHeader; the meta below folds away on scroll and the KPI
// strip stays in the page body.
export function ContactAvatarTitle({ contact }) {
  const colors = TYPE_AVATAR_COLORS[contact.type] ?? TYPE_AVATAR_COLORS.person;
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar className="h-10 w-10 shrink-0 rounded-md">
        {contact.avatarUrl && <AvatarImage src={contact.avatarUrl} alt={contact.name} className="object-cover" />}
        <AvatarFallback className={cn("rounded-md text-sm font-semibold", colors.bg, colors.text)}>
          {initials(contact.name)}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 truncate">{contact.name}</span>
    </span>
  );
}

export function ContactHeaderMeta({ contact }) {
  const phone = primaryChannel(contact.channels, "phone");
  const email = primaryChannel(contact.channels, "email");

  async function copyRfc() {
    try {
      await navigator.clipboard.writeText(contact.taxId);
      toast.success("RFC copiado");
    } catch {
      toast.error("No se pudo copiar el RFC");
    }
  }

  return (
    <div className="space-y-2 pt-1">
      {contact.legalName && contact.legalName !== contact.name && <p>{contact.legalName}</p>}
      <div className="flex flex-wrap gap-1.5">
        <StatusPill label={TYPE_LABEL[contact.type] ?? contact.type} color={TYPE_COLOR[contact.type]} />
        {!contact.enabled && <StatusPill label="Inactivo" color="#64748b" />}
        {(contact.tags ?? []).map((tag) => (
          <StatusPill key={tag} label={tag} />
        ))}
      </div>
      {(phone || email || contact.taxId) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {phone && <QuickAction icon={Phone} label="Llamar" href={telHref(phone.value, phone.countryCode)} />}
          {phone && <QuickAction icon={MessageCircle} label="WhatsApp" href={whatsappHref(phone.value, phone.countryCode)} />}
          {email && <QuickAction icon={Mail} label="Correo" href={mailtoHref(email.value)} />}
          {contact.taxId && <QuickAction icon={IdCard} label="RFC" onClick={copyRfc} />}
        </div>
      )}
    </div>
  );
}

export function ContactHeaderActions({ canUpdate, canDelete, onEdit, onDelete }) {
  return (
    <DetailActionBar
      primary={canUpdate ? { label: "Editar", icon: <Pencil className="h-4 w-4" />, onClick: onEdit } : null}
      secondary={[
        canDelete && {
          label: "Desactivar",
          icon: <PowerOff className="h-4 w-4" />,
          onClick: onDelete,
          destructive: true,
        },
      ].filter(Boolean)}
    />
  );
}

export function ContactKpiStrip({ activity }) {
  const summary = activity?.summary ?? [];
  if (summary.length === 0 && !activity?.lastActivityAt) return null;
  return (
    <StatStrip
      items={[
        ...summary.map((item) => ({ key: item.key, label: item.label, value: item.count })),
        { key: "last", label: "Última actividad", value: relativeTime(activity?.lastActivityAt) ?? "Sin actividad" },
      ]}
    />
  );
}
