import { lazy, Suspense } from "react";
import { ViewerEnhancerContext } from "@runly/ui";

const FilesContentViewer = lazy(() => import("../modules/runly.files/components/FilesContentViewer").then(m => ({ default: m.FilesContentViewer })));
function EnhancedViewer(props) {
  return <Suspense fallback={null}><FilesContentViewer {...props} /></Suspense>;
}

// Every file viewer in the app (chat, inventory, HR, LMS...) gets the recognized-text (OCR) panel, selection and search.
export function ViewerContentProvider({ children }) {
  return <ViewerEnhancerContext.Provider value={EnhancedViewer}>{children}</ViewerEnhancerContext.Provider>;
}
