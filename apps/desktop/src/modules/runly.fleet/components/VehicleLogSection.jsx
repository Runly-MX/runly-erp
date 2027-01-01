// Registry key: runly.fleet:VehicleLogSection — tab "Bitácora" of a vehicle.
// Lazy: the registry is part of the initial bundle and this tab brings the charts.
import { Suspense, lazy } from "react";
import { Skeleton } from "@runly/ui";

const VehicleLog = lazy(() => import("./logbook/VehicleLog.jsx"));

export default function VehicleLogSection({ data }) {
  if (!data?.id) return null;
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <VehicleLog key={data.id} vehicleId={data.id} />
    </Suspense>
  );
}
