import { lazy, Suspense } from 'react';

/**
 * Export: the dialog (src/ui/ExportPanel.tsx) and the export commands it runs load only when it is
 * first opened, in a chunk of their own.
 */
const ExportPanel = lazy(() => import('./ExportPanel'));

export function ExportDialog({ onClose }: { onClose: () => void }) {
  return (
    <Suspense fallback={null}>
      <ExportPanel onClose={onClose} />
    </Suspense>
  );
}
