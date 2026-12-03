import type { FarmsSnapshot } from "@/lib/farms-service";
import type { ServiceStatus } from "@/types/farm";

/** Status of the farm data this render loaded — NOT a live backend probe.
 *  offline: no farm data could be loaded; degraded: snapshot is partial;
 *  online: complete snapshot (renders no badge). */
export function serviceStatusFor(
  result: PromiseSettledResult<FarmsSnapshot>,
): ServiceStatus {
  if (result.status === "rejected") return "offline";
  if (!result.value.complete) return "degraded";
  return "online";
}
