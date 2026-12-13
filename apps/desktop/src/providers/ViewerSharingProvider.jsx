import { lazy, Suspense, useMemo, useState } from "react";
import { ViewerSharingContext } from "@runly/ui";
import { useAuth } from "../auth/AuthProvider";
const FileLinkDialog = lazy(() => import("./FileLinkDialog.jsx").then(module => ({ default: module.FileLinkDialog })));

// Makes AdvancedFileViewer's "Compartir enlace" offer a private Runly link or
// public links (with expiry / use limit / QR) for any FileAsset.
export function ViewerSharingProvider({ children }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const [file, setFile] = useState(null);
  const value = useMemo(() => (token ? { shareLink: setFile } : null), [token]);
  return (
    <ViewerSharingContext.Provider value={value}>
      {children}
      {file && token ? <Suspense fallback={null}><FileLinkDialog file={file} token={token} onClose={() => setFile(null)} /></Suspense> : null}
    </ViewerSharingContext.Provider>
  );
}
