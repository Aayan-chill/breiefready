import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import { Client } from './Client';
import { Home } from './Home';
import { Order } from './Order';
import { Gone } from './ui';

const read = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } };
const isKey = (s: string) => /^[\w-]{20,64}$/.test(s);

function App() {
  const [key, setKey] = useState(read);
  useEffect(() => { const f = () => { const k = read(); if (isKey(k)) setKey(k); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const path = location.pathname.replace(/\/$/, '');
  if (path === '') return <Home />;
  if (!isKey(key)) return <Gone />;
  if (path === '/order') return <Order key={key} k={key} />;
  if (path === '/client') return <Client key={key} k={key} />;
  return <Gone />;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
