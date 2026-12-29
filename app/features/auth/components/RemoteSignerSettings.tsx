import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import {
  clearActiveSession,
  getAllConnections,
  getActiveConnection,
  getConnectionHistory,
  recordConnectionEvent,
  REMOTE_SIGNER_TIMEOUT_EVENT,
  removeConnection,
  setActiveConnection,
  teardownActiveNip46Signer,
  testConnection,
  type RemoteSignerConnection,
  type ReconnectDialogOpenMode,
} from "~/features/auth/signer";
import { ManagementListSection } from "~/features/settings/components/patterns";
import { BRAND_NAME } from "~/lib/brand";
import { useOptionalUser } from "~/lib/remix-utils";

import { RemoteSignerConnectionList } from "./RemoteSignerConnectionList";
import { RemoteSignerHealthSection } from "./RemoteSignerHealthSection";
import { RemoteSignerReconnectDialog } from "./RemoteSignerReconnectController";
import { SessionDetailsDialog } from "./SessionDetailsDialog";

export function RemoteSignerSettings() {
  const user = useOptionalUser();
  const expectedPubkey = user?.npub ?? null;

  const [connections, setConnections] = useState<RemoteSignerConnection[]>([]);
  const [activeConnection, setActiveConnectionState] =
    useState<RemoteSignerConnection | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState<
    string | null
  >(null);
  const [reconnectDialogOpen, setReconnectDialogOpen] = useState(false);
  const [reconnectDialogOpenMode, setReconnectDialogOpenMode] =
    useState<ReconnectDialogOpenMode>("default");
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const loadConnections = useCallback(() => {
    setConnections(getAllConnections());
    setActiveConnectionState(getActiveConnection());
  }, []);

  useEffect(() => {
    loadConnections();

    const handleConnectionCreated = () => loadConnections();
    const handleConnectionUpdated = () => loadConnections();
    const handleConnectionRemoved = () => loadConnections();
    const handleActiveConnectionChanged = () => loadConnections();
    const handleConnectionStale = () => loadConnections();
    const handleConnectionHealthy = () => loadConnections();
    const handleTimeout = () => loadConnections();

    window.addEventListener(
      "remote-signer-session-created",
      handleConnectionCreated
    );
    window.addEventListener(
      "remote-signer-session-updated",
      handleConnectionUpdated
    );
    window.addEventListener(
      "remote-signer-session-removed",
      handleConnectionRemoved
    );
    window.addEventListener(
      "remote-signer-active-session-changed",
      handleActiveConnectionChanged
    );
    window.addEventListener("nostr-connection-stale", handleConnectionStale);
    window.addEventListener(
      "nostr-connection-healthy",
      handleConnectionHealthy
    );
    window.addEventListener(REMOTE_SIGNER_TIMEOUT_EVENT, handleTimeout);

    return () => {
      window.removeEventListener(
        "remote-signer-session-created",
        handleConnectionCreated
      );
      window.removeEventListener(
        "remote-signer-session-updated",
        handleConnectionUpdated
      );
      window.removeEventListener(
        "remote-signer-session-removed",
        handleConnectionRemoved
      );
      window.removeEventListener(
        "remote-signer-active-session-changed",
        handleActiveConnectionChanged
      );
      window.removeEventListener(
        "nostr-connection-stale",
        handleConnectionStale
      );
      window.removeEventListener(
        "nostr-connection-healthy",
        handleConnectionHealthy
      );
      window.removeEventListener(REMOTE_SIGNER_TIMEOUT_EVENT, handleTimeout);
    };
  }, [loadConnections]);

  const openAddSignerDialog = useCallback(() => {
    setReconnectDialogOpenMode("new_session");
    setReconnectDialogOpen(true);
  }, []);

  const handleReconnect = useCallback(
    (connectionId: string) => {
      if (!connections.some((connection) => connection.id === connectionId))
        return;
      setActiveConnection(connectionId);
      setReconnectDialogOpenMode("default");
      setReconnectDialogOpen(true);
    },
    [connections]
  );

  const handleSetActive = useCallback(
    (connectionId: string) => {
      setActiveConnection(connectionId);
      loadConnections();
    },
    [loadConnections]
  );

  const handleViewDetails = useCallback((connectionId: string) => {
    setSelectedConnectionId(connectionId);
  }, []);

  const handleRemove = useCallback(
    (connectionId: string) => {
      if (activeConnection?.id === connectionId) {
        teardownActiveNip46Signer();
      }
      removeConnection(connectionId);
      loadConnections();
      if (selectedConnectionId === connectionId) {
        setSelectedConnectionId(null);
      }
    },
    [activeConnection?.id, loadConnections, selectedConnectionId]
  );

  const handleTestConnection = useCallback(async () => {
    if (!activeConnection) return;

    setIsTestingConnection(true);
    try {
      const result = await testConnection();
      recordConnectionEvent(activeConnection.id, {
        type: "health_check",
        healthy: result.healthy,
        error: result.error,
      });
      loadConnections();
    } finally {
      setIsTestingConnection(false);
    }
  }, [activeConnection, loadConnections]);

  const handleDisconnect = useCallback(() => {
    if (!activeConnection) return;

    recordConnectionEvent(activeConnection.id, {
      type: "disconnected",
      reason: "User disconnected",
    });

    teardownActiveNip46Signer();
    clearActiveSession();
    loadConnections();
  }, [activeConnection, loadConnections]);

  const selectedConnection = selectedConnectionId
    ? (connections.find((c) => c.id === selectedConnectionId) ?? null)
    : null;

  return (
    <>
      <div className="text-text-secondary max-w-2xl text-sm leading-relaxed">
        <p>
          Remote signers let {BRAND_NAME} publish and act on your behalf without
          storing your secret key. Connect a signer app to approve signing when
          needed. Connections are saved in this browser.
        </p>
      </div>

      <ManagementListSection
        title="Remote signer connections"
        description="Manage connected remote signers for publishing and account access. You can add multiple connections and switch between them."
        primaryAction={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openAddSignerDialog}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add connection
          </Button>
        }
      >
        <RemoteSignerConnectionList
          connections={connections}
          activeConnection={activeConnection}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onReconnect={handleReconnect}
          onSetActive={handleSetActive}
          onViewDetails={handleViewDetails}
          onRemove={handleRemove}
          onAddClick={openAddSignerDialog}
          showAddButton={false}
        />

        {activeConnection ? (
          <>
            <Separator className="my-4" />
            <RemoteSignerHealthSection
              activeConnection={activeConnection}
              isTestingConnection={isTestingConnection}
              onTestConnection={() => void handleTestConnection()}
              onDisconnect={handleDisconnect}
              getConnectionHistory={getConnectionHistory}
            />
          </>
        ) : null}
      </ManagementListSection>

      {reconnectDialogOpen ? (
        <RemoteSignerReconnectDialog
          open={reconnectDialogOpen}
          onOpenChange={setReconnectDialogOpen}
          expectedPubkey={expectedPubkey}
          openMode={reconnectDialogOpenMode}
          onReconnectSuccess={(_connectionId) => {
            setReconnectDialogOpen(false);
            loadConnections();
          }}
        />
      ) : null}

      <SessionDetailsDialog
        connection={selectedConnection}
        open={selectedConnection !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedConnectionId(null);
          }
        }}
        onReconnect={handleReconnect}
        onSetActive={handleSetActive}
        onRemove={handleRemove}
      />
    </>
  );
}
