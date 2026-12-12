import type { Services } from '../services';
import type { RequestPanelManager } from '../panels/requestPanel';
import type { MonitorDashboard } from '../panels/toolPanels';
import type { BreakingInit, CompareSide } from '../../shared/messages';

/** What command handlers need from the extension: services and panel openers. */
export interface CommandContext {
  services: Services;
  panels: RequestPanelManager;
  dashboard: MonitorDashboard;
  openRunner(collectionId: string, folderId: string | null): void;
  openCompare(left: CompareSide, right: CompareSide): void;
  openOperationDoc(specId: string, operationKey: string): void;
  openBreaking(init: BreakingInit): void;
  createMonitorFor(collectionId?: string, requestId?: string): Promise<void>;
}
