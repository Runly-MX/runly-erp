// Icon and color of a file by its type (lib/fileType.js), shared by chat and Home attachments.
import { File, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileType2, FileVideo, Presentation } from "lucide-react";
import { cn } from "@runly/ui";
import { fileTypeOf } from "../lib/fileType";

// icon: icon color; tile: tinted background for a square/round tile around the icon.
export const FILE_TYPE_STYLE = {
  pdf: { Icon: FileType2, icon: "text-red-500", tile: "bg-red-500/15" },
  sheet: { Icon: FileSpreadsheet, icon: "text-emerald-600", tile: "bg-emerald-500/15" },
  word: { Icon: FileText, icon: "text-blue-500", tile: "bg-blue-500/15" },
  slides: { Icon: Presentation, icon: "text-orange-500", tile: "bg-orange-500/15" },
  image: { Icon: FileImage, icon: "text-violet-500", tile: "bg-violet-500/15" },
  video: { Icon: FileVideo, icon: "text-orange-500", tile: "bg-orange-500/15" },
  audio: { Icon: FileAudio, icon: "text-emerald-500", tile: "bg-emerald-500/15" },
  archive: { Icon: FileArchive, icon: "text-yellow-500", tile: "bg-yellow-500/15" },
  text: { Icon: FileCode, icon: "text-cyan-500", tile: "bg-cyan-500/15" },
  file: { Icon: File, icon: "text-[hsl(var(--muted-foreground))]", tile: "bg-[hsl(var(--muted))]" },
};

export const fileTypeStyle = (mimeType, name) => FILE_TYPE_STYLE[fileTypeOf(mimeType, name)];

export function FileTypeIcon({ mimeType, name, size, className }) {
  const { Icon, icon } = fileTypeStyle(mimeType, name);
  return <Icon size={size} className={cn(size ? null : "h-5 w-5", "shrink-0", icon, className)} aria-hidden />;
}
