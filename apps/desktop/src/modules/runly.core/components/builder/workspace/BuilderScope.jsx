// Builder identity scope: cobalt accent + neutral surfaces (builder-workspace.css),
// shared by the project home and the workspace. The body class carries the accent
// to portaled dialogs and menus while a Builder screen is mounted.
import { useEffect } from "react";
import { cn } from "@runly/ui";
import "./builder-workspace.css";

export function useBuilderAccent() {
  useEffect(() => {
    document.body.classList.add("builder-ws-accent");
    return () => document.body.classList.remove("builder-ws-accent");
  }, []);
}

export function BuilderScope({ className, children }) {
  useBuilderAccent();
  return <div className={cn("builder-ws h-full min-h-0", className)}>{children}</div>;
}
