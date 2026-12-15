import { useEffect, useState } from 'react';
import { realToday, subscribeTables, supabase, useCloud } from '@nestin/shared';

/**
 * Task condivisi dal personale (sezione Task e riquadro "Da fare" della Panoramica).
 *
 * Con l'accesso stanno su Supabase (tabella tasks, RLS con private.can('task')): chi ha la sezione
 * vede, crea, spunta e cancella tutti i task, e le modifiche arrivano in tempo reale.
 * Chi li ha creati e chi li ha fatti lo scrive il database.
 * Nella demo senza accesso restano solo in memoria e la lista parte vuota (niente dati di esempio).
 */
export interface Task {
  id: number;
  title: string;
  notes: string;
  /** Scadenza (AAAA-MM-GG), facoltativa */
  due: string | null;
  /** Persona a cui è assegnato; null = per tutti */
  assignedTo: string | null;
  doneAt: string | null;
  doneByName: string;
  authorName: string;
  createdAt: string;
}
export interface TaskPerson { id: string; name: string }
export interface TaskInput { title: string; notes: string; due: string | null; assignedTo: string | null }

interface Row {
  id: number; title: string; notes: string; due: string | null; assigned_to: string | null;
  done_at: string | null; done_by_name: string; author_name: string; created_at: string;
}
const fromRow = (r: Row): Task => ({
  id: r.id, title: r.title, notes: r.notes, due: r.due, assignedTo: r.assigned_to,
  doneAt: r.done_at, doneByName: r.done_by_name, authorName: r.author_name, createdAt: r.created_at
});

let demoTasks: Task[] = [];
let demoId = 1;
const demoListeners = new Set<() => void>();
const demoEmit = () => demoListeners.forEach((l) => l());

/** Task aperti prima di quelli fatti; tra gli aperti prima quelli con scadenza più vicina. */
export function sortTasks(list: Task[]): Task[] {
  return [...list].sort((a, b) => {
    if (!!a.doneAt !== !!b.doneAt) return a.doneAt ? 1 : -1;
    if (a.doneAt && b.doneAt) return b.doneAt.localeCompare(a.doneAt);
    if (a.due !== b.due) return !a.due ? 1 : !b.due ? -1 : a.due.localeCompare(b.due);
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Stato della scadenza rispetto a oggi: scaduto, oggi o più avanti. */
export function dueState(due: string | null): 'late' | 'today' | 'later' | null {
  if (!due) return null;
  const today = realToday();
  return due < today ? 'late' : due === today ? 'today' : 'later';
}

export function useTasks() {
  const cloud = useCloud();
  const live = cloud.role === 'staff' && !!supabase;
  const [tasks, setTasks] = useState<Task[]>(live ? [] : demoTasks);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [loaded, setLoaded] = useState(!live);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!live || !supabase) {
      const on = () => setTasks([...demoTasks]);
      demoListeners.add(on);
      on();
      setPeople(cloud.name ? [{ id: 'demo-me', name: cloud.name }] : []);
      setLoaded(true);
      return () => { demoListeners.delete(on); };
    }
    const sb = supabase;
    let alive = true;
    const load = () => {
      sb.from('tasks').select('id, title, notes, due, assigned_to, done_at, done_by_name, author_name, created_at')
        .order('created_at', { ascending: false })
        .then(({ data, error: e }) => {
          if (!alive) return;
          if (e) { setError('Non riesco a leggere i task. Riprova tra poco.'); return; }
          setTasks((data as Row[]).map(fromRow)); setError(null); setLoaded(true);
        });
    };
    load();
    sb.rpc('task_people').then(({ data }) => {
      if (alive && Array.isArray(data)) setPeople((data as { user_id: string; name: string }[]).map((p) => ({ id: p.user_id, name: p.name })));
    });
    const off = subscribeTables('tasks', ['tasks'], load);
    return () => { alive = false; off(); };
  }, [live, cloud.name, cloud.userId]);

  const reloadAfter = async (p: PromiseLike<{ error: { message: string } | null }>): Promise<string | null> => {
    const { error: e } = await p;
    if (e) return 'Operazione non riuscita: controlla la connessione e i permessi.';
    if (supabase) {
      const { data } = await supabase.from('tasks').select('id, title, notes, due, assigned_to, done_at, done_by_name, author_name, created_at').order('created_at', { ascending: false });
      if (data) setTasks((data as Row[]).map(fromRow));
    }
    return null;
  };

  const add = async (t: TaskInput): Promise<string | null> => {
    const title = t.title.trim();
    if (!title) return 'Scrivi che cosa c’è da fare.';
    if (!live || !supabase) {
      demoTasks = [{ id: demoId++, title, notes: t.notes.trim(), due: t.due, assignedTo: t.assignedTo, doneAt: null, doneByName: '', authorName: cloud.name ?? '', createdAt: new Date().toISOString() }, ...demoTasks];
      demoEmit();
      return null;
    }
    return reloadAfter(supabase.from('tasks').insert({ title, notes: t.notes.trim(), due: t.due, assigned_to: t.assignedTo }));
  };

  const update = async (id: number, t: TaskInput): Promise<string | null> => {
    const title = t.title.trim();
    if (!title) return 'Scrivi che cosa c’è da fare.';
    if (!live || !supabase) {
      demoTasks = demoTasks.map((x) => (x.id === id ? { ...x, title, notes: t.notes.trim(), due: t.due, assignedTo: t.assignedTo } : x));
      demoEmit();
      return null;
    }
    return reloadAfter(supabase.from('tasks').update({ title, notes: t.notes.trim(), due: t.due, assigned_to: t.assignedTo }).eq('id', id));
  };

  const setDone = async (id: number, done: boolean): Promise<string | null> => {
    if (!live || !supabase) {
      demoTasks = demoTasks.map((x) => (x.id === id ? { ...x, doneAt: done ? new Date().toISOString() : null, doneByName: done ? cloud.name ?? '' : '' } : x));
      demoEmit();
      return null;
    }
    // Aggiornamento subito a schermo; il database scrive poi chi l'ha fatto e quando.
    setTasks((cur) => cur.map((x) => (x.id === id ? { ...x, doneAt: done ? new Date().toISOString() : null } : x)));
    return reloadAfter(supabase.from('tasks').update({ done_at: done ? new Date().toISOString() : null }).eq('id', id));
  };

  const remove = async (id: number): Promise<string | null> => {
    if (!live || !supabase) {
      demoTasks = demoTasks.filter((x) => x.id !== id);
      demoEmit();
      return null;
    }
    return reloadAfter(supabase.from('tasks').delete().eq('id', id));
  };

  return { tasks: sortTasks(tasks), people, loaded, error, live, myId: cloud.userId, add, update, setDone, remove };
}
