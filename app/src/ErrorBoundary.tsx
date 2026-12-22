import { Component, type ReactNode } from 'react';

/** Shows a recovery screen instead of a blank page if a view crashes. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error) {
    try {
      const log = JSON.parse(localStorage.getItem('errlog') || '[]');
      log.unshift({ t: new Date().toISOString(), msg: String(err?.message || err), at: location.hash });
      localStorage.setItem('errlog', JSON.stringify(log.slice(0, 20)));
    } catch {
      /* ignore */
    }
  }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="page">
        <h2>Something went wrong on this page</h2>
        <p className="muted">{String(this.state.err.message || this.state.err)}</p>
        <p>Your FIM data and guided session are safe.</p>
        <button className="primary" onClick={() => { this.setState({ err: null }); location.hash = '/'; }}>Back to search</button>{' '}
        <button onClick={() => location.reload()}>Reload app</button>
      </div>
    );
  }
}
