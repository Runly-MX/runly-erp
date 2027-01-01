import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Tabs, TabsList, TabsTrigger } from "../components/Tabs.jsx";

// Controlled tab bar for RunlyForm / RunlyDetail (see schema-tabs.js). The
// panels are rendered by the caller so a form can keep every tab mounted.
// variant="line": underline tabs of a record page; `tab.count` shows after the label.
export function SchemaTabBar({ tabs, activeKey, onChange, errorKeys = null, variant = "pill" }) {
  if (!tabs?.length) return null;
  if (variant === "line") {
    return (
      <Tabs value={activeKey} onValueChange={onChange} className="min-w-0">
        <TabsPrimitive.List className="flex min-w-0 gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab) => (
            <TabsPrimitive.Trigger
              key={tab.key}
              value={tab.key}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent text-sm font-semibold text-[hsl(var(--muted-foreground))] transition-colors duration-150 hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))] data-[state=active]:border-(--brand-primary) data-[state=active]:text-[hsl(var(--foreground))] motion-reduce:transition-none pointer-coarse:h-11"
            >
              {tab.label}
              {tab.count ? <span className="font-normal tabular-nums text-[hsl(var(--muted-foreground))]">{tab.count}</span> : null}
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>
      </Tabs>
    );
  }
  return (
    <Tabs value={activeKey} onValueChange={onChange}>
      <div className="max-w-full overflow-x-auto">
        <TabsList className="justify-start">
          {tabs.map((tab) => {
            const hasError = Boolean(errorKeys?.has(tab.key));
            return (
              <TabsTrigger key={tab.key} value={tab.key} className="gap-1.5">
                {tab.label}
                {hasError ? (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-red-500"
                    aria-label="Contiene errores"
                  />
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
    </Tabs>
  );
}
