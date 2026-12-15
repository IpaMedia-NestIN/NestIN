import { Component, type ReactNode } from 'react';

/**
 * Se qualcosa si rompe mentre l'app si disegna, invece della pagina bianca mostra l'errore
 * (da mandare alla scuola con uno screenshot) e un pulsante per ricaricare.
 */
export class ErrorScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('NestApp: errore', error); }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return <ErrorBox message={`${e.name}: ${e.message}`} stack={e.stack} />;
  }
}

export function ErrorBox({ message, stack }: { message: string; stack?: string }) {
  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', maxWidth: 520, margin: '40px auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ fontSize: 22, margin: 0, color: '#17305E' }}>Qualcosa non ha funzionato</h1>
      <div>Ricaricate la pagina. Se succede ancora, fate uno screenshot di questa schermata e mandatelo alla scuola.</div>
      <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: '#f4f4f6', padding: 12, borderRadius: 8, fontSize: 12, margin: 0 }}>
        {message}{'\n'}{navigator.userAgent}{stack ? `\n\n${stack.split('\n').slice(0, 6).join('\n')}` : ''}
      </pre>
      <button onClick={() => window.location.reload()} style={{ padding: '12px 16px', borderRadius: 24, border: 0, background: '#17305E', color: '#fff', fontSize: 16, fontWeight: 700 }}>Ricarica</button>
    </div>
  );
}
