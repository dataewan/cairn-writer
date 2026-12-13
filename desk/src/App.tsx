import { useCallback, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import * as ipc from "./ipc";
import Sidebar from "./Sidebar";
import DeskColumn from "./DeskColumn";
import DraftPane from "./DraftPane";

const LAST_DESK = "cairn.lastDesk";

function remembered(): string | null {
  try {
    return localStorage.getItem(LAST_DESK);
  } catch {
    return null;
  }
}

export default function App() {
  const [vault, setVault] = useState<ipc.VaultInfo | null | undefined>(undefined);
  const [notes, setNotes] = useState<ipc.NoteSummary[]>([]);
  const [desks, setDesks] = useState<string[]>([]);
  const [deskName, setDeskName] = useState<string | null>(remembered());
  const [desk, setDesk] = useState<ipc.Desk | null>(null);
  const [error, setError] = useState<string | null>(null);

  const notesById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);

  const refresh = useCallback(async () => {
    const info = await ipc.vaultInfo();
    setVault(info);
    if (!info) return;
    const [ns, ds] = await Promise.all([ipc.listNotes(), ipc.listDesks()]);
    setNotes(ns);
    setDesks(ds);
  }, []);

  useEffect(() => {
    refresh();
    const unlisten = ipc.onVaultChanged(refresh);
    return () => {
      unlisten.then((f) => f());
    };
  }, [refresh]);

  // Reload the open desk whenever the vault (or the desk file) changes.
  useEffect(() => {
    if (!deskName || !desks.includes(deskName)) {
      setDesk(null);
      return;
    }
    ipc.openDesk(deskName).then(
      (d) => {
        setDesk(d);
        setError(null);
      },
      (e) => setError(String(e)),
    );
  }, [deskName, desks, notes]);

  const chooseDesk = (name: string) => {
    setDeskName(name);
    try {
      localStorage.setItem(LAST_DESK, name);
    } catch {
      // Remembering the desk is only a convenience.
    }
  };

  const openFile = (path: string, line?: number) => ipc.openInNvim(path, line).catch((e) => setError(String(e)));

  const chooseVault = async () => {
    const dir = await open({ directory: true, title: "Choose your notes folder" });
    if (typeof dir !== "string") return;
    try {
      await ipc.setVault(dir);
      setError(null);
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  };

  if (vault === undefined) return null;
  if (vault === null) {
    return (
      <div className="welcome">
        <h1>Cairn Desk</h1>
        <p>Choose the folder that holds your notes.</p>
        <button onClick={chooseVault}>Choose folder…</button>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <div className="app">
      <Sidebar
        vault={vault}
        notes={notes}
        desks={desks}
        current={deskName}
        onChooseDesk={chooseDesk}
        onChooseVault={chooseVault}
        onOpenNote={(n) => openFile(n.path)}
      />
      <main className="desk">
        {error && (
          <div className="error banner" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {desk ? (
          <DeskColumn desk={desk} notes={notesById} onOpen={openFile} />
        ) : (
          <EmptyDesk vault={vault} hasDesks={desks.length > 0} />
        )}
      </main>
      <aside className="draft">{desk && <DraftPane desk={desk} onOpen={openFile} />}</aside>
    </div>
  );
}

function EmptyDesk({ vault, hasDesks }: { vault: ipc.VaultInfo; hasDesks: boolean }) {
  return (
    <div className="empty">
      {hasDesks ? (
        <p>Choose a desk on the left.</p>
      ) : (
        <>
          <p>
            No desks yet. Create <code>{vault.root.replace(/\/$/, "")}/desks/&lt;name&gt;.md</code> in Neovim, for example:
          </p>
          <pre>{`# My essay

## The problem
<!-- note: ../202011020900-some-note.md -->

Some prose…`}</pre>
          <p>It appears here as soon as you save it.</p>
        </>
      )}
    </div>
  );
}
