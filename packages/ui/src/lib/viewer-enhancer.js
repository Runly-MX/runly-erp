import { createContext } from "react";

// App-level replacement for AdvancedFileViewer. Provide a component (same props as the viewer) high in the tree and every
// viewer that does not bring its own text panel renders through it, e.g. the app's OCR / recognized-text viewer.
export const ViewerEnhancerContext = createContext(null);
