import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster, TooltipProvider } from "@runly/ui";
import ReceiptDesignsScreen from "../../src/modules/runly.identity/screens/receipt-designer/ReceiptDesignsScreen.jsx";
import ReceiptDesignerScreen from "../../src/modules/runly.identity/screens/receipt-designer/ReceiptDesignerScreen.jsx";
import "./lab.css";

const q = new URLSearchParams(location.search);
if (q.get("theme") === "dark") document.documentElement.classList.add("dark");
const start = q.get("start") ?? "/app/m/runly.identity/identity/receipt-designs";
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <MemoryRouter initialEntries={[start]}>
        <Routes>
          <Route path="/app/m/runly.identity/identity/receipt-designs" element={<ReceiptDesignsScreen />} />
          <Route path="/app/m/runly.identity/identity/receipt-designs/:id" element={<ReceiptDesignerScreen />} />
          <Route path="*" element={<p>Fuera del laboratorio</p>} />
        </Routes>
      </MemoryRouter>
      <Toaster />
    </TooltipProvider>
  </QueryClientProvider>,
);
