import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import banner from '../../../../statics/banner.webp';
import { useAccount } from '../cloud/account.jsx';
import { useAuthDialog } from '../cloud/auth-dialog.jsx';
import { Icon } from './Icon.jsx';
import { PATH } from '../paths.js';

export function AppNav() {
  const { pathname } = useLocation();
  const links = [
    [PATH.library, 'My Library', 'library', pathname.startsWith('/library')],
    [PATH.explore, 'Explore', 'compass', pathname.startsWith('/explore')],
  ];
  return (
    <nav className="app-nav" aria-label="Sections">
      {links.map(([path, label, icon, current]) => (
        <Link key={path} to={path} aria-current={current ? 'page' : undefined}>
          <span className={`nav-mark nav-mark-${icon}`}>
            <Icon name={icon} />
          </span>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function Screen({ title, lede, actions, children, showIntro = true }) {
  const account = useAccount();
  const { openAuth } = useAuthDialog();
  const name = account.user?.displayName ?? '';
  useEffect(() => {
    document.title = `Jelly Move · ${title}`;
  }, [title]);

  return (
    <>
      <header className="app-header">
        <img className="brand-banner" src={banner} width="756" height="252" alt="Jelly Move" />
        <div className="account-slot">
          {name ? <p className="account-name">{name}</p> : null}
          <button type="button" className="account-button" aria-label="Account" onClick={openAuth}>
            <Icon name="person" />
          </button>
        </div>
      </header>
      <AppNav />
      {showIntro ? (
        <header className="page-intro">
          <div className="topbar-copy">
            <h1>{title}</h1>
            {lede ? <p className="lede">{lede}</p> : null}
          </div>
          {actions ? <div className="stage-actions">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </>
  );
}
