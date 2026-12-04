import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import logo from '../../../statics/logo.png';
import '../../../src/styles.css';
import { AccountProvider } from './cloud/account.jsx';
import { App } from './App.jsx';
import './shell.css';

const icon = document.querySelector('link[rel="icon"]') ?? document.createElement('link');
icon.rel = 'icon';
icon.type = 'image/png';
icon.href = logo;
if (!icon.parentNode) document.head.appendChild(icon);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AccountProvider>
        <App />
      </AccountProvider>
    </BrowserRouter>
  </StrictMode>,
);
