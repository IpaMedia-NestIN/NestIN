import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEMO_NESTAPP_VISIBLE, NESTAPP_SECTIONS, nestappModuleKey, loadVisibility, saveVisibility, subscribeTables, supabase, useCloud, type VisibilityApp, type VisibilityMap } from '@nestin/shared';
import type { Role } from './store';

/**
 * Sezioni di NestIN, permessi per ruolo e moduli.
 *
 * - Permessi: l'Amministratore sceglie quali sezioni vede ciascun ruolo (pagina Permessi).
 *   Salvati su Supabase (tabella role_permissions) e applicati anche nel database (regole RLS
 *   con private.can): nascondere il menu non basta.
 * - Moduli (un'unica pagina, prima divisa in Sezioni e Moduli):
 *   - l'Amministratore mostra o nasconde ogni parte per TUTTI i ruoli, in NestIN e in NestApp
 *     (tabella section_visibility). Nascosta = niente menu, niente indirizzo, niente dati.
 *   - il superuser in più accende o spegne i moduli (tabella app_modules): spento = sparisce per tutti,
 *     Amministratori compresi, e solo il superuser può riaccenderlo.
 * - Utenti, Permessi e Moduli sono sempre e solo dell'Amministratore.
 *
 * Internamente 'segreteria' = Amministratore e 'maestra' = Insegnante.
 */
export const ROLE_LABEL: Record<Role, string> = { segreteria: 'Amministratore', maestra: 'Insegnante' };
/** Ruolo dell'app → ruolo nel database */
export const DB_ROLE: Record<Role, 'admin' | 'teacher'> = { segreteria: 'admin', maestra: 'teacher' };

export type SectionKey =
  | 'panoramica' | 'task' | 'presenze' | 'diario' | 'bambini' | 'comunicazioni' | 'settimana' | 'agenda' | 'colloqui' | 'pasti'
  | 'rette' | 'corsi' | 'fatturazione' | 'economico' | 'classi' | 'impostazioni' | 'utenti' | 'permessi' | 'moduli';

export interface Section {
  key: SectionKey;
  path: string;
  label: string;
  title: string;
  /** Ruoli che la vedono finché l'Amministratore non cambia i permessi */
  roles: Role[];
  why: string;
  /** Non configurabile: Utenti, Permessi e Moduli sempre all'Amministratore */
  locked?: 'admin' | 'superuser';
  /** Si può spegnere come modulo (le sezioni di base restano sempre accese) */
  module?: boolean;
}
const ALL: Role[] = ['segreteria', 'maestra'];
const ADMIN: Role[] = ['segreteria'];

export const SECTIONS_MAP: Section[] = [
  { key: 'panoramica', path: '/', label: 'Panoramica', title: 'Panoramica', roles: ALL, why: 'Ogni riquadro segue il suo modulo e il permesso del ruolo: task da fare, presenze, corsi e colloqui di oggi, giornata (Diario), menù (Pasti), rette, economico e fatture.' },
  { key: 'task', path: '/task', label: 'Task', title: 'Task condivisi', roles: ALL, module: true, why: 'Cose da fare condivise da tutto il personale: compaiono nel riquadro “Da fare” della Panoramica.' },
  { key: 'presenze', path: '/presenze', label: 'Presenze', title: 'Presenze', roles: ALL, module: true, why: 'Appello per classe (anche dall’Agenda settimanale) o per sezione, e report presenze per classe, giorno e bambino. L’Insegnante segna e vede solo i bambini delle sue classi.' },
  { key: 'diario', path: '/diario', label: 'Diario', title: 'Diario della giornata', roles: ALL, module: true, why: 'Le insegnanti scrivono alle famiglie com’è andata la giornata.' },
  { key: 'bambini', path: '/bambini', label: 'Bambini', title: 'Bambini', roles: ALL, module: true, why: 'Allergie, deleghe e contatti servono in sezione; rette e corsi seguono i permessi di Rette e Corsi.' },
  { key: 'comunicazioni', path: '/comunicazioni', label: 'Comunicazioni', title: 'Comunicazioni', roles: ALL, module: true, why: 'Avvisi alle famiglie, anche dalla singola sezione.' },
  { key: 'settimana', path: '/settimana', label: 'Agenda settimanale', title: 'Agenda settimanale delle classi', roles: ALL, module: true, why: 'Tutte le classi della settimana con giorno, orario, sezione e maestra. Solo da guardare: le classi si modificano in Classi.' },
  // Chiavi e indirizzi restano 'agenda' e 'colloqui' (permessi e moduli già salvati): cambiano solo i nomi.
  { key: 'agenda', path: '/agenda', label: 'Colloqui', title: 'Colloqui', roles: ALL, module: true, why: 'Le insegnanti vedono in settimana o nel mese i colloqui prenotati dai genitori, e li assegnano o spostano.' },
  { key: 'colloqui', path: '/colloqui', label: 'Slot colloqui', title: 'Slot dei colloqui', roles: ALL, module: true, why: 'Le insegnanti creano gli slot (anche in automatico) e confermano gli incontri.' },
  { key: 'pasti', path: '/pasti', label: 'Pasti', title: 'Pasti di lunedì', roles: ADMIN, module: true, why: 'Ordini, costi e spesa della cucina sono gestione amministrativa.' },
  { key: 'rette', path: '/rette', label: 'Rette', title: 'Rette', roles: ADMIN, module: true, why: 'Pagamenti delle famiglie: dati economici riservati.' },
  { key: 'corsi', path: '/corsi', label: 'Corsi', title: 'Listino corsi', roles: ADMIN, module: true, why: 'Prezzi e iscrizioni ai corsi a pagamento.' },
  { key: 'fatturazione', path: '/fatturazione', label: 'Fatturazione', title: 'Fatturazione mensile', roles: ADMIN, module: true, why: 'Fatture, dati fiscali e codici fiscali dei genitori.' },
  { key: 'economico', path: '/economico', label: 'Economico', title: 'Economico', roles: ADMIN, module: true, why: 'Ricavi, costi e margini della scuola.' },
  { key: 'classi', path: '/classi', label: 'Classi', title: 'Classi e Maestre', roles: ADMIN, module: true, why: 'Composizione delle classi e maestre associate.' },
  { key: 'impostazioni', path: '/impostazioni', label: 'Impostazioni', title: 'Impostazioni', roles: ADMIN, module: true, why: 'Regole generali della scuola, es. maestre per classe o per bambino.' },
  { key: 'utenti', path: '/utenti', label: 'Utenti', title: 'Utenti e ruoli', roles: ADMIN, locked: 'admin', why: 'Solo l’Amministratore crea, modifica e disattiva gli account.' },
  { key: 'permessi', path: '/permessi', label: 'Permessi', title: 'Permessi per ruolo', roles: ADMIN, locked: 'admin', why: 'Solo l’Amministratore sceglie quali sezioni vede ciascun ruolo.' },
  { key: 'moduli', path: '/moduli', label: 'Moduli', title: 'Moduli dell’applicazione', roles: ADMIN, locked: 'admin', why: 'Solo l’Amministratore mostra o nasconde i moduli, per tutti, nel gestionale e nell’app famiglie; il superuser può anche spegnerli del tutto.' }
];

export const CONFIGURABLE = SECTIONS_MAP.filter((s) => !s.locked);

/**
 * Azioni con un permesso proprio, dentro una sezione (pagina Permessi, sotto la sezione).
 * Valgono solo se il ruolo vede anche la sezione. Nel database: private.can_edit_kids().
 */
export type ActionKey = 'bambini_modifica';
export interface Action { key: ActionKey; parent: SectionKey; label: string; roles: Role[]; why: string }
export const ACTIONS: Action[] = [
  { key: 'bambini_modifica', parent: 'bambini', label: 'Inserire e modificare bambini', roles: ADMIN, why: 'Nuovo bambino e modifica dell’anagrafica: nome, nascita, sezione o classe, contatti, deleghe, allergie e note.' }
];
export type PermKey = SectionKey | ActionKey;
const isAction = (key: PermKey): key is ActionKey => ACTIONS.some((a) => a.key === key);
export const MODULES = SECTIONS_MAP.filter((s) => s.module);

type Perms = Record<Role, Record<string, boolean>>;
const DEFAULT_PERMS: Perms = {
  segreteria: Object.fromEntries([...CONFIGURABLE, ...ACTIONS].map((s) => [s.key, s.roles.includes('segreteria')])),
  maestra: Object.fromEntries([...CONFIGURABLE, ...ACTIONS].map((s) => [s.key, s.roles.includes('maestra')]))
};
const DEFAULT_MODULES: Record<string, boolean> = Object.fromEntries([
  ...MODULES.map((m) => [m.key, true]),
  ...NESTAPP_SECTIONS.map((s) => [nestappModuleKey(s.key), true])
]);
/** Demo senza server: in NestIN tutto visibile, in NestApp solo Colloqui. */
const DEFAULT_VISIBLE: VisibilityMap = { nestin: Object.fromEntries(CONFIGURABLE.map((s) => [s.key, true])), nestapp: { ...DEMO_NESTAPP_VISIBLE } };

interface PermsCtx {
  /** Permessi caricati da Supabase (false nella demo senza server: valgono i predefiniti, in memoria) */
  live: boolean;
  perms: Perms;
  modules: Record<string, boolean>;
  /** Sezioni visibili (scelte dall'Amministratore), per NestIN e NestApp */
  visible: VisibilityMap;
  superuser: boolean;
  /** Il ruolo indicato vede la sezione (modulo acceso + permesso del ruolo, o sezione riservata) o può fare l'azione? */
  canRole: (role: Role, key: PermKey) => boolean;
  setPerm: (role: Role, key: PermKey, allowed: boolean) => Promise<string | null>;
  setModule: (key: string, enabled: boolean) => Promise<string | null>;
  setVisible: (app: VisibilityApp, key: string, visible: boolean) => Promise<string | null>;
}

const Ctx = createContext<PermsCtx | null>(null);

export function usePerms(): PermsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('PermissionsProvider mancante');
  return c;
}

export function PermissionsProvider({ children }: { children: ReactNode }) {
  const cloud = useCloud();
  const live = cloud.role === 'staff' && !!supabase;
  const superuser = live && cloud.superuser === true;
  const [perms, setPerms] = useState<Perms>(DEFAULT_PERMS);
  const [modules, setModules] = useState<Record<string, boolean>>(DEFAULT_MODULES);
  const [visible, setVis] = useState<VisibilityMap>(DEFAULT_VISIBLE);

  useEffect(() => {
    if (!live) { setPerms(DEFAULT_PERMS); setModules(DEFAULT_MODULES); setVis(DEFAULT_VISIBLE); return; }
    let alive = true;
    const load = async () => {
      const [p, m, v] = await Promise.all([
        supabase!.from('role_permissions').select('role, section, allowed'),
        supabase!.from('app_modules').select('key, enabled'),
        loadVisibility()
      ]);
      if (!alive) return;
      if (!p.error) {
        const next: Perms = { segreteria: { ...DEFAULT_PERMS.segreteria }, maestra: { ...DEFAULT_PERMS.maestra } };
        for (const r of p.data) next[r.role === 'admin' ? 'segreteria' : 'maestra'][r.section] = r.allowed;
        setPerms(next);
      }
      if (v) setVis({ nestin: { ...DEFAULT_VISIBLE.nestin, ...v.nestin }, nestapp: { ...DEFAULT_VISIBLE.nestapp, ...v.nestapp } });
      if (!m.error) setModules({ ...DEFAULT_MODULES, ...Object.fromEntries(m.data.map((r) => [r.key, r.enabled])) });
    };
    void load();
    const off = subscribeTables('perms', ['role_permissions', 'app_modules', 'section_visibility'], () => void load());
    return () => { alive = false; off(); };
  }, [live, cloud.userId]);

  const value = useMemo<PermsCtx>(() => {
    const canRole = (role: Role, key: PermKey): boolean => {
      if (isAction(key)) {
        const a = ACTIONS.find((x) => x.key === key)!;
        return canRole(role, a.parent) && perms[role]?.[key] === true;
      }
      const s = SECTIONS_MAP.find((x) => x.key === key);
      if (!s) return false;
      if (s.locked === 'superuser') return superuser;
      if (s.locked === 'admin') return role === 'segreteria';
      if (s.module && modules[key] === false) return false;
      if (visible.nestin[key] === false) return false;
      return perms[role]?.[key] === true;
    };
    return {
      live, perms, modules, visible, superuser, canRole,
      setPerm: async (role, key, allowed) => {
        setPerms((p) => ({ ...p, [role]: { ...p[role], [key]: allowed } }));
        if (!live) return null;
        const { data, error } = await supabase!.from('role_permissions')
          .update({ allowed, updated_at: new Date().toISOString() }).eq('role', DB_ROLE[role]).eq('section', key).select('section');
        if (!error && !data?.length) {
          setPerms((p) => ({ ...p, [role]: { ...p[role], [key]: !allowed } }));
          return 'Questo permesso non è ancora nel database: va eseguito l’aggiornamento SQL di Supabase.';
        }
        if (error) { setPerms((p) => ({ ...p, [role]: { ...p[role], [key]: !allowed } })); return 'Non sono riuscito a salvare il permesso: solo l’Amministratore può cambiarlo.'; }
        return null;
      },
      setModule: async (key, enabled) => {
        if (!superuser) return 'Solo il superuser può accendere o spegnere i moduli.';
        setModules((m) => ({ ...m, [key]: enabled }));
        const { error } = await supabase!.from('app_modules')
          .update({ enabled, updated_at: new Date().toISOString(), updated_by: cloud.userId }).eq('key', key);
        if (error) { setModules((m) => ({ ...m, [key]: !enabled })); return 'Non sono riuscito a salvare il modulo.'; }
        return null;
      },
      setVisible: async (app, key, on) => {
        const flip = (val: boolean) => setVis((v) => ({ ...v, [app]: { ...v[app], [key]: val } }));
        flip(on);
        if (!live) return null;
        const err = await saveVisibility(app, key, on, cloud.userId);
        if (err) flip(!on);
        return err;
      }
    };
  }, [live, perms, modules, visible, superuser, cloud.userId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Voci del menu accorpate: più pagine vicine diventano una sola voce, con le linguette
 * in cima alla pagina. Chiavi, indirizzi, permessi e moduli di ogni pagina restano gli stessi:
 * ogni ruolo vede solo le linguette che può aprire, e se ne resta una sola la voce torna normale.
 */
export interface MenuGroup {
  id: string;
  label: string;
  /** Icona del menu: quella di questa pagina */
  icon: string;
  members: { key: SectionKey; tab: string }[];
}
export const MENU_GROUPS: MenuGroup[] = [
  { id: 'colloqui', label: 'Colloqui', icon: '/agenda', members: [{ key: 'agenda', tab: 'Calendario' }, { key: 'colloqui', tab: 'Slot' }] },
  { id: 'soldi', label: 'Rette e fatture', icon: '/fatturazione', members: [{ key: 'rette', tab: 'Rette' }, { key: 'fatturazione', tab: 'Fatturazione' }, { key: 'economico', tab: 'Economico' }] },
  { id: 'impostazioni', label: 'Impostazioni', icon: '/impostazioni', members: [{ key: 'impostazioni', tab: 'Generali' }, { key: 'classi', tab: 'Classi e maestre' }, { key: 'utenti', tab: 'Utenti' }, { key: 'permessi', tab: 'Permessi' }, { key: 'moduli', tab: 'Moduli' }] }
];

/** Voce del menu laterale: una pagina sola o un gruppo di pagine (con linguette). */
export interface MenuEntry {
  id: string;
  /** Dove porta il clic: la prima pagina visibile del gruppo */
  path: string;
  label: string;
  icon: string;
  /** Pagine che accendono la voce */
  paths: string[];
  /** Linguette da mostrare in cima alla pagina (solo se il gruppo ha almeno due pagine visibili) */
  tabs?: { path: string; label: string }[];
}

/** Costruisce il menu dalle sezioni visibili, nell'ordine di SECTIONS_MAP; un gruppo prende il posto della sua prima pagina. */
export function buildMenu(visible: Section[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  const done = new Set<string>();
  for (const s of visible) {
    const g = MENU_GROUPS.find((x) => x.members.some((m) => m.key === s.key));
    if (!g) { out.push({ id: s.key, path: s.path, label: s.label, icon: s.path, paths: [s.path] }); continue; }
    if (done.has(g.id)) continue;
    done.add(g.id);
    const pages = g.members
      .map((m) => ({ m, sec: visible.find((v) => v.key === m.key) }))
      .filter((x): x is { m: MenuGroup['members'][number]; sec: Section } => !!x.sec);
    if (pages.length === 1) {
      const p = pages[0].sec;
      out.push({ id: p.key, path: p.path, label: p.label, icon: p.path, paths: [p.path] });
      continue;
    }
    out.push({
      id: g.id, path: pages[0].sec.path, label: g.label, icon: g.icon, paths: pages.map((p) => p.sec.path),
      tabs: pages.map((p) => ({ path: p.sec.path, label: p.m.key === 'classi' && p.sec.label !== 'Classi' ? p.sec.label : p.m.tab }))
    });
  }
  return out;
}
