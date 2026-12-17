import Link from 'next/link';
import { BrandLogo } from './components/BrandLogo';

export default function NotFound() {
  return (
    <main className="login">
      <div className="ws" style={{ padding: 0, marginBottom: 22 }}><BrandLogo height={40} /></div>
      <h1>Page not found</h1>
      <p className="muted">This page doesn't exist, or you don't have access to it.</p>
      <Link className="btn" href="/">Back to start</Link>
    </main>
  );
}
