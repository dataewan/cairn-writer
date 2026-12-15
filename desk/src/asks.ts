// Ask Claude jobs: each ask, its result, and what was done with it. Kept in the app (so they
// survive switching views) and saved to the app's data folder (so they survive restarts).
import { useEffect, useRef, useState } from "react";
import * as ipc from "./ipc";

export type AskJob = {
  id: string;
  /** About a section of the draft, or the notes on the shelf. Older saved asks have none: section. */
  mode?: ipc.AskMode;
  /** When it was asked, as an ISO timestamp. */
  at: string;
  path: string;
  docTitle: string;
  /** The section's heading, used to find it again even if it has moved. */
  heading: string;
  status: "running" | "done" | "error";
  points: ipc.AskPoint[];
  error?: string;
  /** Points saved as notes (point index → note id), and points dismissed. */
  made: Record<number, string>;
  dismissed: number[];
};

const KEEP = 50;

/** Jobs from disk. Any that were running when the app closed didn't finish. */
export function restore(json: string): AskJob[] {
  try {
    const jobs = JSON.parse(json) as AskJob[];
    return jobs.map((j) => (j.status === "running" ? { ...j, status: "error", error: "Interrupted when the app closed." } : j));
  } catch {
    return [];
  }
}

export function useAsks() {
  const [jobs, setJobs] = useState<AskJob[]>([]);
  const loaded = useRef(false);

  useEffect(() => {
    ipc.loadStore("asks").then((json) => {
      setJobs(restore(json));
      loaded.current = true;
    });
  }, []);

  // Save whenever the jobs change (after the first load, so nothing is overwritten).
  useEffect(() => {
    if (loaded.current) ipc.saveStore("asks", JSON.stringify(jobs.slice(0, KEEP))).catch(() => {});
  }, [jobs]);

  const update = (id: string, change: Partial<AskJob> | ((j: AskJob) => Partial<AskJob>)) =>
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...(typeof change === "function" ? change(j) : change) } : j)));

  /** Starts an ask and returns its id; the job updates itself when Claude answers. */
  const ask = (request: ipc.AskRequest, meta: { path: string; docTitle: string; heading: string }): string => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const job: AskJob = { id, mode: request.mode ?? "section", at: new Date().toISOString(), ...meta, status: "running", points: [], made: {}, dismissed: [] };
    setJobs((js) => [job, ...js].slice(0, KEEP));
    ipc.askClaude(request).then(
      (points) => update(id, { status: "done", points }),
      (e) => update(id, { status: "error", error: String(e) }),
    );
    return id;
  };

  const markMade = (id: string, point: number, noteId: string) => update(id, (j) => ({ made: { ...j.made, [point]: noteId } }));
  const dismiss = (id: string, point: number) => update(id, (j) => ({ dismissed: [...j.dismissed, point] }));
  const remove = (id: string) => setJobs((js) => js.filter((j) => j.id !== id));

  return { jobs, ask, markMade, dismiss, remove };
}
